import { test, expect, vocab } from './fixtures.js';

const task = { prompt: 'Я дома.', answers: ['Ik ben thuis.'], hint: '' };
const lesson = { build: task, write: task };

for (const [mode, collection, after] of [['en-ru', 'words', false], ['irregular', 'verbs', true]]) {
  test('Флаг и FSRS: ' + mode, async ({ page, mockBackend }) => {
    const patches = [];
    page.on('request', req => {
      if (req.method() === 'PATCH') patches.push(req.postDataJSON());
    });
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display:none !important }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
    if (mode !== 'en-ru') {
      await page.locator('#btn-open-drawer').click();
      await page.locator(`[data-mode="${mode}"]`).click();
      await page.locator('#btn-close-drawer').click();
    }
    const flag = page.locator('#btn-flag');
    await expect(flag).toHaveText('🏳️');
    if (after) {
      await page.locator('#btn-dont-know').click();
      await expect.poll(() => patches.length).toBe(1);
    }
    await flag.click();
    await expect(flag).toHaveText('🚩');
    await expect(flag).toBeDisabled();
    if (!after) {
      expect(patches).toHaveLength(0);
      await page.locator('#btn-dont-know').click();
    }
    await expect.poll(() => patches.length).toBe(after ? 2 : 1);
    const patch = patches.at(-1);
    const key = Object.keys(patch).find(k => k.endsWith('/fsrs'));
    expect(key.startsWith(collection + '/')).toBe(true);
    expect(patch[key.replace('/fsrs', '/flagged')]).toBe(true);
    expect(patch[key]).toEqual(patches[0][key]);
  });
}

test('Сборка и письмо: отправка только вручную, исходный индекс', async ({ page, mockBackend }) => {
  const patches = [];
  await page.route('**/Sentence_tasks_nl.json*', route => {
    if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON());
    return route.fulfill({ json: [null, lesson] });
  });
  await page.goto('/trainer.html');
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode="sentences"]').click();
  await page.locator('#sentence-skip').click();
  await page.locator('#sentence-flag').click();
  await page.locator('#sentence-action').click();
  await expect(page.locator('#sentence-flag')).toHaveText('🚩');
  expect(patches).toEqual([]);
  await page.locator('#btn-fb-push').dispatchEvent('click');
  await expect.poll(() => patches).toEqual([{ '1/flagged': true }]);
});

test('Один PATCH для старых записей, фильтр и снятие флага', async ({ page, mockBackend }) => {
  const patches = [];
  page.on('request', req => {
    if (req.method() === 'PATCH') patches.push(req.postDataJSON());
  });
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({
    json: { words: vocab.words.map((item, i) => i ? item : { ...item, flagged: true }) }
  }));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/Dictionary%20app.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({
    'En_vocab_trainer/words/1/flagged': false, 'Irregular_verbs_nl/verbs/0/flagged': false,
    'Sentence_tasks_nl/0/flagged': false
  });
  expect(patches[0]['En_vocab_trainer/words/0/flagged']).toBeUndefined();
  await page.locator('[data-tab="en-ru"]').click();
  await page.locator('#filter-flag').click();
  await expect(page.locator('#visible-count')).toHaveText('1');
  await page.locator('#search-input').fill('book');
  await expect(page.locator('#visible-count')).toHaveText('0');
  await page.locator('#search-input').fill('');
  await page.locator('#table-body [data-action=edit]').click();
  await page.locator('#f-flagged').uncheck();
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#visible-count')).toHaveText('0');
});

test('NL: Дальше без ответа меняет слово и не переносит флаг', async ({ page, mockBackend }) => {
  const words = ['huis', 'boek', 'water'].map((word, i) => ({
    id: 'nl-' + i, word, ru: ['дом', 'книга', 'вода'][i],
    fsrs: { spelling: { status: 'review', due: i + 1, reps: 3, stability: 3, difficulty: 5 } }
  }));
  await page.route('**/Nl_vocab_trainer.json*', route => route.fulfill({ json: { words } }));
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-lang=nl]').click();
  await page.locator('[data-mode=spelling]').click();
  await page.locator('#btn-close-drawer').click();
  const flag = page.locator('#btn-flag');
  const prompt = page.locator('#prompt-main');
  const next = page.locator('#btn-next');
  await expect(prompt).toHaveText('дом');
  await flag.click();
  const request = page.waitForRequest(req => req.method() === 'PATCH');
  await next.click();
  await expect(prompt).toHaveText('книга');
  await expect(flag).toHaveText('🏳️');
  await expect(flag).toBeEnabled();
  expect((await request).postDataJSON()).toMatchObject({
    'words/0/flagged': true, 'words/0/fsrs': { spelling: words[0].fsrs.spelling }
  });
  await next.click();
  await expect(prompt).toHaveText('вода');
  await next.click();
  await expect(prompt).toHaveText('дом');
  await expect(flag).toHaveText('🚩');
});
