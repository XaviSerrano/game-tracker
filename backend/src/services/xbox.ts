import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ENCRYPTION_VERSION = 'v1';
const MICROSOFT_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';

function encryptionKey(): Buffer {
  const raw = process.env.XBOX_TOKEN_ENCRYPTION_KEY?.trim() ?? '';
  if (!/^[\da-fA-F]{64}$/.test(raw)) {
    throw new Error('XBOX_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as 64 hexadecimal characters.');
  }
  return Buffer.from(raw, 'hex');
}

export function isXboxConfigured(): boolean {
  return Boolean(
    process.env.XBOX_CLIENT_ID?.trim()
    && process.env.XBOX_CLIENT_SECRET?.trim()
    && process.env.XBOX_REDIRECT_URI?.trim()
    && /^[\da-fA-F]{64}$/.test(process.env.XBOX_TOKEN_ENCRYPTION_KEY?.trim() ?? '')
  );
}

export function xboxRedirectUri(): string {
  const value = process.env.XBOX_REDIRECT_URI?.trim() ?? '';
  if (!value) throw new Error('XBOX_REDIRECT_URI is not configured.');
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('XBOX_REDIRECT_URI must use HTTPS.');
  }
  return url.toString();
}

export function encryptXboxRefreshToken(refreshToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(refreshToken, 'utf8'), cipher.final()]);
  return [ENCRYPTION_VERSION, iv.toString('hex'), cipher.getAuthTag().toString('hex'), ciphertext.toString('hex')].join('.');
}

export function decryptXboxRefreshToken(encrypted: string): string {
  const [version, ivHex, tagHex, ciphertextHex] = encrypted.split('.');
  if (version !== ENCRYPTION_VERSION || !ivHex || !tagHex || !ciphertextHex) throw new Error('Invalid encrypted Xbox token.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextHex, 'hex')), decipher.final()]).toString('utf8');
}

type MicrosoftTokens = { access_token: string; refresh_token?: string };
type XboxTokenResponse = {
  Token?: string;
  DisplayClaims?: { xui?: Array<{ uhs?: string; xid?: string; xuid?: string; gtg?: string }> };
};

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-xbl-contract-version': '1' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`Xbox authentication failed (${response.status}).`);
  return response.json() as Promise<T>;
}

async function exchangeMicrosoftToken(parameters: URLSearchParams): Promise<MicrosoftTokens> {
  const clientId = process.env.XBOX_CLIENT_ID?.trim();
  const clientSecret = process.env.XBOX_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error('Xbox OAuth is not configured.');
  parameters.set('client_id', clientId);
  parameters.set('client_secret', clientSecret);
  parameters.set('redirect_uri', xboxRedirectUri());
  const response = await fetch(MICROSOFT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: parameters,
    signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error(`Microsoft token exchange failed (${response.status}).`);
  return response.json() as Promise<MicrosoftTokens>;
}

async function getXboxIdentity(msAccessToken: string): Promise<{ xuid: string; gamertag: string; token: string; userHash: string }> {
  const user = await postJson<XboxTokenResponse>('https://user.auth.xboxlive.com/user/authenticate', {
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
    Properties: {
      AuthMethod: 'RPS',
      SiteName: 'user.auth.xboxlive.com',
      RpsTicket: `d=${msAccessToken}`
    }
  });
  if (!user.Token) throw new Error('Microsoft did not return an Xbox user token.');

  const xsts = await postJson<XboxTokenResponse>('https://xsts.auth.xboxlive.com/xsts/authorize', {
    RelyingParty: 'http://xboxlive.com',
    TokenType: 'JWT',
    Properties: { SandboxId: 'RETAIL', UserTokens: [user.Token] }
  });
  const claims = xsts.DisplayClaims?.xui?.[0];
  const xuid = claims?.xid ?? claims?.xuid;
  const userHash = claims?.uhs;
  if (!xsts.Token || !xuid || !/^\d+$/.test(xuid) || !userHash) {
    throw new Error('Xbox did not return a valid player identity.');
  }
  return { xuid, gamertag: claims?.gtg ?? '', token: xsts.Token, userHash };
}

export async function connectXbox(code: string): Promise<{ refreshTokenEncrypted: string; xuid: string; gamertag: string }> {
  const tokens = await exchangeMicrosoftToken(new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    scope: 'XboxLive.signin XboxLive.offline_access'
  }));
  if (!tokens.access_token || !tokens.refresh_token) throw new Error('Microsoft did not return refreshable Xbox credentials.');
  const identity = await getXboxIdentity(tokens.access_token);
  return {
    refreshTokenEncrypted: encryptXboxRefreshToken(tokens.refresh_token),
    xuid: identity.xuid,
    gamertag: identity.gamertag
  };
}

export type XboxLibraryTitle = { titleId: string; name: string };

function normalizeTitleId(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (/^0x[\da-f]+$/i.test(trimmed)) return String(Number.parseInt(trimmed.slice(2), 16));
  if (/^\d+$/.test(trimmed)) return String(Number(trimmed));
  return '';
}

async function fetchXboxTitles(token: string, userHash: string, xuid: string): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let continuationToken = '';
  for (let page = 0; page < 50; page += 1) {
    const url = new URL(`https://achievements.xboxlive.com/users/xuid(${xuid})/history/titles`);
    url.searchParams.set('maxItems', '100');
    if (continuationToken) url.searchParams.set('continuationToken', continuationToken);
    const response = await fetch(url, {
      headers: { Authorization: `XBL3.0 x=${userHash};${token}`, 'x-xbl-contract-version': '2' },
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) throw new Error(`Xbox title history failed (${response.status}).`);
    const payload = await response.json() as {
      titles?: Array<{ titleId?: string | number; name?: string }>;
      pagingInfo?: { continuationToken?: string };
    };
    for (const title of payload.titles ?? []) {
      const id = normalizeTitleId(title.titleId);
      if (id && title.name?.trim()) names.set(id, title.name.trim());
    }
    const next = payload.pagingInfo?.continuationToken ?? '';
    if (!next || next === continuationToken) break;
    continuationToken = next;
  }
  return names;
}

export async function fetchXboxLibrary(
  encryptedRefreshToken: string,
  onRefreshToken: (encryptedRefreshToken: string) => Promise<void>
): Promise<{ titles: XboxLibraryTitle[]; playedTitleIds: Set<string>; warnings: Array<'title_names_unavailable'> }> {
  let tokens: MicrosoftTokens;
  try {
    tokens = await exchangeMicrosoftToken(new URLSearchParams({
      refresh_token: decryptXboxRefreshToken(encryptedRefreshToken),
      grant_type: 'refresh_token',
      scope: 'XboxLive.signin XboxLive.offline_access'
    }));
  } catch {
    throw new Error('reauth_required');
  }
  if (!tokens.access_token) throw new Error('reauth_required');

  const identity = await getXboxIdentity(tokens.access_token);
  if (tokens.refresh_token) await onRefreshToken(encryptXboxRefreshToken(tokens.refresh_token));

  const inventoryTitles = new Map<string, string>();
  let continuationToken = '';
  for (let page = 0; page < 100; page += 1) {
    const url = new URL('https://inventory.xboxlive.com/users/me/inventory');
    url.searchParams.set('availability', 'All');
    // Keep subscription and other satisfying entitlements out of a purchased-games import.
    url.searchParams.set('expandSatisfyingEntitlements', 'false');
    if (continuationToken) url.searchParams.set('continuationToken', continuationToken);
    const response = await fetch(url, {
      headers: { Authorization: `XBL3.0 x=${identity.userHash};${identity.token}`, 'x-xbl-contract-version': '2' },
      signal: AbortSignal.timeout(25_000)
    });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'permission_denied' : 'inventory_unavailable');
    const payload = await response.json() as {
      items?: Array<{ itemType?: string; titleId?: string | number; name?: string; titleName?: string; trial?: boolean; state?: string }>;
      pagingInfo?: { continuationToken?: string };
    };
    for (const item of payload.items ?? []) {
      const id = normalizeTitleId(item.titleId);
      const isGame = !item.itemType || ['GameV2', 'Game', 'XboxOriginalGame', 'ArcadeGame'].includes(item.itemType);
      if (id && isGame && item.trial !== true && item.state !== 'Expired' && item.state !== 'Cancelled') {
        inventoryTitles.set(id, item.name?.trim() || item.titleName?.trim() || '');
      }
    }
    const next = payload.pagingInfo?.continuationToken ?? '';
    if (!next || next === continuationToken) break;
    continuationToken = next;
  }

  let titleNames = new Map<string, string>();
  const warnings: Array<'title_names_unavailable'> = [];
  try {
    titleNames = await fetchXboxTitles(identity.token, identity.userHash, identity.xuid);
  } catch {
    warnings.push('title_names_unavailable');
  }

  const titles = [...inventoryTitles].map(([titleId, inventoryName]) => ({
    titleId,
    name: inventoryName || titleNames.get(titleId) || ''
  }));
  const playedTitleIds = new Set(titleNames.keys());
  return { titles, playedTitleIds, warnings };
}
