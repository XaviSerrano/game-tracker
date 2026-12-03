import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  exchangeAccessCodeForAuthTokens,
  exchangeNpssoForAccessCode,
  exchangeRefreshTokenForAuthTokens,
  getPurchasedGames,
  getUserPlayedGames,
  type AuthTokensResponse,
  type PurchasedGame
} from 'psn-api';

const ENCRYPTION_VERSION = 'v1';

function encryptionKey(): Buffer {
  const raw = process.env.PSN_TOKEN_ENCRYPTION_KEY?.trim() ?? '';
  if (!/^[\da-fA-F]{64}$/.test(raw)) {
    throw new Error('PSN_TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as 64 hexadecimal characters.');
  }
  return Buffer.from(raw, 'hex');
}

export function isPsnEncryptionConfigured(): boolean {
  try { encryptionKey(); return true; } catch { return false; }
}

export function encryptPsnRefreshToken(refreshToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(refreshToken, 'utf8'), cipher.final()]);
  return [ENCRYPTION_VERSION, iv.toString('hex'), cipher.getAuthTag().toString('hex'), ciphertext.toString('hex')].join('.');
}

export function decryptPsnRefreshToken(encrypted: string): string {
  const [version, ivHex, tagHex, ciphertextHex] = encrypted.split('.');
  if (version !== ENCRYPTION_VERSION || !ivHex || !tagHex || !ciphertextHex) throw new Error('Invalid encrypted PlayStation token.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextHex, 'hex')), decipher.final()]).toString('utf8');
}

export async function connectPlayStation(npsso: string): Promise<{ refreshTokenEncrypted: string }> {
  const accessCode = await exchangeNpssoForAccessCode(npsso);
  const tokens = await exchangeAccessCodeForAuthTokens(accessCode);
  return { refreshTokenEncrypted: encryptPsnRefreshToken(tokens.refreshToken) };
}

export interface PlayStationPlayedTitle {
  titleId: string;
  name: string;
  playDuration: string;
  category: string;
}

export class PlayStationSyncError extends Error {
  constructor(public readonly code: 'reauth_required' | 'library_unavailable' | 'catalog_unavailable') {
    super(code);
    this.name = 'PlayStationSyncError';
  }
}

export async function fetchPlayStationLibrary(refreshToken: string, onRefreshToken: (refreshToken: string) => Promise<void>): Promise<{
  rotatedRefreshToken: string;
  purchased: PurchasedGame[];
  played: PlayStationPlayedTitle[];
  warnings: Array<'purchased_unavailable' | 'played_unavailable'>;
}> {
  let tokens: AuthTokensResponse;
  try {
    tokens = await exchangeRefreshTokenForAuthTokens(refreshToken);
  } catch {
    throw new PlayStationSyncError('reauth_required');
  }
  // Sony may rotate refresh tokens on every exchange. Persist it before making
  // library calls so a later PSN outage does not invalidate the saved session.
  await onRefreshToken(tokens.refreshToken);
  const authorization = { accessToken: tokens.accessToken };
  const purchased: PurchasedGame[] = [];
  const warnings: Array<'purchased_unavailable' | 'played_unavailable'> = [];
  const pageSize = 50;
  try {
    for (let start = 0; start < 5000; start += pageSize) {
      const response = await getPurchasedGames(authorization, {
        platform: ['ps4', 'ps5'], size: pageSize, start,
        sortBy: 'ACTIVE_DATE', sortDirection: 'desc', isActive: true
      });
      const page = response.data.purchasedTitlesRetrieve.games;
      purchased.push(...page);
      if (page.length < pageSize) break;
    }
  } catch {
    warnings.push('purchased_unavailable');
  }

  const played: PlayStationPlayedTitle[] = [];
  const playedPageSize = 50;
  try {
    for (let offset = 0; offset < 5000; offset += playedPageSize) {
      const response = await getUserPlayedGames(authorization, 'me', {
        limit: playedPageSize, offset, categories: 'ps4_game,ps5_native_game'
      });
      const page = response.titles.map(title => ({
        titleId: title.titleId,
        name: title.localizedName || title.name,
        playDuration: title.playDuration,
        category: title.category
      }));
      played.push(...page);
      if (page.length < playedPageSize || response.nextOffset <= offset) break;
      offset = response.nextOffset - playedPageSize;
    }
  } catch {
    warnings.push('played_unavailable');
  }

  if (warnings.length === 2) throw new PlayStationSyncError('library_unavailable');
  return { rotatedRefreshToken: tokens.refreshToken, purchased, played, warnings };
}

