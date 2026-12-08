import { Capacitor, CapacitorHttp } from '@capacitor/core';

const androidApiOrigin = import.meta.env.VITE_ANDROID_API_ORIGIN || 'https://gametracker-wk5b.onrender.com';

// User-facing messages. They are Spanish keys of the i18n dictionary, so screens that pass
// error messages through t() show them translated.
export const API_ERROR_MESSAGES = {
  network: 'No se pudo conectar con el servidor. Comprueba tu conexión a internet e inténtalo de nuevo.',
  timeout: 'El servidor está tardando demasiado en responder. Inténtalo de nuevo.',
  unavailable: 'El servidor no está disponible en este momento. Inténtalo de nuevo en unos segundos.',
  invalid: 'No se pudo completar la solicitud. Inténtalo de nuevo.'
} as const;

export type ApiErrorKind = 'network' | 'timeout';

/** Thrown when no HTTP response arrived: offline, DNS failure, refused connection or timeout. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;

  constructor(kind: ApiErrorKind, cause?: unknown) {
    super(API_ERROR_MESSAGES[kind], { cause });
    this.name = 'ApiError';
    this.kind = kind;
  }
}

// Render can take close to a minute to wake a sleeping instance, so a single attempt may wait long.
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_DELAYS_MS = [1_000, 2_500, 5_000];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const GATEWAY_STATUSES = new Set([502, 503, 504]);
const DNS_ERROR = /unable to resolve host|unknownhost|name not resolved|enotfound|no address associated/i;

type Attempt =
  | { kind: 'response'; response: Response }
  | { kind: 'error'; error: ApiError; dns: boolean };

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!path.startsWith('/api/')) {
    throw new Error('API requests must use an /api/ path.');
  }
  if (Capacitor.isNativePlatform()) validateNativeRequest(init);

  const method = (init?.method || 'GET').toUpperCase();
  const safe = SAFE_METHODS.has(method);
  const signal = init?.signal ?? undefined;

  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const result = await attemptRequest(path, init, signal);
    const retriesLeft = attempt < RETRY_DELAYS_MS.length;

    if (result.kind === 'error') {
      // Reads are always safe to repeat. A write is repeated only when it certainly never
      // reached the server (the host name could not be resolved), so nothing is done twice.
      if (retriesLeft && (safe || result.dns)) {
        await wait(RETRY_DELAYS_MS[attempt], signal);
        continue;
      }
      throw result.error;
    }

    const { response } = result;
    const proxyPage = !isJsonResponse(response) && hasBody(response, method);
    // A non-JSON 502/503/504 comes from Render or Vercel, not from our API: the service is
    // starting, deploying or restarting. A 503 there means the request was never forwarded.
    const transient = GATEWAY_STATUSES.has(response.status) && proxyPage;
    if (transient && retriesLeft && (safe || response.status === 503)) {
      await wait(RETRY_DELAYS_MS[attempt], signal);
      continue;
    }
    return proxyPage ? toJsonError(response) : response;
  }
}

async function attemptRequest(path: string, init: RequestInit | undefined, signal: AbortSignal | undefined): Promise<Attempt> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = Capacitor.isNativePlatform()
      ? await nativeRequest(path, init, signal, timeout.signal)
      : await fetch(path, { ...init, signal: signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal });
    return { kind: 'response', response };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (timeout.signal.aborted) return { kind: 'error', error: new ApiError('timeout', error), dns: false };
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'error', error: new ApiError('network', error), dns: DNS_ERROR.test(message) };
  } finally {
    clearTimeout(timer);
  }
}

function validateNativeRequest(init?: RequestInit) {
  const origin = new URL(androidApiOrigin);
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error('VITE_ANDROID_API_ORIGIN must be an HTTPS origin without a path.');
  }
  if (init?.body != null && typeof init.body !== 'string') {
    throw new Error('Android API requests only support string request bodies.');
  }
}

async function nativeRequest(path: string, init: RequestInit | undefined, signal: AbortSignal | undefined, timeoutSignal: AbortSignal): Promise<Response> {
  const request = CapacitorHttp.request({
    url: new URL(path, androidApiOrigin).toString(),
    method: init?.method || 'GET',
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
    data: init?.body,
    connectTimeout: REQUEST_TIMEOUT_MS,
    readTimeout: REQUEST_TIMEOUT_MS
  });
  // The native request cannot be cancelled, so stop waiting for it when aborted or timed out.
  const signals = signal ? [signal, timeoutSignal] : [timeoutSignal];
  const response = await new Promise<Awaited<typeof request>>((resolve, reject) => {
    const abort = (event: Event) => reject((event.target as AbortSignal).reason);
    signals.forEach(item => item.addEventListener('abort', abort, { once: true }));
    request.then(resolve, reject).finally(() => signals.forEach(item => item.removeEventListener('abort', abort)));
  });
  const headers = new Headers(response.headers);
  headers.delete('set-cookie');
  headers.delete('set-cookie2');
  const contentType = headers.get('content-type') || '';
  const body = [204, 205, 304].includes(response.status)
    ? null
    : contentType.includes('application/json')
      ? JSON.stringify(response.data)
      : typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? '');
  return new Response(body, { status: response.status, headers });
}

function isJsonResponse(response: Response): boolean {
  return /\bjson\b/i.test(response.headers.get('content-type') || '');
}

function hasBody(response: Response, method: string): boolean {
  return method !== 'HEAD' && ![204, 205, 304].includes(response.status);
}

// Every /api response the app reads is JSON. An HTML error page from a proxy is replaced by a
// JSON error, so callers never fail with "Unexpected token '<'" and always get a readable message.
function toJsonError(response: Response): Response {
  const status = response.ok ? 502 : response.status;
  const error = status >= 500 ? API_ERROR_MESSAGES.unavailable : API_ERROR_MESSAGES.invalid;
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Turns any error into a message fit for the user: technical details never reach the screen. */
export function userErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof SyntaxError) return API_ERROR_MESSAGES.invalid;
  if (error instanceof Error && error.message && !isTechnicalMessage(error.message)) return error.message;
  return fallback;
}

function isTechnicalMessage(message: string): boolean {
  return /failed to fetch|networkerror|load failed|unexpected token|is not valid json|json\.parse|unable to resolve host|timed? ?out|econn|socket|ssl|certificate|status code/i.test(message);
}
