import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { apiFetch } from '../api.ts';

const enabledStorageKey = (userId: string) => `gametracker:push-enabled:${userId}`;
const tokenStorageKey = (userId: string) => `gametracker:push-token:${userId}`;
const promptChoiceStorageKey = (userId: string) => `gametracker:push-prompt-choice:${userId}`;

export type PushPromptChoice = 'allowed' | 'denied';

export function getPushPromptChoice(userId: string): PushPromptChoice | null {
  try {
    const choice = localStorage.getItem(promptChoiceStorageKey(userId));
    return choice === 'allowed' || choice === 'denied' ? choice : null;
  } catch {
    return null;
  }
}

export function setPushPromptChoice(userId: string, choice: PushPromptChoice): void {
  try {
    localStorage.setItem(promptChoiceStorageKey(userId), choice);
  } catch {
    // The prompt choice remains available for the current app session.
  }
}

export function isPushEnabled(userId: string): boolean {
  try {
    return localStorage.getItem(enabledStorageKey(userId)) === 'true';
  } catch {
    return false;
  }
}

export function setPushEnabled(userId: string, enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(enabledStorageKey(userId), 'true');
    else localStorage.removeItem(enabledStorageKey(userId));
  } catch {
    // The preference remains available for the current app session.
  }
}

export function getPushToken(userId: string): string {
  try {
    return localStorage.getItem(tokenStorageKey(userId)) ?? '';
  } catch {
    return '';
  }
}

export function setPushToken(userId: string, token: string): void {
  try {
    if (token) localStorage.setItem(tokenStorageKey(userId), token);
    else localStorage.removeItem(tokenStorageKey(userId));
  } catch {
    // The server still owns the canonical token registration.
  }
}

export async function registerPushToken(
  language: 'es' | 'en',
  requestPermission: boolean
): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;

  let permission = await PushNotifications.checkPermissions();
  if (permission.receive !== 'granted') {
    if (!requestPermission || permission.receive === 'denied') return null;
    permission = await PushNotifications.requestPermissions();
  }
  if (permission.receive !== 'granted') return null;

  if (Capacitor.getPlatform() === 'android') {
    await PushNotifications.createChannel({
      id: 'followers',
      name: language === 'en' ? 'Followers' : 'Seguidores',
      description: language === 'en' ? 'New follower alerts' : 'Avisos de nuevos seguidores',
      importance: 4
    });
  }

  return new Promise<string>((resolve, reject) => {
    let registrationHandle: Awaited<ReturnType<typeof PushNotifications.addListener>> | null = null;
    let errorHandle: Awaited<ReturnType<typeof PushNotifications.addListener>> | null = null;
    const timeoutId = window.setTimeout(() => finish(new Error('Push registration timed out.')), 20_000);

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      void registrationHandle?.remove();
      void errorHandle?.remove();
    };
    const finish = (error?: Error, value?: string) => {
      cleanup();
      if (error) reject(error);
      else resolve(value ?? '');
    };

    void (async () => {
      registrationHandle = await PushNotifications.addListener('registration', token => finish(undefined, token.value));
      errorHandle = await PushNotifications.addListener('registrationError', error => finish(new Error(error.error || 'Push registration failed.')));
      await PushNotifications.register();
    })().catch(error => finish(error instanceof Error ? error : new Error('Push registration failed.')));
  });
}

export async function unregisterPushNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await PushNotifications.unregister();
}

export async function enablePushForUser(
  userId: string,
  language: 'es' | 'en',
  requestPermission: boolean
): Promise<boolean> {
  const token = await registerPushToken(language, requestPermission);
  if (!token) return false;

  const previousToken = getPushToken(userId);
  const response = await apiFetch('/api/push/devices', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token,
      previousToken,
      platform: Capacitor.getPlatform(),
      language
    })
  });
  if (!response.ok) throw new Error('Could not save push registration.');

  setPushToken(userId, token);
  setPushEnabled(userId, true);
  return true;
}

export async function disablePushForUser(userId: string): Promise<void> {
  const token = getPushToken(userId);
  try {
    if (token) {
      const response = await apiFetch('/api/push/devices', {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      });
      if (!response.ok) throw new Error('Could not remove push registration.');
    }
  } finally {
    setPushEnabled(userId, false);
    setPushToken(userId, '');
    await unregisterPushNotifications();
  }
}

export function clearPushLocalState(userId: string): void {
  const shouldUnregister = isPushEnabled(userId) || Boolean(getPushToken(userId));
  setPushEnabled(userId, false);
  setPushToken(userId, '');
  if (shouldUnregister) {
    void unregisterPushNotifications().catch(error => console.error('Unable to unregister push notifications:', error));
  }
}
