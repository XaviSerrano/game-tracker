import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

type PushDevice = {
  token: string;
  platform: 'android' | 'ios';
  language: 'es' | 'en';
};

type FirebaseServiceAccount = {
  project_id?: string;
  client_email?: string;
  private_key?: string;
};

function readFirebaseServiceAccount(): FirebaseServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;

  try {
    const account = JSON.parse(raw) as FirebaseServiceAccount;
    if (!account.project_id || !account.client_email || !account.private_key) return null;
    return account;
  } catch {
    return null;
  }
}

export function isPushConfigured(): boolean {
  return readFirebaseServiceAccount() !== null;
}

function getFirebaseApp(): App | null {
  const account = readFirebaseServiceAccount();
  if (!account) return null;
  const existing = getApps().find(app => app.name === 'gametracker-push');
  if (existing) return existing;

  return initializeApp({
    credential: cert({
      projectId: account.project_id,
      clientEmail: account.client_email,
      privateKey: account.private_key
    })
  }, 'gametracker-push');
}

export async function sendNewFollowerPushes(
  devices: PushDevice[],
  followerUsername: string,
  followerId: string
): Promise<string[]> {
  const app = getFirebaseApp();
  if (!app || devices.length === 0) return [];

  const invalidTokens: string[] = [];
  const groups = new Map<'es' | 'en', PushDevice[]>();
  for (const device of devices) {
    const language = device.language === 'en' ? 'en' : 'es';
    groups.set(language, [...(groups.get(language) ?? []), device]);
  }

  for (const [language, group] of groups) {
    for (let offset = 0; offset < group.length; offset += 500) {
      const batch = group.slice(offset, offset + 500);
      const response = await getMessaging(app).sendEachForMulticast({
        tokens: batch.map(device => device.token),
        notification: language === 'en'
          ? { title: 'New follower', body: `@${followerUsername} is following you now.` }
          : { title: 'Nuevo seguidor', body: `@${followerUsername} te sigue ahora.` },
        data: {
          type: 'new_follower',
          followerUsername,
          followerId
        },
        android: {
          priority: 'high',
          notification: { channelId: 'followers', icon: 'ic_stat_gametracker', color: '#34D399' }
        }
      });

      response.responses.forEach((result, index) => {
        if (
          !result.success
          && (result.error?.code === 'messaging/registration-token-not-registered'
            || result.error?.code === 'messaging/invalid-registration-token')
        ) {
          invalidTokens.push(batch[index].token);
        }
      });
    }
  }

  return invalidTokens;
}
