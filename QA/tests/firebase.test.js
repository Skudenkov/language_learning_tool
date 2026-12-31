import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { expect, test, vi } from 'vitest';

function client() {
  const fetch = vi.fn();
  const window = {};
  vm.runInContext(readFileSync(new URL('../../js/shared/firebase-client.js', import.meta.url), 'utf8'),
    vm.createContext({ window, fetch, URLSearchParams }));
  return { ...window.FirebaseClient, fetch };
}
const credentials = { email: ' user@example.invalid ', apiKey: 'a+b', password: ' pass ' };

test('RTDB: conditional writes keep If-Match without print=silent', async () => {
  const { fetch, connect } = client();
  fetch.mockResolvedValueOnce(Response.json({ localId: 'owner', idToken: 'token' }))
    .mockResolvedValueOnce(Response.json({ version: 2 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const api = await connect(credentials.email, credentials.password, new AbortController().signal);
  const put = { method: 'PUT', body: { version: 2 } };
  await expect(api.request('item', { ...put, etag: '"v1"' })).resolves.toEqual(put.body);
  const [url, options] = fetch.mock.calls[1];
  expect(options.headers['If-Match']).toBe('"v1"');
  expect(new URL(url).searchParams.has('print')).toBe(false);
  await expect(api.request('item', put)).resolves.toBeNull();
  expect(new URL(fetch.mock.calls[2][0]).searchParams.get('print')).toBe('silent');
});

test('reuse a valid token, refresh inside the 30s margin and on force', async () => {
  const { fetch, signInWithPassword } = client();
  const cachedAuth = { uid: 'old', idToken: 'cached', expiresAt: Date.now() + 90000 };
  expect(await signInWithPassword({ ...credentials, cachedAuth })).toBe(cachedAuth);
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockImplementation(() => Response.json({ localId: 'new', idToken: 'token' }));
  for (const force of [true, false]) {
    if (!force) cachedAuth.expiresAt = Date.now() + 15000;
    const start = Date.now();
    const result = await signInWithPassword({ ...credentials, cachedAuth, force });
    expect(result).toMatchObject({ uid: 'new', idToken: 'token' });
    expect(result.expiresAt).toBeGreaterThanOrEqual(start + 3600000);
  }
  expect(fetch).toHaveBeenCalledTimes(2);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toMatch(/key=a%2Bb$/);
  expect(JSON.parse(options.body)).toEqual({ email: 'user@example.invalid', password: ' pass ', returnSecureToken: true });
});

test('reject incomplete credentials, invalid tokens and malformed responses', async () => {
  const { fetch, signInWithPassword, requestJson } = client();
  for (const field of Object.keys(credentials)) {
    await expect(signInWithPassword({ ...credentials, [field]: '' })).rejects.toThrow('Заполните');
  }
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(Response.json({ error: { message: 'DENIED' } }, { status: 403 }))
    .mockResolvedValueOnce(new Response('invalid', { status: 502 }))
    .mockResolvedValueOnce(Response.json({ idToken: 'missing user' }))
    .mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockResolvedValueOnce(new Response('not JSON'))
    .mockRejectedValueOnce(new Error('offline'));
  for (const error of ['DENIED', '502', '200']) await expect(signInWithPassword(credentials)).rejects.toThrow(error);
  await expect(requestJson('test')).rejects.toThrow('Firebase HTTP 401');
  await expect(requestJson('test')).resolves.toBeNull();
  await expect(requestJson('test')).rejects.toThrow('offline');
});

test('node URLs escape the user and token, never append empty auth', () => {
  const { nodeUrl } = client();
  const node = { baseUrl: ' https://example.invalid/// ', uid: 'a/b', nodeName: 'cards' };
  const path = 'https://example.invalid/users/a%2Fb/cards.json';
  expect(nodeUrl(node)).toBe(path);
  expect(nodeUrl({ ...node, idToken: 'a+b&' })).toBe(path + '?auth=a%2Bb%26');
  expect(() => nodeUrl({ ...node, uid: '' })).toThrow('UID');
  expect(() => nodeUrl({})).toThrow('URL');
});
