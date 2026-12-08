import './env.ts';
import crypto from 'crypto';
import express from 'express';
import nodemailer from 'nodemailer';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { db, initDb } from './db.ts';
import { IgdbService } from './services/igdb.ts';
import { connectPlayStation, decryptPsnRefreshToken, encryptPsnRefreshToken, fetchPlayStationLibrary, isPsnEncryptionConfigured, PlayStationSyncError } from './services/playstation.ts';
import { connectXbox, decryptXboxRefreshToken, encryptXboxRefreshToken, fetchXboxLibrary, isXboxConfigured, xboxRedirectUri } from './services/xbox.ts';
import { isPushConfigured, sendNewFollowerPushes } from './services/push.ts';
import { translateText } from './services/translate.ts';
import type { Activity, ActivityType, User, UserGame, CustomList, Review, Game, GameStatus, RoadmapSuggestionStatus } from '../../shared/types.ts';

const app = express();

// Express 4 does not catch promises rejected by async handlers. Without this, one failing
// database or IGDB call left the request hanging and, on Node 22, crashed the whole process,
// so every client got Render's HTML error page until the service restarted.
type RouteHandler = (req: express.Request, res: express.Response, next: express.NextFunction) => unknown;
const forwardAsyncErrors = (handler: RouteHandler): RouteHandler =>
  function asyncSafeHandler(req, res, next) {
    try {
      const result = handler(req, res, next);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).catch(next);
      }
    } catch (error) {
      next(error);
    }
  };
for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
  const register = app[method].bind(app) as (...args: unknown[]) => unknown;
  (app as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
    // app.get('setting') reads a setting: leave single-argument calls untouched.
    if (args.length < 2) return register(...args);
    return register(...args.map(arg =>
      typeof arg === 'function' && arg.length < 4 ? forwardAsyncErrors(arg as RouteHandler) : arg
    ));
  };
}
const googleAuthClient = new OAuth2Client();
const PORT = parseInt(process.env.PORT || '3001', 10);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const MAX_ACTIVE_SESSIONS_PER_USER = 5;
const PASSWORD_RESET_TTL_MS = 1000 * 60 * 60;
const MIN_PASSWORD_LENGTH = 8;
const USERNAME_PATTERN = /^[\p{L}\p{N}_-]{3,24}$/u;
const SESSION_COOKIE_NAME = 'gt_session';
const steamLinkStates = new Map<string, { userId: string; expiresAt: number }>();
const xboxLinkStates = new Map<string, { userId: string; expiresAt: number }>();
const DEFAULT_AVATAR = '/default-avatar.svg';
const MAX_AVATAR_LENGTH = 200_000;
const AVATAR_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const isValidAvatarDataUrl = (value: string) => {
  if (value === DEFAULT_AVATAR) return true;
  if (value.length > MAX_AVATAR_LENGTH) return false;
  const match = AVATAR_DATA_URL.exec(value);
  if (!match) return false;
  const [, format] = match;
  const encoded = value.slice(value.indexOf(',') + 1);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length === 0 || bytes.toString('base64') !== encoded) return false;
  if (format === 'png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (format === 'jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
};
const configuredPublicAppUrl = process.env.PUBLIC_APP_URL?.trim();
const publicAppUrl =
  configuredPublicAppUrl || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');

if (!publicAppUrl) {
  throw new Error('PUBLIC_APP_URL debe estar configurada en producción para generar enlaces de recuperación.');
}

const parsedPublicAppUrl = new URL(publicAppUrl);
if (parsedPublicAppUrl.protocol !== 'http:' && parsedPublicAppUrl.protocol !== 'https:') {
  throw new Error('PUBLIC_APP_URL debe usar el protocolo HTTP o HTTPS.');
}

app.use(express.json({ limit: '300kb' }));
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

// --- AUTENTICACIÓN MIDDLEWARE ---
interface AuthenticatedRequest extends express.Request {
  currUser?: User;
  authToken?: string;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const authRateLimits = new Map<string, RateLimitEntry>();

const getRequestIp = (req: express.Request) => {
  // Express resolves the client IP using the configured trusted proxy chain.
  // Reading X-Forwarded-For directly lets clients spoof rate-limit identities.
  return req.ip || req.socket.remoteAddress || 'unknown';
};

const normalizeEmail = (value: unknown) => {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().toLowerCase();
};

const toPublicUser = (user: User | null) => {
  if (!user) return null;
  const { email: _email, ...publicUser } = user;
  return publicUser;
};

const recordSecurityEvent = (
  req: express.Request,
  eventType: string,
  details: string,
  userId?: string | null
) => {
  // Fire-and-forget: no bloqueamos la respuesta por el registro de auditoría.
  db.addSecurityEvent({
    eventType,
    userId: userId ?? null,
    ipAddress: getRequestIp(req),
    userAgent: req.get('user-agent') || null,
    details
  }).catch((err) => {
    console.error('Error registrando evento de seguridad:', err);
  });
};

const setSessionCookie = (res: express.Response, token: string) => {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    'SameSite=Strict'
  ];

  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
};

const clearSessionCookie = (res: express.Response) => {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    'SameSite=Strict'
  ];

  if (process.env.NODE_ENV === 'production') {
    parts.push('Secure');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
};

const getCookie = (req: express.Request, name: string) => {
  const cookies = req.headers.cookie?.split(';') || [];
  const cookie = cookies.find(value => value.trim().startsWith(`${name}=`));
  return cookie ? cookie.trim().slice(name.length + 1) : null;
};

const createRateLimiter = (
  scope: string,
  maxAttempts: number,
  windowMs: number,
  keyResolver: (req: express.Request) => string
) => {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = `${scope}:${keyResolver(req)}`;
    const now = Date.now();
    const current = authRateLimits.get(key);

    if (authRateLimits.size > 1000) {
      for (const [limitKey, entry] of authRateLimits.entries()) {
        if (entry.resetAt <= now) {
          authRateLimits.delete(limitKey);
        }
      }
    }

    if (current && current.resetAt > now) {
      if (current.count >= maxAttempts) {
        res.setHeader('Retry-After', Math.ceil((current.resetAt - now) / 1000).toString());
        recordSecurityEvent(req, 'AUTH_RATE_LIMITED', scope);
        return res.status(429).json({ error: 'Demasiados intentos. Vuelve a probar más tarde.' });
      }

      current.count += 1;
      next();
      return;
    }

    authRateLimits.set(key, {
      count: 1,
      resetAt: now + windowMs
    });

    next();
  };
};

const hashPassword = (password: string, salt = crypto.randomBytes(16).toString('hex')) => ({
  passwordHash: crypto.scryptSync(password, salt, 64).toString('hex'),
  passwordSalt: salt
});

const verifyPassword = (password: string, passwordHash?: string, passwordSalt?: string) => {
  if (!passwordHash || !passwordSalt) return false;
  const computedHash = crypto.scryptSync(password, passwordSalt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(computedHash, 'hex'), Buffer.from(passwordHash, 'hex'));
};

const createSessionToken = async (userId: string) => {
  const token = crypto.randomBytes(32).toString('hex');
  await db.createSession(userId, token, new Date(Date.now() + SESSION_TTL_MS).toISOString());
  await db.revokeOldestSessionsForUser(userId, MAX_ACTIVE_SESSIONS_PER_USER);
  return token;
};

const hashResetToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

const createAuthMailer = () => {
  const from = process.env.SMTP_FROM || 'GameTracker <no-reply@gametracker.local>';
  const host = process.env.SMTP_HOST;
  const port = process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (host && user && pass) {
    return {
      transport: nodemailer.createTransport({
        host,
        port,
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user, pass }
      }),
      from,
      configured: true
    };
  }

  console.warn('SMTP no configurado. Los emails de recuperación se registraron en consola para entorno local.');
  return {
    transport: nodemailer.createTransport({ jsonTransport: true }),
    from,
    configured: false
  };
};

const authMailer = createAuthMailer();
const loginRateLimit = createRateLimiter(
  'auth_login',
  8,
  15 * 60 * 1000,
  (req) => `${getRequestIp(req)}:${normalizeEmail((req.body as { email?: unknown } | undefined)?.email)}`
);
const googleAuthRateLimit = createRateLimiter(
  'auth_google',
  15,
  15 * 60 * 1000,
  (req) => getRequestIp(req)
);
const registerRateLimit = createRateLimiter(
  'auth_register',
  5,
  60 * 60 * 1000,
  (req) => getRequestIp(req)
);
const forgotPasswordRateLimit = createRateLimiter(
  'auth_forgot_password',
  3,
  60 * 60 * 1000,
  (req) => `${getRequestIp(req)}:${normalizeEmail((req.body as { email?: unknown } | undefined)?.email)}`
);
const resetPasswordRateLimit = createRateLimiter(
  'auth_reset_password',
  5,
  60 * 60 * 1000,
  (req) => getRequestIp(req)
);
const deleteAccountRateLimit = createRateLimiter(
  'auth_delete_account',
  5,
  15 * 60 * 1000,
  (req) => `${getRequestIp(req)}:${(req as AuthenticatedRequest).currUser?.id || ''}`
);
const playStationConnectRateLimit = createRateLimiter(
  'playstation_connect', 5, 60 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const playStationImportRateLimit = createRateLimiter(
  'playstation_import', 12, 15 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const xboxConnectRateLimit = createRateLimiter(
  'xbox_connect', 5, 60 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const xboxImportRateLimit = createRateLimiter(
  'xbox_import', 12, 15 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const roadmapSuggestionRateLimit = createRateLimiter(
  'roadmap_suggestion',
  5,
  60 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const roadmapVoteRateLimit = createRateLimiter(
  'roadmap_vote',
  60,
  60 * 60 * 1000,
  (req) => (req as AuthenticatedRequest).currUser?.id || getRequestIp(req)
);
const roadmapStatuses: RoadmapSuggestionStatus[] = ['COMPLETED', 'CONSIDERING', 'PLANNED', 'IN_PROGRESS'];

const buildResetUrl = (token: string) => {
  const resetUrl = new URL('/', parsedPublicAppUrl);
  resetUrl.searchParams.set('resetToken', token);
  return resetUrl.toString();
};

const sendPasswordResetEmail = async (user: User, rawToken: string) => {
  const resetUrl = buildResetUrl(rawToken);
  const safeUsername = user.username.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]!);
  await authMailer.transport.sendMail({
    from: authMailer.from,
    to: user.email,
    subject: 'Recupera tu contraseña de GameTracker',
    text: `Hola ${user.username},\n\nHemos recibido una solicitud para restablecer tu contraseña. Usa este enlace:\n${resetUrl}\n\nSi no solicitaste este cambio, ignora este mensaje. El enlace caduca en 1 hora.`,
    html: `<p>Hola <strong>${safeUsername}</strong>,</p><p>Hemos recibido una solicitud para restablecer tu contraseña.</p><p><a href="${resetUrl}">Restablecer contraseña</a></p><p>Si no solicitaste este cambio, ignora este mensaje. El enlace caduca en 1 hora.</p>`
  });

  if (!authMailer.configured) {
    console.info('Password reset email payload prepared in debug mode.');
  }

  return {
    resetUrl,
    usingDebugMailer: !authMailer.configured
  };
};

const authenticate = async (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = getCookie(req, SESSION_COOKIE_NAME) || bearerToken;
  if (!token) {
    return res.status(401).json({ error: 'Falta token de autorización' });
  }

  const user = await db.getUserBySessionToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Sesión inválida o expirada.' });
  }

  req.authToken = token;
  req.currUser = user;
  next();
};

// --- ENDPOINTS DE AUTENTICACIÓN ---

app.post('/api/auth/register', registerRateLimit, async (req, res) => {
  const { username, email, password, bio } = req.body;
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email y contraseña son obligatorios.' });
  }

  if (typeof username !== 'string' || !USERNAME_PATTERN.test(username.trim())) {
    return res.status(400).json({ error: 'El nombre de usuario debe tener entre 3 y 24 letras, números, guiones o guiones bajos.' });
  }

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const normalizedUsername = String(username).trim();
  const existingEmail = await db.getUserByEmail(normalizedEmail);
  if (existingEmail) {
    return res.status(400).json({ error: 'El email ya está registrado.' });
  }

  const existingUser = await db.getUserByUsername(normalizedUsername);
  if (existingUser) {
    return res.status(400).json({ error: 'El nombre de usuario ya está en uso.' });
  }

  const id = `user_${Date.now()}`;
  const newUser: User = {
    id,
    username: normalizedUsername,
    email: normalizedEmail,
    avatar: DEFAULT_AVATAR,
    bio: bio || 'Hola! Soy nuevo en GameTracker.',
    createdAt: new Date().toISOString()
  };

  const passwordData = hashPassword(password);
  await db.createUser(newUser, passwordData);
  await db.followUsersByUsername(id, ['Xavi', 'Gametracker']);
  await db.addActivity({
    id: `act_${Date.now()}`,
    userId: id,
    type: 'FOLLOWED',
    details: 'se unió a GameTracker 🎮',
    createdAt: new Date().toISOString()
  });

  const token = await createSessionToken(id);
  setSessionCookie(res, token);
  recordSecurityEvent(req, 'REGISTRATION_SUCCESS', 'account_created', id);
  res.status(201).json({ user: newUser });
});

app.post('/api/auth/google', googleAuthRateLimit, async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    return res.status(503).json({ error: 'ID de cliente de Google no configurado.' });
  }

  const credential = req.body?.credential;
  if (typeof credential !== 'string' || credential.length > 8192) {
    return res.status(400).json({ error: 'La cuenta de Google no se pudo verificar.' });
  }

  let profile: TokenPayload | null;
  try {
    const ticket = await googleAuthClient.verifyIdToken({ idToken: credential, audience: clientId });
    profile = ticket.getPayload();
  } catch (error) {
    console.error('Google credential verification failed:', error);
    recordSecurityEvent(req, 'GOOGLE_LOGIN_FAILED', 'invalid_google_credential');
    return res.status(401).json({ error: 'La cuenta de Google no se pudo verificar.' });
  }

  const email = profile?.email?.trim().toLowerCase() ?? '';
  const emailVerified = profile?.email_verified === true;
  const googleSub = profile?.sub ?? '';
  if (!profile || !googleSub || !email || !emailVerified) {
    recordSecurityEvent(req, 'GOOGLE_LOGIN_FAILED', 'invalid_google_claims');
    return res.status(401).json({ error: 'La cuenta de Google no se pudo verificar.' });
  }

  const emailDomain = email.split('@')[1];
  const googleIsAuthoritativeForEmail = emailDomain === 'gmail.com' ||
    (typeof profile.hd === 'string' && profile.hd.toLowerCase() === emailDomain);
  if (!googleIsAuthoritativeForEmail) {
    return res.status(400).json({ error: 'Para usar Google, necesitas una cuenta de Gmail o Google Workspace.' });
  }

  try {
    let authUser = await db.getAuthUserByGoogleSub(googleSub);
    let created = false;

    if (!authUser) {
      const emailUser = await db.getAuthUserByEmail(email);
      if (emailUser) {
        const linked = await db.linkGoogleSub(emailUser.id, googleSub);
        if (!linked) {
          return res.status(409).json({ error: 'Este correo ya está asociado a otra cuenta de Google.' });
        }
        authUser = await db.getAuthUserByGoogleSub(googleSub);
      } else {
        const sourceName = profile.given_name || profile.name || email.split('@')[0];
        const baseUsername = sourceName
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9_]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 24) || 'gamer';
        let username = baseUsername;
        for (let suffix = 2; await db.getUserByUsername(username); suffix += 1) {
          username = `${baseUsername.slice(0, 19)}_${suffix}`;
        }

        const picture = typeof profile.picture === 'string' && profile.picture.startsWith('https://')
          ? profile.picture
          : DEFAULT_AVATAR;
        const user: User = {
          id: `user_${crypto.randomUUID()}`,
          username,
          email,
          avatar: picture,
          bio: '',
          createdAt: new Date().toISOString()
        };
        await db.createUser(user, undefined, googleSub);
        await db.followUsersByUsername(user.id, ['Xavi', 'Gametracker']);
        authUser = await db.getAuthUserByGoogleSub(googleSub);
        created = true;
      }
    }

    if (!authUser) {
      return res.status(500).json({ error: 'No se pudo iniciar sesión con Google.' });
    }

    const user = (await db.getUser(authUser.id))!;
    if (created) {
      await db.addActivity({
        id: `act_${Date.now()}`,
        userId: user.id,
        type: 'FOLLOWED',
        details: 'se unió a GameTracker 🎮',
        createdAt: new Date().toISOString()
      });
    }

    const token = await createSessionToken(user.id);
    setSessionCookie(res, token);
    recordSecurityEvent(req, 'GOOGLE_LOGIN_SUCCESS', created ? 'account_created' : 'session_created', user.id);
    res.status(created ? 201 : 200).json({ user });
  } catch (error) {
    console.error('Google sign-in failed:', error);
    res.status(500).json({ error: 'No se pudo iniciar sesión con Google.' });
  }
});

app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'El email y la contraseña son obligatorios.' });
  }

  const authUser = await db.getAuthUserByEmail(String(email).trim().toLowerCase());
  if (!authUser || !verifyPassword(password, authUser.passwordHash, authUser.passwordSalt)) {
    recordSecurityEvent(req, 'LOGIN_FAILED', 'invalid_credentials');
    return res.status(401).json({ error: 'Email o contraseña incorrectos.' });
  }

  const user = (await db.getUser(authUser.id))!;
  const token = await createSessionToken(authUser.id);
  setSessionCookie(res, token);
  recordSecurityEvent(req, 'LOGIN_SUCCESS', 'session_created', authUser.id);
  res.json({ user });
});

app.post('/api/auth/forgot-password', forgotPasswordRateLimit, async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'El email es obligatorio.' });
  }

  const genericResponse = {
    message: 'Si existe una cuenta con ese email, recibirás un enlace para restablecer la contraseña.'
  };

  const authUser = await db.getAuthUserByEmail(String(email).trim().toLowerCase());
  if (!authUser) {
    return res.json(genericResponse);
  }

  try {
    const rawToken = crypto.randomBytes(32).toString('hex');
    await db.savePasswordResetToken(
      authUser.id,
      hashResetToken(rawToken),
      new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString()
    );

    const authUserForEmail = (await db.getUser(authUser.id))!;
    const { resetUrl, usingDebugMailer } = await sendPasswordResetEmail(authUserForEmail, rawToken);
    recordSecurityEvent(req, 'PASSWORD_RESET_REQUESTED', 'email_sent', authUser.id);
    res.json({
      ...genericResponse,
      ...(usingDebugMailer && process.env.NODE_ENV !== 'production' ? { debugResetUrl: resetUrl } : {})
    });
  } catch (error) {
    console.error('Error sending password reset email:', error);
    res.status(500).json({ error: 'No se pudo enviar el correo de recuperación.' });
  }
});

app.post('/api/auth/reset-password', resetPasswordRateLimit, async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) {
    return res.status(400).json({ error: 'El token y la nueva contraseña son obligatorios.' });
  }

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` });
  }

  const authUser = await db.getAuthUserByPasswordResetTokenHash(hashResetToken(String(token)));
  if (!authUser) {
    recordSecurityEvent(req, 'PASSWORD_RESET_FAILED', 'invalid_or_expired_token');
    return res.status(400).json({ error: 'El enlace de recuperación es inválido o ha caducado.' });
  }

  const passwordData = hashPassword(password);
  await db.setUserPassword(authUser.id, passwordData.passwordHash, passwordData.passwordSalt);
  await db.revokeSessionsForUser(authUser.id);
  const sessionToken = await createSessionToken(authUser.id);
  const user = (await db.getUser(authUser.id))!;
  setSessionCookie(res, sessionToken);
  recordSecurityEvent(req, 'PASSWORD_RESET_COMPLETED', 'password_updated', authUser.id);

  res.json({
    message: 'Contraseña actualizada correctamente.',
    user
  });
});

app.post('/api/auth/logout', authenticate, async (req: AuthenticatedRequest, res) => {
  if (req.authToken) {
    await db.revokeSession(req.authToken);
  }
  if (req.currUser) {
    recordSecurityEvent(req, 'LOGOUT', 'session_revoked', req.currUser.id);
  }
  clearSessionCookie(res);
  res.status(204).end();
});

app.post('/api/auth/delete-account', authenticate, deleteAccountRateLimit, async (req: AuthenticatedRequest, res) => {
  const password = req.body?.password;
  const googleCredential = req.body?.googleCredential;

  try {
    const user = await db.getAuthUserById(req.currUser!.id);
    if (!user) return res.status(403).json({ error: 'No se pudo verificar la cuenta.' });

    const passwordIsValid = typeof password === 'string' && password.length > 0 &&
      verifyPassword(password, user.passwordHash || undefined, user.passwordSalt || undefined);
    let verifiedGoogleSub: string | undefined;
    if (!passwordIsValid && typeof googleCredential === 'string' && user.googleSub && process.env.GOOGLE_CLIENT_ID) {
      try {
        const ticket = await googleAuthClient.verifyIdToken({
          idToken: googleCredential,
          audience: process.env.GOOGLE_CLIENT_ID.trim()
        });
        const payload = ticket.getPayload();
        if (payload?.sub === user.googleSub && payload.email_verified) {
          verifiedGoogleSub = payload.sub;
        }
      } catch {
        verifiedGoogleSub = undefined;
      }
    }

    if (!passwordIsValid && !verifiedGoogleSub) {
      recordSecurityEvent(req, 'ACCOUNT_DELETE_FAILED', 'invalid_password', req.currUser!.id);
      return res.status(403).json({ error: 'No se pudo verificar la cuenta.' });
    }

    const deleted = await db.deleteAccount(
      user.id,
      passwordIsValid ? user.passwordHash || undefined : undefined,
      passwordIsValid ? user.passwordSalt || undefined : undefined,
      verifiedGoogleSub
    );
    if (!deleted) {
      return res.status(409).json({ error: 'La cuenta ha cambiado. Vuelve a iniciar sesión e inténtalo de nuevo.' });
    }
    clearSessionCookie(res);
    res.status(204).end();
  } catch (error) {
    console.error('Error deleting account:', error);
    res.status(500).json({ error: 'No se pudo eliminar la cuenta. Inténtalo de nuevo.' });
  }
});

app.get('/api/auth/me', authenticate, (req: AuthenticatedRequest, res) => {
  res.json(req.currUser);
});

app.get('/api/steam/status', authenticate, async (req: AuthenticatedRequest, res) => {
  res.json({ linked: Boolean(await db.getSteamId(req.currUser!.id)), configured: Boolean(process.env.STEAM_WEB_API_KEY?.trim()) });
});

app.post('/api/steam/connect', authenticate, async (req: AuthenticatedRequest, res) => {
  const state = crypto.randomBytes(24).toString('hex');
  for (const [key, value] of steamLinkStates) if (value.expiresAt < Date.now()) steamLinkStates.delete(key);
  steamLinkStates.set(state, { userId: req.currUser!.id, expiresAt: Date.now() + 10 * 60_000 });
  const protocol = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol;
  const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host');
  if (!host) return res.status(400).json({ error: 'No se pudo determinar el dominio de GameTracker.' });
  const callback = `${protocol}://${host}/api/steam/callback`;
  const steamUrl = new URL('https://steamcommunity.com/openid/login');
  steamUrl.search = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${callback}?state=${state}`,
    'openid.realm': `${protocol}://${host}/`,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
  }).toString();
  res.json({ url: steamUrl.toString() });
});

app.get('/api/steam/callback', async (req, res) => {
  const failUrl = new URL('/profile?steam=error', publicAppUrl);
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const pending = steamLinkStates.get(state);
  steamLinkStates.delete(state);
  if (!pending || pending.expiresAt < Date.now()) return res.redirect(failUrl.toString());

  const claimedId = typeof req.query['openid.claimed_id'] === 'string' ? req.query['openid.claimed_id'] : '';
  const identity = typeof req.query['openid.identity'] === 'string' ? req.query['openid.identity'] : '';
  const signedFields = typeof req.query['openid.signed'] === 'string' ? req.query['openid.signed'].split(',') : [];
  const steamIdMatch = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimedId);
  const requiredSignedFields = ['claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle', 'op_endpoint'];
  if (req.query['openid.mode'] !== 'id_res' || req.query['openid.op_endpoint'] !== 'https://steamcommunity.com/openid/login' || !steamIdMatch || identity !== claimedId || requiredSignedFields.some(field => !signedFields.includes(field))) {
    return res.redirect(failUrl.toString());
  }

  const nonce = String(req.query['openid.response_nonce'] || '');
  const protocol = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol;
  const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || '';
  const callback = `${protocol}://${host}/api/steam/callback`;
  if (!nonce || req.query['openid.return_to'] !== `${callback}?state=${state}`) {
    return res.redirect(failUrl.toString());
  }
  const verification = new URLSearchParams();
  for (const [key, raw] of Object.entries(req.query)) {
    if (key.startsWith('openid.') && typeof raw === 'string') verification.set(key, raw);
  }
  verification.set('openid.mode', 'check_authentication');
  try {
    const response = await fetch('https://steamcommunity.com/openid/login', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: verification,
      signal: AbortSignal.timeout(15_000)
    });
    const body = await response.text();
    if (!response.ok || !/^is_valid:true\s*$/m.test(body)) return res.redirect(failUrl.toString());
    const linked = await db.linkSteamAccount(pending.userId, steamIdMatch[1]);
    if (!linked) return res.redirect(new URL('/profile?steam=unavailable', publicAppUrl).toString());
    return res.redirect(new URL('/profile?steam=linked', publicAppUrl).toString());
  } catch (error) {
    console.error('Steam OpenID verification failed:', error);
    return res.redirect(failUrl.toString());
  }
});

app.delete('/api/steam/connect', authenticate, async (req: AuthenticatedRequest, res) => {
  await db.unlinkSteamAccount(req.currUser!.id);
  res.json({ linked: false });
});

app.post('/api/steam/import', authenticate, async (req: AuthenticatedRequest, res) => {
  const steamId = await db.getSteamId(req.currUser!.id);
  if (!steamId) return res.status(409).json({ error: 'Conecta primero tu cuenta de Steam.' });
  const apiKey = process.env.STEAM_WEB_API_KEY?.trim();
  if (!apiKey) return res.status(503).json({ error: 'La importación de Steam todavía no está configurada en el servidor.' });

  try {
    const steamUrl = new URL('https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/');
    steamUrl.search = new URLSearchParams({ key: apiKey, steamid: steamId, include_appinfo: 'false', include_played_free_games: 'true' }).toString();
    const steamResponse = await fetch(steamUrl, { signal: AbortSignal.timeout(30_000) });
    if (!steamResponse.ok) return res.status(502).json({ error: 'Steam no pudo devolver la biblioteca. Revisa la privacidad de los detalles de tus juegos.' });
    const payload = await steamResponse.json() as { response?: { game_count?: number; games?: Array<{ appid?: number; playtime_forever?: number }> } };
    const steamGames = Array.isArray(payload.response?.games) ? payload.response.games : [];
    if (payload.response?.game_count && steamGames.length === 0) {
      return res.status(409).json({ error: 'Steam no ha devuelto juegos. Comprueba que los detalles de tu perfil y biblioteca sean públicos.' });
    }

    const mapped = new Map<number, import('../../shared/types.ts').Game>();
    for (let index = 0; index < steamGames.length; index += 400) {
      const batch = steamGames.slice(index, index + 400);
      const games = await IgdbService.getSteamGames(batch.map(game => Number(game.appid)));
      for (const [id, game] of games) mapped.set(id, game);
    }
    const importRows = steamGames.flatMap(game => {
      const appId = Number(game.appid);
      const catalogGame = mapped.get(appId);
      if (!catalogGame) return [];
      return [{ gameId: catalogGame.igdbId, hoursPlayed: Math.round(Math.max(0, Number(game.playtime_forever) || 0) / 60 * 10) / 10 }];
    });
    const counts = await db.saveImportedGames(req.currUser!.id, importRows);
    res.json({ ...counts, imported: importRows.length, unmatched: steamGames.length - importRows.length });
  } catch (error) {
    console.error('Steam library import failed:', error);
    res.status(502).json({ error: 'No se pudo importar la biblioteca de Steam. Inténtalo de nuevo.' });
  }
});

app.get('/api/playstation/status', authenticate, async (req: AuthenticatedRequest, res) => {
  const connection = await db.getPsnConnection(req.currUser!.id);
  res.json({ connected: Boolean(connection), configured: isPsnEncryptionConfigured() });
});

app.post('/api/playstation/connect', authenticate, playStationConnectRateLimit, async (req: AuthenticatedRequest, res) => {
  if (!isPsnEncryptionConfigured()) {
    return res.status(503).json({ error: 'La conexión de PlayStation no está configurada en el servidor.' });
  }
  const npsso = typeof req.body?.npsso === 'string' ? req.body.npsso.trim() : '';
  if (npsso.length < 40 || npsso.length > 256 || /\s/.test(npsso)) {
    return res.status(400).json({ error: 'El token NPSSO no parece válido.' });
  }
  try {
    const connection = await connectPlayStation(npsso);
    await db.savePsnConnection(req.currUser!.id, connection.refreshTokenEncrypted);
    res.json({ connected: true });
  } catch {
    res.status(400).json({ error: 'No se pudo validar el token de PlayStation. Obtén un NPSSO nuevo e inténtalo otra vez.' });
  }
});

app.delete('/api/playstation/connect', authenticate, async (req: AuthenticatedRequest, res) => {
  await db.unlinkPsnAccount(req.currUser!.id);
  res.json({ connected: false });
});

const normalizePsnTitle = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const playStationDurationHours = (duration: string) => {
  const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec(duration);
  if (!match) return 0;
  const hours = Number(match[1] || 0) + Number(match[2] || 0) / 60 + Number(match[3] || 0) / 3600;
  return Math.round(hours * 10) / 10;
};

app.post('/api/playstation/import', authenticate, playStationImportRateLimit, async (req: AuthenticatedRequest, res) => {
  if (!isPsnEncryptionConfigured()) return res.status(503).json({ error: 'La conexión de PlayStation no está configurada en el servidor.' });
  const connection = await db.getPsnConnection(req.currUser!.id);
  if (!connection) return res.status(409).json({ error: 'Conecta primero tu cuenta de PlayStation.' });

  try {
    const refreshToken = decryptPsnRefreshToken(connection.refreshTokenEncrypted);
    const library = await fetchPlayStationLibrary(refreshToken, async rotatedToken => {
      await db.savePsnConnection(req.currUser!.id, encryptPsnRefreshToken(rotatedToken));
    });

    const playedById = new Map(library.played.map(title => [title.titleId, title]));
    const playedByName = new Map(library.played.map(title => [normalizePsnTitle(title.name), title]));
    const allTitles = new Map<string, { name: string; purchased?: (typeof library.purchased)[number]; played?: (typeof library.played)[number] }>();
    for (const item of library.purchased) {
      const key = normalizePsnTitle(item.name);
      if (key) allTitles.set(key, { name: item.name, purchased: item, played: playedById.get(item.titleId) ?? playedByName.get(key) });
    }
    for (const item of library.played) {
      const key = normalizePsnTitle(item.name);
      if (!key) continue;
      const existing = allTitles.get(key);
      allTitles.set(key, { name: item.name, purchased: existing?.purchased, played: item });
    }

    const gamesByName = new Map<string, Game>();
    const productTitles = [...allTitles.entries()].flatMap(([key, title]) => title.purchased?.productId
      ? [{ key, productId: title.purchased.productId }]
      : []);
    let productLookupFailed = false;
    if (productTitles.length) {
      try {
        for (const [key, game] of await IgdbService.getPlayStationGamesByProducts(productTitles)) gamesByName.set(key, game);
      } catch {
        productLookupFailed = true;
      }
    }
    const titlesNeedingNameLookup = [...allTitles.entries()].filter(([key]) => !gamesByName.has(key));
    let nameLookupFailed = false;
    if (titlesNeedingNameLookup.length) {
      try {
        const nameMatches = await IgdbService.getGamesByNames(titlesNeedingNameLookup.map(([, title]) => title.name));
        for (const [key, title] of titlesNeedingNameLookup) {
          const game = nameMatches.get(normalizePsnTitle(title.name));
          if (game) gamesByName.set(key, game);
        }
      } catch {
        nameLookupFailed = true;
      }
    }
    if (productLookupFailed && nameLookupFailed && gamesByName.size === 0) {
      throw new PlayStationSyncError('catalog_unavailable');
    }
    const importedByGame = new Map<number, { gameId: number; hoursPlayed: number; played: boolean }>();
    for (const [key, title] of allTitles) {
      const game = gamesByName.get(key);
      if (!game) continue;
      const playData = title.played ?? playedById.get(title.purchased?.titleId ?? '');
      const row = { gameId: game.igdbId, hoursPlayed: playData ? playStationDurationHours(playData.playDuration) : 0, played: Boolean(playData) };
      const previous = importedByGame.get(game.igdbId);
      if (!previous || (row.played && !previous.played) || (row.played === previous.played && row.hoursPlayed > previous.hoursPlayed)) {
        importedByGame.set(game.igdbId, row);
      }
    }
    const importRows = [...importedByGame.values()];
    const counts = await db.saveImportedGames(req.currUser!.id, importRows);
    const warning = [
      ...(library.warnings.includes('purchased_unavailable') ? ['No se pudo consultar la lista de compras de PSN.'] : []),
      ...(library.warnings.includes('played_unavailable') ? ['No se pudo consultar la lista de juegos jugados de PSN; las compras sin datos de juego se han añadido a wishlist.'] : [])
    ].join(' ') || undefined;
    res.json({ ...counts, imported: importRows.length, unmatched: allTitles.size - [...allTitles.keys()].filter(name => gamesByName.has(name)).length, warning });
  } catch (error) {
    if (error instanceof PlayStationSyncError) {
      const errors = {
        reauth_required: 'La sesión de PlayStation ha caducado o Sony la rechazó. Vuelve a conectar tu cuenta e inténtalo de nuevo.',
        library_unavailable: 'PlayStation no ha permitido consultar tu biblioteca. Comprueba que los detalles de tus juegos sean públicos e inténtalo más tarde.',
        catalog_unavailable: 'PlayStation respondió, pero el catálogo de juegos no está disponible ahora. Inténtalo de nuevo más tarde.'
      } as const;
      return res.status(502).json({ error: errors[error.code] });
    }
    res.status(502).json({ error: 'No se pudo guardar la sincronización de PlayStation. Inténtalo de nuevo.' });
  }
});

app.get('/api/xbox/status', authenticate, async (req: AuthenticatedRequest, res) => {
  const connection = await db.getXboxConnection(req.currUser!.id);
  res.json({ connected: Boolean(connection), gamertag: connection?.gamertag ?? '', configured: isXboxConfigured() });
});

app.post('/api/xbox/connect', authenticate, xboxConnectRateLimit, (req: AuthenticatedRequest, res) => {
  if (!isXboxConfigured()) {
    return res.status(503).json({ error: 'La conexión de Xbox aún no está configurada en el servidor.' });
  }
  try {
    const state = crypto.randomBytes(24).toString('hex');
    for (const [key, value] of xboxLinkStates) if (value.expiresAt < Date.now()) xboxLinkStates.delete(key);
    xboxLinkStates.set(state, { userId: req.currUser!.id, expiresAt: Date.now() + 10 * 60_000 });
    const authorizeUrl = new URL('https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize');
    authorizeUrl.search = new URLSearchParams({
      client_id: process.env.XBOX_CLIENT_ID!.trim(),
      response_type: 'code',
      response_mode: 'query',
      redirect_uri: xboxRedirectUri(),
      scope: 'XboxLive.signin XboxLive.offline_access',
      state,
      prompt: 'select_account'
    }).toString();
    res.json({ url: authorizeUrl.toString() });
  } catch {
    res.status(503).json({ error: 'La conexión de Xbox aún no está configurada en el servidor.' });
  }
});

app.get('/api/xbox/callback', async (req, res) => {
  const resultUrl = (result: 'linked' | 'error' | 'unavailable') => new URL(`/profile?xbox=${result}`, publicAppUrl).toString();
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const pending = xboxLinkStates.get(state);
  xboxLinkStates.delete(state);
  if (!pending || pending.expiresAt < Date.now() || typeof req.query.code !== 'string' || req.query.error) {
    return res.redirect(resultUrl('error'));
  }

  try {
    const connection = await connectXbox(req.query.code);
    const saved = await db.saveXboxConnection(
      pending.userId,
      connection.xuid,
      connection.gamertag,
      connection.refreshTokenEncrypted
    );
    return res.redirect(resultUrl(saved ? 'linked' : 'unavailable'));
  } catch (error) {
    console.error('Xbox account connection failed:', error);
    return res.redirect(resultUrl('error'));
  }
});

app.delete('/api/xbox/connect', authenticate, async (req: AuthenticatedRequest, res) => {
  await db.unlinkXboxAccount(req.currUser!.id);
  res.json({ connected: false });
});

app.post('/api/xbox/import', authenticate, xboxImportRateLimit, async (req: AuthenticatedRequest, res) => {
  if (!isXboxConfigured()) return res.status(503).json({ error: 'La conexión de Xbox aún no está configurada en el servidor.' });
  const connection = await db.getXboxConnection(req.currUser!.id);
  if (!connection) return res.status(409).json({ error: 'Conecta primero tu cuenta de Xbox.' });

  try {
    const library = await fetchXboxLibrary(connection.refreshTokenEncrypted, async encryptedToken => {
      await db.rotateXboxRefreshToken(req.currUser!.id, encryptedToken);
    });
    const gamesByTitleId = await IgdbService.getXboxGamesByTitleIds(library.titles.map(title => title.titleId));
    const titlesWithNames = library.titles.filter(title => title.name.trim());
    const gamesByName = titlesWithNames.length
      ? await IgdbService.getGamesByNames(titlesWithNames.map(title => title.name))
      : new Map<string, Game>();
    const normalizeXboxTitle = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const importedByGame = new Map<number, { gameId: number; hoursPlayed: number; played: boolean }>();
    let matchedTitleCount = 0;
    for (const title of library.titles) {
      const game = gamesByTitleId.get(title.titleId) ?? (title.name ? gamesByName.get(normalizeXboxTitle(title.name)) : undefined);
      if (!game) continue;
      matchedTitleCount += 1;
      const imported = importedByGame.get(game.igdbId);
      importedByGame.set(game.igdbId, {
        gameId: game.igdbId,
        hoursPlayed: 0,
        played: Boolean(imported?.played || library.playedTitleIds.has(title.titleId))
      });
    }
    const importRows = [...importedByGame.values()];
    const counts = await db.saveImportedGames(req.currUser!.id, importRows);
    const warning = library.warnings.length
      ? 'Xbox no pudo devolver los nombres de algunos juegos jugados; se importaron los títulos que pudieron identificarse.'
      : undefined;
    res.json({
      ...counts,
      imported: importRows.length,
      unmatched: library.titles.length - matchedTitleCount,
      warning
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'reauth_required') {
      return res.status(401).json({ error: 'La sesión de Xbox ha caducado. Desconecta y vuelve a conectar tu cuenta.' });
    }
    if (message === 'permission_denied') {
      return res.status(403).json({ error: 'Xbox no permite consultar el inventario de esta cuenta.' });
    }
    if (message === 'inventory_unavailable') {
      return res.status(502).json({ error: 'Xbox no pudo devolver el inventario ahora. Inténtalo de nuevo más tarde.' });
    }
    console.error('Xbox library import failed:', error);
    return res.status(502).json({ error: 'No se pudo sincronizar la biblioteca de Xbox. Inténtalo de nuevo.' });
  }
});

app.get('/api/auth/methods', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = await db.getAuthUserById(req.currUser!.id);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
  res.json({ hasPassword: Boolean(user.passwordHash), hasGoogle: Boolean(user.googleSub) });
});


// --- ENDPOINTS DE USUARIOS ---

// Obtener perfiles públicos
app.get('/api/users', async (req, res) => {
  const query = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  if (!query) return res.json([]);

  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = getCookie(req, SESSION_COOKIE_NAME) || bearerToken;
  const currentUser = token ? await db.getUserBySessionToken(token) : null;

  const users = await db.searchUsersByUsername(query);
  const visibleUsers = currentUser ? users.filter(user => user.id !== currentUser.id) : users;
  res.json(visibleUsers.map(({ email: _email, ...user }) => user));
});

app.get('/api/users/:id', async (req, res) => {
  const user = await db.getUser(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado.' });
  }
  const followersCount = (await db.getFollowers(user.id)).length;
  const followingCount = (await db.getFollowing(user.id)).length;
  res.json({ ...toPublicUser(user), followersCount, followingCount });
});

app.get('/api/users/:id/favorites', async (req, res) => {
  const user = await db.getUser(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
  res.json(await db.getFavoriteGames(user.id));
});

app.put('/api/users/profile/favorites', authenticate, async (req: AuthenticatedRequest, res) => {
  const ids: unknown = req.body?.gameIds;
  if (!Array.isArray(ids) || ids.length > 4 || ids.some(id => !Number.isInteger(id) || id <= 0)
    || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'Selecciona hasta cuatro juegos distintos.' });
  }

  try {
    const games = await Promise.all(ids.map(async (id: number) => {
      const existing = await db.getGame(id);
      if (existing) return existing;
      const game = await IgdbService.getGameDetails(id);
      if (game) await db.saveGame(game);
      return game;
    }));
    if (games.some(game => !game)) return res.status(404).json({ error: 'No se encontró uno de los juegos seleccionados.' });
    const favorites = await db.setFavoriteGames(req.currUser!.id, ids as number[]);
    res.json(favorites);
  } catch (error) {
    console.error('Error updating favorite games:', error);
    res.status(500).json({ error: 'No se pudieron guardar los juegos favoritos.' });
  }
});

// Modificar perfil de usuario
app.put('/api/users/profile', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const { username, bio, avatar } = req.body;

  if (username !== undefined && (typeof username !== 'string' || !USERNAME_PATTERN.test(username.trim()))) {
    return res.status(400).json({ error: 'El nombre de usuario debe tener entre 3 y 24 letras, números, guiones o guiones bajos.' });
  }

  if (avatar !== undefined && avatar !== '') {
    if (
      typeof avatar !== 'string' ||
      !isValidAvatarDataUrl(avatar)
    ) {
      return res.status(400).json({ error: 'La imagen de perfil no es válida (PNG, JPG o WebP, máx. 150 KB).' });
    }
  }
  if (username && username.toLowerCase() !== user.username.toLowerCase()) {
    const existing = await db.getUserByUsername(username);
    if (existing) {
      return res.status(400).json({ error: 'El nombre de usuario ya está tomado.' });
    }
  }

  const updated = await db.updateUser(user.id, {
    username: username || user.username,
    bio: bio !== undefined ? bio : user.bio,
    avatar: avatar || user.avatar
  });

  res.json(updated);
});

// --- ENDPOINTS DE SOCIAL ---

// Feed de actividad (público o seguido)
app.get('/api/social/feed', async (req, res) => {
  const userId = req.query.userId as string;
  const scope = req.query.scope as string; // 'all' or 'following'

  const withUsers = async (activities: Activity[]) => Promise.all(activities.map(async (activity) => ({
    ...activity,
    author: toPublicUser(await db.getUser(activity.userId)),
    targetUser: activity.targetUserId ? toPublicUser(await db.getUser(activity.targetUserId)) : null
  })));

  if (scope === 'following' && userId) {
    const following = await db.getFollowing(userId);
    // Include user's own activity as well
    const feed = await db.getActivities([...following, userId]);
    return res.json(await withUsers(feed));
  }

  const feed = await db.getActivities();
  res.json(await withUsers(feed));
});

  app.post('/api/games/import/:id', async (req, res) => {
    const id = parseInt(req.params.id);

    try {
      const existing = await db.getGame(id);

      if (existing) {
        return res.json(existing);
      }

      const game = await IgdbService.getGameDetails(id);

      if (!game) {
        return res.status(404).json({
          error: 'Juego no encontrado'
        });
      }

      await db.saveGame(game);

      res.json(game);
    } catch (err: any) {
      res.status(500).json({
        error: err.message
      });
    }
  });

// Seguir/Dejar de seguir a un usuario
app.get('/api/push/config', (_req, res) => {
  res.json({ configured: isPushConfigured() });
});

app.post('/api/push/devices', authenticate, async (req: AuthenticatedRequest, res) => {
  if (!isPushConfigured()) {
    return res.status(503).json({ error: 'Las notificaciones push todavía no están configuradas en el servidor.' });
  }

  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const previousToken = typeof req.body?.previousToken === 'string' ? req.body.previousToken.trim() : '';
  const platform = req.body?.platform;
  const language = req.body?.language === 'en' ? 'en' : 'es';
  if (token.length < 20 || token.length > 4096) {
    return res.status(400).json({ error: 'El token de notificaciones no es válido.' });
  }
  if (platform !== 'android' && platform !== 'ios') {
    return res.status(400).json({ error: 'La plataforma móvil no es válida.' });
  }
  if (previousToken.length > 4096) {
    return res.status(400).json({ error: 'El token anterior no es válido.' });
  }

  await db.savePushDevice(req.currUser!.id, token, platform, language, previousToken || undefined);
  res.status(204).end();
});

app.delete('/api/push/devices', authenticate, async (req: AuthenticatedRequest, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token.length < 20 || token.length > 4096) {
    return res.status(400).json({ error: 'El token de notificaciones no es válido.' });
  }
  await db.removePushDevice(req.currUser!.id, token);
  res.status(204).end();
});

app.post('/api/social/follow/:userId', authenticate, async (req: AuthenticatedRequest, res) => {
  const me = req.currUser!;
  const targetId = req.params.userId;

  if (me.id === targetId) {
    return res.status(400).json({ error: 'No puedes seguirte a ti mismo.' });
  }

  const target = await db.getUser(targetId);
  if (!target) {
    return res.status(404).json({ error: 'Usuario no encontrado.' });
  }

  const isFollowingNow = await db.toggleFollow(me.id, target.id);

  if (isFollowingNow) {
    // Register activity
    await db.addActivity({
      id: `act_${Date.now()}`,
      userId: me.id,
      type: 'FOLLOWED',
      targetUserId: target.id,
      details: `@${me.username} comenzó a seguir a @${target.username}`,
      createdAt: new Date().toISOString()
    });

    void db.getPushDevices(target.id)
      .then(devices => sendNewFollowerPushes(devices, me.username, me.id))
      .then(invalidTokens => db.removePushTokens(invalidTokens))
      .catch(error => {
        console.error('No se pudo enviar la notificación de nuevo seguidor:', error instanceof Error ? error.message : 'Error desconocido.');
      });
  }

  res.json({ following: isFollowingNow });
});

// Listas de seguidores/seguidos
app.get('/api/social/followers/:userId', async (req, res) => {
  const ids = await db.getFollowers(req.params.userId);
  const users = (await Promise.all(ids.map(id => db.getUser(id)))).filter(Boolean);
  res.json(users.map(user => toPublicUser(user!)));
});

app.get('/api/social/following/:userId', async (req, res) => {
  const ids = await db.getFollowing(req.params.userId);
  const users = (await Promise.all(ids.map(id => db.getUser(id)))).filter(Boolean);
  res.json(users.map(user => toPublicUser(user!)));
});

const roadmapModeratorIds = new Set(
  (process.env.ROADMAP_MODERATOR_USER_IDS || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean)
);
const isRoadmapModerator = (user: User) => roadmapModeratorIds.has(user.id);

app.get('/api/roadmap', async (req, res) => {
  const bearerToken = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : null;
  const sessionToken = getCookie(req, SESSION_COOKIE_NAME) || bearerToken;
  const user = sessionToken ? await db.getUserBySessionToken(sessionToken) : null;
  res.json(await db.getRoadmapSuggestions(user?.id ?? null));
});

app.post('/api/roadmap', authenticate, roadmapSuggestionRateLimit, async (req: AuthenticatedRequest, res) => {
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (title.length < 5 || title.length > 120) {
    return res.status(400).json({ error: 'El título debe tener entre 5 y 120 caracteres.' });
  }
  if (description.length > 600) {
    return res.status(400).json({ error: 'La descripción no puede superar los 600 caracteres.' });
  }

  const suggestion = await db.createRoadmapSuggestion(req.currUser!.id, title, description);
  res.status(201).json(suggestion);
});

app.post('/api/roadmap/:suggestionId/vote', authenticate, roadmapVoteRateLimit, async (req: AuthenticatedRequest, res) => {
  const suggestions = await db.getRoadmapSuggestions(req.currUser!.id);
  if (!suggestions.some(suggestion => suggestion.id === req.params.suggestionId)) {
    return res.status(404).json({ error: 'Sugerencia no encontrada.' });
  }

  await db.toggleRoadmapVote(req.currUser!.id, req.params.suggestionId);
  const suggestion = (await db.getRoadmapSuggestions(req.currUser!.id))
    .find(item => item.id === req.params.suggestionId);
  res.json({ suggestion });
});

app.patch('/api/roadmap/:suggestionId', authenticate, async (req: AuthenticatedRequest, res) => {
  const moderator = req.currUser!;
  if (!isRoadmapModerator(moderator)) {
    return res.status(403).json({ error: 'No tienes permiso para moderar la hoja de ruta.' });
  }

  const suggestions = await db.getRoadmapSuggestions(moderator.id);
  const existing = suggestions.find(suggestion => suggestion.id === req.params.suggestionId);
  if (!existing) {
    return res.status(404).json({ error: 'Sugerencia no encontrada.' });
  }

  const status = req.body?.status ?? existing.status;
  const response = typeof req.body?.response === 'string' ? req.body.response.trim() : existing.response;
  if (!roadmapStatuses.includes(status)) {
    return res.status(400).json({ error: 'El estado de la sugerencia no es válido.' });
  }
  if (response.length > 2000) {
    return res.status(400).json({ error: 'La respuesta no puede superar los 2000 caracteres.' });
  }

  await db.updateRoadmapSuggestion(existing.id, status, response, moderator.id);
  const updated = (await db.getRoadmapSuggestions(moderator.id))
    .find(suggestion => suggestion.id === existing.id);
  res.json(updated);
});

// --- ENDPOINTS DE VIDEOJUEGOS ---

const parseIdList = (value: unknown): number[] | null => {
  if (typeof value !== 'string' || !value.trim()) return [];
  const ids = value.split(',').map(part => Number.parseInt(part, 10));
  return ids.every(id => Number.isSafeInteger(id) && id > 0) ? [...new Set(ids)] : null;
};

app.get('/api/discover/home', async (_req, res) => {
  try {
    res.json(await IgdbService.getDiscoverHome());
  } catch (err: any) {
    console.error('Error loading Discover home:', err);
    const limited = typeof err?.message === 'string' && err.message.includes('(429)');
    res.status(limited ? 429 : 502).json({
      error: limited ? 'IGDB está temporalmente saturada. Inténtalo de nuevo en unos segundos.' : 'No se pudo cargar el catálogo de IGDB.'
    });
  }
});

app.get('/api/discover/popular', async (req, res) => {
  const rawPage = req.query.page === undefined ? '0' : req.query.page;
  if (typeof rawPage !== 'string' || !/^\d+$/.test(rawPage) || !Number.isSafeInteger(Number(rawPage)) || Number(rawPage) > 33) {
    return res.status(400).json({ error: 'La página de juegos populares no es válida.' });
  }

  const page = Number(rawPage);
  const limit = 18;
  try {
    const games = await IgdbService.getPopularNow(500);
    const start = page * limit;
    const items = await IgdbService.withGameDurations(games.slice(start, start + limit));
    res.json({ items, page, hasMore: start + limit < games.length });
  } catch (err: any) {
    console.error('Error loading popular games:', err);
    const limited = typeof err?.message === 'string' && err.message.includes('(429)');
    res.status(limited ? 429 : 502).json({
      error: limited ? 'IGDB está temporalmente saturada. Inténtalo de nuevo en unos segundos.' : 'No se pudieron cargar los juegos populares de IGDB.'
    });
  }
});

app.get('/api/games/search', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const genreIds = parseIdList(req.query.genres);
  const platformIds = parseIdList(req.query.platforms);
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'relevance';
  const page = Number.parseInt(typeof req.query.page === 'string' ? req.query.page : '0', 10);
  const limit = Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '20', 10);
  const yearFrom = req.query.yearFrom === undefined ? undefined : Number.parseInt(String(req.query.yearFrom), 10);
  const yearTo = req.query.yearTo === undefined ? undefined : Number.parseInt(String(req.query.yearTo), 10);
  const minRating = req.query.minRating === undefined ? undefined : Number.parseFloat(String(req.query.minRating));
  const allowedSorts = ['relevance', 'newest', 'rating', 'popularity'];

  if (!genreIds || !platformIds) {
    return res.status(400).json({ error: 'Los filtros de género y plataforma deben ser IDs numéricos.' });
  }
  if (!allowedSorts.includes(sort)) {
    return res.status(400).json({ error: 'Orden de búsqueda no válido.' });
  }
  if (!Number.isInteger(page) || page < 0 || !Number.isInteger(limit) || limit < 1 || limit > 60) {
    return res.status(400).json({ error: 'La página o el límite de resultados no son válidos.' });
  }
  if ((yearFrom !== undefined && (!Number.isInteger(yearFrom) || yearFrom < 1950 || yearFrom > 2100))
    || (yearTo !== undefined && (!Number.isInteger(yearTo) || yearTo < 1950 || yearTo > 2100))
    || (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo)) {
    return res.status(400).json({ error: 'El rango de años no es válido.' });
  }
  if (minRating !== undefined && (!Number.isFinite(minRating) || minRating < 0 || minRating > 100)) {
    return res.status(400).json({ error: 'La valoración mínima debe estar entre 0 y 100.' });
  }

  try {
    const result = await IgdbService.searchCatalog({
      query,
      genreIds,
      platformIds,
      yearFrom,
      yearTo,
      minRating,
      sort: sort as 'relevance' | 'newest' | 'rating' | 'popularity',
      page,
      limit
    });
    res.json(result);
  } catch (err: any) {
    console.error('Error searching IGDB catalog:', err);
    const limited = typeof err?.message === 'string' && err.message.includes('(429)');
    res.status(limited ? 429 : 502).json({
      error: limited ? 'IGDB está temporalmente saturada. Inténtalo de nuevo en unos segundos.' : 'No se pudo consultar el catálogo de IGDB.'
    });
  }
});

app.get('/api/games', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search : '';
  const genreIds = parseIdList(req.query.genre);
  const platformIds = parseIdList(req.query.platform);
  const limit = Math.min(60, Math.max(1, Number.parseInt(String(req.query.limit || '20'), 10) || 20));
  const offset = Math.max(0, Number.parseInt(String(req.query.offset || '0'), 10) || 0);
  try {
    const result = await IgdbService.searchCatalog({
      query: search,
      genreIds: genreIds || [],
      platformIds: platformIds || [],
      sort: req.query.sort === 'newest' ? 'newest'
        : req.query.sort === 'rating' ? 'rating'
          : req.query.sort === 'name' ? 'name'
            : 'popularity',
      page: Math.floor(offset / limit),
      limit
    });
    res.json(result.items);
  } catch (err: any) {
    console.error('Error loading game catalog:', err);
    res.status(502).json({ error: 'No se pudo consultar el catálogo de IGDB.' });
  }
});

app.get('/api/games/igdb/search', async (req, res) => {
  const q = (req.query.q as string) || '';
  try {
    const games = await IgdbService.searchGames(q);
    res.json(games);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/igdb/genres', async (_req, res) => {
  try {
    res.json(await IgdbService.getGenreOptions());
  } catch (err) {
    console.error('Error loading IGDB genres:', err);
    res.status(502).json({ error: 'No se pudieron cargar los géneros de IGDB.' });
  }
});

app.get('/api/igdb/platforms', async (_req, res) => {
  try {
    res.json(await IgdbService.getPlatformOptions());
  } catch (err) {
    console.error('Error loading IGDB platforms:', err);
    res.status(502).json({ error: 'No se pudieron cargar las plataformas de IGDB.' });
  }
});

app.get('/api/games/genres', async (req, res) => {
  try {
    const genres = await IgdbService.getGenres();
    res.json(genres);
  } catch (err: any) {
    console.error('Error loading genres:', err);

    res.status(500).json({
      error: 'No se pudieron cargar los géneros.'
    });
  }
});

// Enlaces directos de tiendas para un juego
app.get('/api/games/:id/stores', async (req, res) => {
  const idNum = parseInt(req.params.id);
  if (isNaN(idNum)) {
    return res.status(400).json({ error: 'ID de juego inválido' });
  }

  try {
    res.json(await IgdbService.getStoreLinks(idNum));
  } catch (err: any) {
    console.error('Store links failed:', err);
    res.json({});
  }
});

// Descripción traducida de un juego (IGDB solo ofrece resúmenes en inglés)
app.get('/api/games/:id/summary', async (req, res) => {
  const idNum = parseInt(req.params.id);
  if (isNaN(idNum)) {
    return res.status(400).json({ error: 'ID de juego inválido' });
  }

  const lang = req.query.lang === 'es' ? 'es' : null;

  try {
    const game = await IgdbService.getGameDetails(idNum);
    if (!game) {
      return res.status(404).json({ error: 'Juego no encontrado' });
    }

    const summary = game.summary?.trim() ?? '';
    if (!lang || !summary || summary === 'No summary available.') {
      return res.json({ summary: game.summary ?? '', translated: false });
    }

    try {
      res.json({ summary: await translateText(summary, lang, `${idNum}:${summary.length}`), translated: true });
    } catch (err) {
      console.error('Summary translation failed:', err);
      res.json({ summary: game.summary, translated: false });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Detalle de juego individual (IGDB/Local)
app.get('/api/games/:id', async (req, res) => {
  const idNum = parseInt(req.params.id);
  if (isNaN(idNum)) {
    return res.status(400).json({ error: 'ID de juego inválido' });
  }

  try {
    const game = await IgdbService.getGameDetails(idNum);
    if (!game) {
      return res.status(404).json({ error: 'Juego no encontrado' });
    }
    res.json(game);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// --- ENDPOINTS DE BIBLIOTECA (USERGAMES) ---

// Biblioteca de un usuario
app.get('/api/users/:id/library', async (req, res) => {
  const userId = req.params.id;
  const userGames = await db.getUserGames(userId);

  try {
    const completeLibrary = await Promise.all(userGames.map(async (ug) => {
      let game = await db.getGame(ug.gameId);
      if (!game) {
        game = await IgdbService.getGameDetails(ug.gameId);
        if (game) {
          await db.saveGame(game);
        }
      }

      return {
        ...ug,
        game: game || {
          igdbId: ug.gameId,
          name: `Juego #${ug.gameId}`,
          slug: 'unknown',
          cover: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1u0f.jpg',
          summary: 'Detalles desconocidos.',
          genres: [],
          platforms: [],
          releaseDate: ''
        }
      };
    }));

    const enrichedGames = await IgdbService.withGameDurations(completeLibrary.map(item => item.game));
    const enrichedById = new Map(enrichedGames.map(game => [game.igdbId, game]));
    res.json(completeLibrary.map(item => ({ ...item, game: enrichedById.get(item.game.igdbId) || item.game })));
  } catch (err: any) {
    console.error('Error loading library for user', userId, err);
    res.status(500).json({ error: err.message });
  }
});

// Guardar o cambiar estado de progreso/puntuación
app.post('/api/library', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const { gameId, status, rating, hoursPlayed, startedAt, completedAt } = req.body;

  const parsedGameId = Number(gameId);
  const validStatuses: GameStatus[] = ['WISHLIST', 'PLAYING', 'PLAYED', 'COMPLETED', 'ABANDONED'];
  if (!Number.isSafeInteger(parsedGameId) || parsedGameId <= 0 || !validStatuses.includes(status)) {
    return res.status(400).json({ error: 'ID de juego o estado inválido.' });
  }

  const parsedRating = rating === undefined ? undefined : Number(rating);
  if (parsedRating !== undefined && (!Number.isInteger(parsedRating) || parsedRating < 0 || parsedRating > 5)) {
    return res.status(400).json({ error: 'La valoración debe ser un número entero entre 0 y 5.' });
  }

  const parsedHours = hoursPlayed === undefined ? undefined : Number(hoursPlayed);
  if (parsedHours !== undefined && (!Number.isFinite(parsedHours) || parsedHours < 0 || parsedHours > 1_000_000)) {
    return res.status(400).json({ error: 'Las horas jugadas deben estar entre 0 y 1.000.000.' });
  }

  // Verify game details exist
  const game = await db.getGame(parsedGameId);
  if (!game) {
    return res.status(404).json({ error: 'Videojuego no encontrado en el sistema. Búscalo en IGDB primero.' });
  }

  const existing = await db.getUserGame(user.id, parsedGameId);
  const userGame: UserGame = {
    userId: user.id,
    gameId: parsedGameId,
    status,
    isInWishlist: status === 'WISHLIST' || (existing?.isInWishlist ?? false),
    rating: parsedRating !== undefined ? parsedRating : (existing ? existing.rating : 0),
    hoursPlayed: parsedHours !== undefined ? parsedHours : (existing ? existing.hoursPlayed : 0),
    startedAt: startedAt !== undefined ? startedAt : (existing ? existing.startedAt : null),
    completedAt: completedAt !== undefined ? completedAt : (existing ? existing.completedAt : null),
    updatedAt: new Date().toISOString()
  };

  const saved = await db.saveUserGame(userGame);

  // Register social Activity if status changed
  if (!existing || existing.status !== status) {
    let actionTxt = 'añadió a su biblioteca';
    if (status === 'COMPLETED') actionTxt = 'completó 🏆';
    else if (status === 'PLAYING') actionTxt = 'está jugando a 🎮';
    else if (status === 'WISHLIST') actionTxt = 'añadió a su wishlist ⭐️';
    else if (status === 'ABANDONED') actionTxt = 'abandonó ❌';
    else if (status === 'PLAYED') actionTxt = 'jugó a';

    await db.addActivity({
      id: `act_${Date.now()}`,
      userId: user.id,
      type: status as ActivityType,
      gameId: game.igdbId,
      details: `${actionTxt} ${game.name}`,
      createdAt: new Date().toISOString()
    });
  }

  res.json({ ...saved, game });
});

// La wishlist es independiente del estado de progreso.
app.put('/api/library/:id/wishlist', authenticate, async (req: AuthenticatedRequest, res) => {
  const gameId = Number(req.params.id);
  const { enabled } = req.body;
  if (!Number.isSafeInteger(gameId) || gameId <= 0 || typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'ID de juego o estado de wishlist inválido.' });
  }
  try {
    const game = await db.getGame(gameId);
    if (!game) return res.status(404).json({ error: 'Videojuego no encontrado.' });
    const existing = await db.getUserGame(req.currUser!.id, gameId);
    const saved = await db.setWishlist(req.currUser!.id, gameId, enabled);
    if (enabled && !existing?.isInWishlist) {
      await db.addActivity({
        id: `act_${crypto.randomUUID()}`,
        userId: req.currUser!.id,
        type: 'WISHLIST',
        gameId,
        details: `añadió a su wishlist ⭐️ ${game.name}`,
        createdAt: new Date().toISOString()
      });
    }
    res.json({ userGame: saved ? { ...saved, game } : null });
  } catch (error) {
    console.error('Wishlist update failed:', error);
    res.status(500).json({ error: 'No se pudo actualizar la wishlist.' });
  }
});

// Eliminar de biblioteca
app.delete('/api/library/:id', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const gameId = parseInt(req.params.id);
  if (isNaN(gameId)) {
    return res.status(400).json({ error: 'ID de juego inválido' });
  }

  const success = await db.deleteUserGame(user.id, gameId);
  res.json({ success });
});

// --- ENDPOINTS DE RESEÑAS ---

// Obtener reseñas de un juego
app.get('/api/reviews/:gameId', async (req, res) => {
  const gameId = parseInt(req.params.gameId);
  const reviews = await db.getReviews(gameId);

  // Decorar con perfiles de usuarios
  const fullReviews = await Promise.all(reviews.map(async r => {
    const author = await db.getUser(r.userId);
    const tracking = await db.getUserGame(r.userId, r.gameId);
    return {
      ...r,
      rating: tracking?.rating ?? 0,
      author: toPublicUser(author) || { username: 'desconocido', avatar: DEFAULT_AVATAR }
    };
  }));

  res.json(fullReviews);
});

// Escribir reseña
app.post('/api/reviews', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const { gameId, title, content, rating } = req.body;

  if (!gameId || !title || !content) {
    return res.status(400).json({ error: 'Campos gameId, title y content son obligatorios.' });
  }

  const game = await db.getGame(parseInt(gameId));
  if (!game) {
    return res.status(444).json({ error: 'El juego debe existir.' });
  }

  const review: Review = {
    id: `rev_${Date.now()}`,
    userId: user.id,
    gameId: parseInt(gameId),
    title,
    content,
    likes: [],
    createdAt: new Date().toISOString()
  };

  await db.saveReview(review);

  // Single source of truth for rating: always persist/read from UserGame.
  const existingUg = await db.getUserGame(user.id, game.igdbId);
  const parsedRating = Number.parseInt(String(rating), 10);
  const normalizedRating =
    Number.isInteger(parsedRating) && parsedRating >= 1 && parsedRating <= 5
      ? parsedRating
      : (existingUg?.rating ?? 0);

  const syncedUserGame = await db.saveUserGame({
    userId: user.id,
    gameId: game.igdbId,
    status: existingUg ? existingUg.status : 'PLAYED',
    isInWishlist: existingUg?.isInWishlist ?? false,
    rating: normalizedRating,
    hoursPlayed: existingUg ? existingUg.hoursPlayed : 0,
    startedAt: existingUg ? existingUg.startedAt : null,
    completedAt: existingUg ? existingUg.completedAt : null,
    updatedAt: new Date().toISOString()
  });

  // Register social activity
  await db.addActivity({
    id: `act_${Date.now()}`,
    userId: user.id,
    type: 'REVIEWED',
    gameId: game.igdbId,
    details: `reseñó ${game.name}: "${title}" (${syncedUserGame.rating > 0 ? syncedUserGame.rating : 'sin'} ⭐)`,
    createdAt: new Date().toISOString()
  });

  res.json(review);
});

// Dar like/Quitar like a reseña
app.post('/api/reviews/:id/like', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const updatedReview = await db.toggleLikeReview(req.params.id, user.id);
  if (!updatedReview) {
    return res.status(404).json({ error: 'Reseña no encontrada.' });
  }
  res.json(updatedReview);
});

// --- ENDPOINTS DE LISTAS PERSONALIZADAS ---

const MAX_LIST_NAME_LENGTH = 80;
const MAX_LIST_DESCRIPTION_LENGTH = 500;
const MAX_LIST_GAMES = 500;
const LIST_GAME_UNAVAILABLE_ERROR = 'No se pudo obtener la información de uno de los juegos. Inténtalo de nuevo en unos segundos.';

const parseGameId = (value: unknown): number | null => {
  const id = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const parseGameIdList = (value: unknown): number[] | null => {
  if (!Array.isArray(value) || value.length > MAX_LIST_GAMES) return null;
  const ids: number[] = [];
  for (const entry of value) {
    const id = parseGameId(entry);
    if (id === null) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
};

// customListItems references games(igdbId), so a game picked from the IGDB search must be
// stored locally before it is attached to a list. Returns the ids that are now stored.
async function ensureGamesStored(gameIds: number[]): Promise<Set<number>> {
  const stored = new Set<number>();
  for (let index = 0; index < gameIds.length; index += 4) {
    await Promise.all(gameIds.slice(index, index + 4).map(async gameId => {
      if (await db.getGame(gameId)) {
        stored.add(gameId);
        return;
      }
      const game = await IgdbService.getGameDetails(gameId);
      if (game) {
        await db.saveGame(game);
        stored.add(gameId);
      }
    }));
  }
  return stored;
}

async function loadListGames(gameIds: number[]): Promise<Game[]> {
  const games = (await Promise.all(gameIds.map(async gameId => {
    const local = await db.getGame(gameId);
    if (local) return local;
    try {
      const game = await IgdbService.getGameDetails(gameId);
      if (game) await db.saveGame(game);
      return game;
    } catch (error) {
      console.warn(`No se pudo recuperar el juego ${gameId} de una lista:`, error);
      return null;
    }
  }))).filter((game): game is Game => Boolean(game));

  try {
    return await IgdbService.withGameDurations(games);
  } catch (error) {
    console.warn('No se pudieron añadir las duraciones a la lista:', error);
    return games;
  }
}

async function serializeList(list: CustomList) {
  const [author, gameIds] = await Promise.all([db.getUser(list.userId), db.getListItems(list.id)]);
  return {
    ...list,
    author: toPublicUser(author),
    // gameIds is the source of truth for membership; games may omit an entry IGDB could not return.
    gameIds,
    games: await loadListGames(gameIds)
  };
}

async function getOwnedList(req: AuthenticatedRequest, res: express.Response): Promise<CustomList | null> {
  const list = await db.getList(req.params.id);
  if (!list) {
    res.status(404).json({ error: 'Lista no encontrada.' });
    return null;
  }
  if (list.userId !== req.currUser!.id) {
    res.status(403).json({ error: 'No tienes permiso para editar esta lista.' });
    return null;
  }
  return list;
}

// Listas públicas, opcionalmente filtradas por creador.
app.get('/api/lists', async (req, res) => {
  try {
    const userId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
    const lists = await db.getLists(userId);
    res.json(await Promise.all(lists.map(serializeList)));
  } catch (error) {
    console.error('Error obteniendo las listas:', error);
    res.status(500).json({ error: 'No se pudieron cargar las listas.' });
  }
});

// Detalle público de lista.
app.get('/api/lists/:id', async (req, res) => {
  const list = await db.getList(req.params.id);
  if (!list) return res.status(404).json({ error: 'Lista no encontrada' });
  res.json(await serializeList(list));
});

// Crear lista (con sus juegos iniciales en una sola transacción).
app.post('/api/lists', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const { name, description, gameIds } = req.body ?? {};

  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (!trimmedName) {
    return res.status(400).json({ error: 'El nombre de la lista es obligatorio.' });
  }
  if (trimmedName.length > MAX_LIST_NAME_LENGTH) {
    return res.status(400).json({ error: 'El nombre de la lista es demasiado largo.' });
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > MAX_LIST_DESCRIPTION_LENGTH)) {
    return res.status(400).json({ error: 'La descripción de la lista no es válida.' });
  }
  const ids = gameIds === undefined ? [] : parseGameIdList(gameIds);
  if (!ids) {
    return res.status(400).json({ error: 'La lista de juegos no es válida.' });
  }

  const stored = await ensureGamesStored(ids);
  if (stored.size !== ids.length) {
    return res.status(503).json({ error: LIST_GAME_UNAVAILABLE_ERROR });
  }

  const newList: CustomList = {
    id: `list_${crypto.randomUUID()}`,
    userId: user.id,
    name: trimmedName,
    description: typeof description === 'string' ? description.trim() : '',
    createdAt: new Date().toISOString()
  };
  await db.createListWithItems(newList, ids);

  // The list is already saved: a failed activity entry must not turn it into an error.
  try {
    await db.addActivity({
      id: `act_${crypto.randomUUID()}`,
      userId: user.id,
      type: 'LIST_CREATED',
      details: `creó la lista '${trimmedName}' 📁`,
      createdAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('No se pudo registrar la actividad de la lista creada:', error);
  }

  res.status(201).json(await serializeList(newList));
});

// Actualizar lista
app.put('/api/lists/:id', authenticate, async (req: AuthenticatedRequest, res) => {
  const list = await getOwnedList(req, res);
  if (!list) return;
  const { name, description, gameIds } = req.body ?? {};

  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_LIST_NAME_LENGTH)) {
    return res.status(400).json({ error: 'El nombre de la lista no es válido.' });
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > MAX_LIST_DESCRIPTION_LENGTH)) {
    return res.status(400).json({ error: 'La descripción de la lista no es válida.' });
  }
  const ids = gameIds === undefined ? undefined : parseGameIdList(gameIds);
  if (ids === null) {
    return res.status(400).json({ error: 'La lista de juegos no es válida.' });
  }
  if (ids) {
    const stored = await ensureGamesStored(ids);
    if (stored.size !== ids.length) {
      return res.status(503).json({ error: LIST_GAME_UNAVAILABLE_ERROR });
    }
  }

  const updatedList = await db.updateList(list.id, {
    name: typeof name === 'string' ? name.trim() : list.name,
    description: typeof description === 'string' ? description.trim() : list.description
  });
  if (!updatedList) return res.status(404).json({ error: 'Lista no encontrada.' });
  if (ids) await db.saveListItems(list.id, ids);

  res.json({ ...updatedList, gameIds: await db.getListItems(list.id) });
});

// Añadir un juego a una lista. Es idempotente: repetirlo no duplica el juego.
app.post('/api/lists/:id/games', authenticate, async (req: AuthenticatedRequest, res) => {
  const list = await getOwnedList(req, res);
  if (!list) return;
  const gameId = parseGameId(req.body?.gameId);
  if (gameId === null) return res.status(400).json({ error: 'El juego no es válido.' });

  const stored = await ensureGamesStored([gameId]);
  if (!stored.has(gameId)) return res.status(503).json({ error: LIST_GAME_UNAVAILABLE_ERROR });

  await db.addListItem(list.id, gameId);
  res.json({ listId: list.id, gameIds: await db.getListItems(list.id) });
});

// Quitar un juego de una lista. Es idempotente: quitar uno que no está no falla.
app.delete('/api/lists/:id/games/:gameId', authenticate, async (req: AuthenticatedRequest, res) => {
  const list = await getOwnedList(req, res);
  if (!list) return;
  const gameId = parseGameId(req.params.gameId);
  if (gameId === null) return res.status(400).json({ error: 'El juego no es válido.' });

  await db.removeListItem(list.id, gameId);
  res.json({ listId: list.id, gameIds: await db.getListItems(list.id) });
});

// Eliminar lista
app.delete('/api/lists/:id', authenticate, async (req: AuthenticatedRequest, res) => {
  const user = req.currUser!;
  const list = await db.getList(req.params.id);
  if (!list) return res.status(404).json({ error: 'Lista no encontrada.' });

  if (list.userId !== user.id) {
    return res.status(403).json({ error: 'No tienes permiso para borrar esta lista.' });
  }

  await db.deleteList(list.id);
  res.json({ success: true });
});

// --- ENDPOINTS DE ESTADÍSTICAS ---
app.get('/api/users/:id/stats', async (req, res) => {
  try {
    const stats = await db.getUserStats(req.params.id);
    res.json(stats);
  } catch (error) {
    console.error(
      '❌ Error obteniendo estadísticas:',
      error
    );

    res.status(500).json({
      error: 'No se pudieron calcular las estadísticas.'
    });
  }
});

// Unknown API routes answer JSON so clients never try to parse an HTML page.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

// Last-resort error handler: always JSON, never the default HTML stack page.
app.use((error: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  const type = (error as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'La petición no es válida.' });
  }
  if (type === 'entity.too.large') {
    return res.status(413).json({ error: 'La petición es demasiado grande.' });
  }
  console.error(`❌ Error no controlado en ${req.method} ${req.path}:`, error);
  res.status(500).json({ error: 'Ha ocurrido un error inesperado. Inténtalo de nuevo.' });
});

process.on('unhandledRejection', reason => {
  console.error('❌ Promesa rechazada sin controlar:', reason);
});

async function startServer() {
  await initDb();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 GameTracker Express Server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('❌ No se pudo iniciar el servidor:', err);
  process.exit(1);
});
