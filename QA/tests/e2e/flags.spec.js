import { test, expect, vocab, openApp, seed } from './fixtures.js';

const task = { prompt: 'Я дома.', answers: ['Ik ben thuis.'], hint: '' };
const lesson = { build: task, write: task };

for (const [mode, collection, after] of [['en-ru', 'words', false], ['irregular', 'verbs', true]]) {
  test('Флаг и FSRS: ' + mode, async ({ page, mockBackend }) => {
    const patches = [];
    page.on('request', req => {
      if (req.method() === 'PATCH') patches.push(req.postDataJSON());
    });
    await openApp(page,'/trainer.html');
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
      await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
    }
    await flag.click();
    await expect(flag).toHaveText('🚩');
    if(!after)await page.locator('#btn-dont-know').click();
    await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
    const writes=mockBackend.requests.filter(r=>r.path.includes('/flags/') && r.method==='PUT');
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toMatchObject({value:true,version:1});
    expect(writes[0].body).not.toHaveProperty('fsrs');
    expect(patches).toHaveLength(0);
    await flag.click();
    await expect(flag).toHaveText('🏳️');
  });
}

test('Сборка и письмо: флаг сохраняется отдельно по ID', async ({ page, mockBackend }) => {
  seed(page,'Sentence_tasks_nl',[null,{...lesson,id:'T_flag'}]);
  await openApp(page,'/trainer.html');
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode="sentences"]').click();
  await page.locator('#sentence-skip').click();
  await page.locator('#sentence-flag').click();
  await page.locator('#sentence-action').click();
  await expect(page.locator('#sentence-flag')).toHaveText('🚩');
  await page.locator('#btn-fb-push').dispatchEvent('click');
  expect(mockBackend.dataset.users.learner.flags.nl.T_flag.value).toBe(true);
  expect(mockBackend.requests.filter(r=>r.method==='PATCH')).toHaveLength(0);
});

test('Без автозаписи для старых записей, фильтр и снятие флага', async ({ page, mockBackend }) => {
  const patches = [];
  page.on('request', req => {
    if (req.method() === 'PATCH') patches.push(req.postDataJSON());
  });
  seed(page,'En_vocab_trainer',{words:vocab.words.map((item,i)=>i?item:{...item,flagged:true})});
  await openApp(page,'/Dictionary%20app.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  expect(patches).toHaveLength(0);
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
  seed(page,'Nl_vocab_trainer',{words});
  await openApp(page,'/trainer.html');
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
  await expect(flag).toHaveText('🚩');
  await next.click();
  await expect(prompt).toHaveText('книга');
  await expect(flag).toHaveText('🏳️');
  await expect(flag).toBeEnabled();
  expect(mockBackend.dataset.users.learner.flags.nl['nl-0'].value).toBe(true);
  await next.click();
  await expect(prompt).toHaveText('вода');
  await next.click();
  await expect(prompt).toHaveText('дом');
  await expect(flag).toHaveText('🚩');
});
