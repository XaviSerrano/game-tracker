import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';

test('API client preserves web requests and uses native HTTP only for Android API calls', async () => {
  const originalFetch = globalThis.fetch;
  const originalCapacitor = globalThis.Capacitor;
  const originalBridge = globalThis.androidBridge;
  let nativeRequest;
  let nativeResponse;
  globalThis.androidBridge = {};
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'CapacitorHttp', methods: [{ name: 'request', rtype: 'promise' }] }],
    nativePromise: (_plugin, _method, options) => {
      nativeRequest = options;
      return nativeResponse();
    }
  };
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { apiFetch } = await server.ssrLoadModule('/src/api.ts');
    const capacitor = globalThis.Capacitor;
    capacitor.isNativePlatform = () => false;
    globalThis.fetch = async (path, init) => {
      assert.equal(path, '/api/auth/me');
      assert.equal(init.credentials, 'include');
      return Response.json({ source: 'web' });
    };
    assert.deepEqual(await (await apiFetch('/api/auth/me', { credentials: 'include' })).json(), { source: 'web' });

    capacitor.isNativePlatform = () => true;
    nativeResponse = async () => ({
      status: 201,
      url: '',
      data: { user: 'test' },
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'session=secret' }
    });
    const response = await apiFetch('/api/auth/login?test=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email":"test"}'
    });
    assert.equal(nativeRequest.url, 'https://gametracker-wk5b.onrender.com/api/auth/login?test=1');
    assert.equal(nativeRequest.method, 'POST');
    assert.equal(nativeRequest.data, '{"email":"test"}');
    assert.deepEqual(await response.json(), { user: 'test' });
    assert.equal(response.headers.get('set-cookie'), null);
    await assert.rejects(apiFetch('/other'), /API requests must use/);
    await assert.rejects(apiFetch('/api/upload', { body: new FormData() }), /only support string/);

    let finish;
    nativeResponse = () => new Promise(resolve => { finish = resolve; });
    const controller = new AbortController();
    const pending = apiFetch('/api/games', { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    finish({ status: 204, url: '', data: '', headers: {} });
  } finally {
    await server.close();
    globalThis.fetch = originalFetch;
    globalThis.Capacitor = originalCapacitor;
    globalThis.androidBridge = originalBridge;
  }
});

test('API client retries transient failures and never hands HTML or raw network errors to the UI', async () => {
  const originalFetch = globalThis.fetch;
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { apiFetch, ApiError, API_ERROR_MESSAGES, userErrorMessage } = await server.ssrLoadModule('/src/api.ts');
    // @capacitor/core is cached between tests: the previous test left it in native mode.
    const { Capacitor } = await server.ssrLoadModule('@capacitor/core');
    Capacitor.isNativePlatform = () => false;
    const htmlPage = status => new Response('<!DOCTYPE html><html>Service Unavailable</html>', { status, headers: { 'Content-Type': 'text/html' } });

    // A read that meets Render's HTML 503 page is retried and then succeeds.
    let calls = 0;
    globalThis.fetch = async () => (++calls === 1 ? htmlPage(503) : Response.json({ items: [1] }));
    const recovered = await apiFetch('/api/games/search?q=rabb');
    assert.equal(calls, 2);
    assert.deepEqual(await recovered.json(), { items: [1] });

    // An HTML page that is still there after the retries becomes a JSON error, never a parse error.
    globalThis.fetch = async () => htmlPage(200);
    const html = await apiFetch('/api/lists?userId=u1', { method: 'DELETE' });
    assert.equal(html.status, 502);
    assert.deepEqual(await html.json(), { error: API_ERROR_MESSAGES.unavailable });

    // A write that may have reached the server is never sent twice.
    calls = 0;
    globalThis.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
    await assert.rejects(apiFetch('/api/lists', { method: 'POST', body: '{}' }), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.kind, 'network');
      assert.equal(error.message, API_ERROR_MESSAGES.network);
      return true;
    });
    assert.equal(calls, 1);

    // JSON errors from our own API pass through untouched.
    globalThis.fetch = async () => Response.json({ error: 'El nombre de la lista es obligatorio.' }, { status: 400 });
    const invalid = await apiFetch('/api/lists', { method: 'POST', body: '{}' });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'El nombre de la lista es obligatorio.' });

    // Technical messages are replaced by the screen's own fallback text.
    assert.equal(userErrorMessage(new SyntaxError(`Unexpected token '<', "<!DOCTYPE "... is not valid JSON`), 'x'), API_ERROR_MESSAGES.invalid);
    assert.equal(userErrorMessage(new Error('Unable to resolve host "gametracker-wk5b.onrender.com"'), 'Fallback'), 'Fallback');
    assert.equal(userErrorMessage(new Error('La lista no existe.'), 'Fallback'), 'La lista no existe.');
  } finally {
    await server.close();
    globalThis.fetch = originalFetch;
  }
});
