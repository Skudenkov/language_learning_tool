import { test, expect } from './fixtures.js';

test('user records, legacy arrays and root fallback survive partial network failures', async ({ page, mockBackend }) => {
  await page.route(/\/(En_vocab_trainer|Irregular_verbs_en|Nl_vocab_trainer|Irregular_verbs_nl|Fr_vocab_trainer|Irregular_verbs_fr)\.json/, route => {
    const url = new URL(route.request().url());
    const user = url.pathname.includes('/users/');
    const json = data => route.fulfill({ json: data });
    switch (url.pathname.split('/').pop()) {
      case 'En_vocab_trainer.json': return json({ lang: 'en', meta: {}, a: { word: 'one' }, b: { id: 'keep', word: 'two' } });
      case 'Irregular_verbs_en.json': return user ? route.abort() : json([null, 'skip', { lemma: 'go' }]);
      case 'Nl_vocab_trainer.json': return user ? route.abort() : json({ cards: [null, { word: 'huis' }] });
      case 'Irregular_verbs_nl.json': return route.fulfill({ body: 'invalid' });
      case 'Fr_vocab_trainer.json': return route.fulfill({ body: 'invalid' });
      default: return route.abort();
    }
  });
  await page.goto('/trainer.html');
  await expect(page.locator('#fb-sync-status')).toContainText('Загружено');
  expect(await page.evaluate(() => [state.vocabByLang, state.irregularByLang])).toMatchObject([
    { en: [{ word: 'one', id: 'a' }, { word: 'two', id: 'keep' }], nl: [{ word: 'huis' }], fr: [] },
    { en: [{ lemma: 'go' }], nl: [], fr: [] }
  ]);
});

test('failed PATCH keeps the flag for retry, success clears it; missing records are never overwritten', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  const status = page.locator('#fb-sync-status');
  await expect(status).toContainText('Загружено');
  const patches = [];
  let data = { w1: { word: 'apple' } };
  await page.route('**/En_vocab_trainer.json*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    patches.push(route.request().postDataJSON());
    return route.fulfill({ status: patches.length === 1 ? 503 : 200, json: {} });
  });
  const sync = () => page.evaluate(() => syncFsrsMetricsToBackend([{ lang: 'en', kind: 'vocab', item: state.vocabByLang.en[0] }]));
  await page.evaluate(() => { pendingFlags.add(state.vocabByLang.en[0]); });
  await sync();
  await expect(status).toContainText('HTTP 503');
  await sync();
  await expect(status).toContainText('сохранены');
  data = [{ id: 'w1' }];
  await sync();
  data = { cards: [{ id: 'different' }] };
  await sync();
  const fsrs = await page.evaluate(() => state.vocabByLang.en[0].fsrs);
  expect(patches).toEqual([{ "w1/fsrs": fsrs, "w1/flagged": true }, { "w1/fsrs": fsrs, "w1/flagged": true }, { "0/fsrs": fsrs }]);
});

test('connection settings invalidate auth, show errors and recover after correcting credentials', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  const status = page.locator('#fb-sync-status');
  await expect(status).toContainText('Загружено');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#btn-toggle-fsrs-panel').click();
  async function change(id, value) {
    await page.locator('#fb-' + id).fill(value);
    await page.locator('#fb-' + id).blur();
  }
  const pull = page.locator('#btn-fb-pull');
  await change('url', '');
  for (const id of ['btn-fb-pull', 'btn-fb-push']) {
    await page.locator('#' + id).click();
    await expect(status).toHaveText('Укажите Database URL.');
  }
  await change('url', 'https://mock.firebaseio.com/');
  await change('api-key', 'changed');
  await change('email', 'new@example.invalid');
  await change('password', '');
  await pull.click();
  await expect(status).toContainText('Требуется авторизация');
  await change('password', 'fake');
  await page.route('**/accounts:signInWithPassword*', route => route.fulfill({ status: 403, json: { error: { message: 'DENIED' } } }), { times: 1 });
  await pull.click();
  await expect(status).toContainText('DENIED');
  await pull.click();
  await expect(status).toContainText('Загружено');
  await page.locator('#btn-fb-push').click();
  await expect(status).toContainText('сохранены');
});

test('invalid collections and denied reads: no speculative writes or duplicate sync', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  await expect(page.locator('#fb-sync-status')).toContainText('Загружено');
  const requests = [];
  await page.route(/firebaseio\.com|firebasedatabase\.app/, route => {
    requests.push(route.request().method());
    const url = route.request().url();
    if (url.includes('En_vocab')) return route.fulfill({ status: 403, json: {} });
    if (url.includes('Nl_vocab')) return route.fulfill({ json: 'invalid' });
    if (url.includes('Fr_vocab')) return route.fulfill({ json: null });
    return route.fulfill({ json: { meta: {}, invalid: 0 } });
  });
  await page.evaluate(async () => {
    const item = { id: 'missing', fsrs: {} };
    await syncFsrsMetricsToBackend(['en', 'fr', 'nl', 'unknown'].map(lang => ({ item, lang, kind: 'vocab' })));
    await syncFsrsMetricsToBackend();
    await syncFsrsMetricsToBackend(null);
    await Promise.all([pullFromBackend(), pullFromBackend()]);
  });
  expect(requests).toEqual(Array(15).fill('GET'));
  expect(await page.evaluate(() => state.vocabByLang)).toEqual({ en: [], nl: [], fr: [] });
});

test('offline user and root endpoints lead to an empty queue, not stale data', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#choices-container button')).toHaveCount(4);
  await page.route(/firebaseio\.com|firebasedatabase\.app/, route => route.abort());
  await page.evaluate(() => pullFromBackend());
  await expect(page.locator('#empty-state-view')).toBeVisible();
  expect(await page.evaluate(() => state.backendSyncing)).toBe(false);
});
