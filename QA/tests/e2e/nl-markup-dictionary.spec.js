import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';

const json = data => ({ name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const cached = (page, tab) => page.evaluate(key => JSON.parse(localStorage.getItem('dict_table_utility_v2')).data[key], tab);

async function openDictionary(page, tab) {
  await page.goto('/Dictionary%20app.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator(`[data-tab="${tab}"]`).click();
}

async function exportFile(page, format) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`#btn-export-${format}`).click()
  ]);
  return { name: file.suggestedFilename(), buffer: await readFile(await file.path()), mimeType: format === 'csv' ? 'text/csv' : 'application/json' };
}

test('NL: словарная разметка сохраняется в JSON, CSV, кэше и Firebase, но не участвует в поиске и дублях', async ({ page, mockBackend }) => {
  let payload = { words: [] };
  await page.route('**/Nl_vocab_trainer.json*', route => {
    if (route.request().method() === 'PUT') payload = route.request().postDataJSON();
    return route.fulfill({ json: payload });
  });
  await openDictionary(page, 'nl-ru');
  const item = { word: '{Subject:leraar}', example: '{Subject:Onze} [target:{Subject:leraar}] {IrregularVerb:is} "goed", toch?', ru: 'учитель', lesson: '1 Mond (2.1)' };
  await page.locator('#btn-add-row').click();
  await expect(page.locator('#f-lesson')).toHaveValue('');
  for (const field of ['word', 'example', 'ru']) await page.locator('#f-' + field).fill(item[field]);
  await page.locator('#f-lesson').selectOption(item.lesson);
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#table-body')).toContainText('Onze leraar is "goed", toch?');
  await expect(page.getByRole('columnheader', { name: 'Урок', exact: true })).toBeVisible();
  await page.locator('#search-input').fill('mond (2.1)');
  await expect(page.getByRole('cell', { name: item.lesson })).toBeVisible();
  await page.locator('#search-input').fill('subject');
  await expect(page.locator('#visible-count')).toHaveText('0');
  await page.locator('#search-input').fill('leraar is');
  await expect(page.locator('#visible-count')).toHaveText('1');
  await page.setInputFiles('#file-append-json', json({ ...item, word: 'leraar' }));
  await expect(page.locator('#import-status')).toContainText('Пропущено дублей: 1');
  const files = [await exportFile(page, 'csv'), await exportFile(page, 'json')];
  for (const file of files) {
    await page.setInputFiles('#file-import', json([{ word: 'ander', ru: 'другой' }]));
    await expect(page.locator('#visible-count')).toHaveText('0');
    await page.setInputFiles('#file-import', file);
    await expect(page.locator('#visible-count')).toHaveText('1');
    expect(await cached(page, 'nl-ru')).toMatchObject([item]);
  }
  await page.locator('#btn-push-tab').click();
  await expect(page.locator('#conn-status')).toContainText('сохранён');
  expect(payload.words).toMatchObject([item]);
  await page.reload();
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  expect(await cached(page, 'nl-ru')).toMatchObject([item]);
  await page.setInputFiles('#file-import', json([item, { ...item, example: '[target:ander]' }]));
  await expect(page.locator('#import-status')).toHaveText(/Ошибка.*Запись 2.*example.*позици/i);
  expect(await cached(page, 'nl-ru')).toMatchObject([item]);
});

test('NL: формы проверяются при импорте и редактировании, text и nl сохраняют исходные ключи', async ({ page, mockBackend }) => {
  await openDictionary(page, 'irr-nl');
  const shared = '[pronoun:{Subject:Jij}|{Subject:U}] [verb:{IrregularVerb:komt}] vandaag.';
  const invalid = '[pronoun:Jij|U] [verb:komt|komt|komen] vandaag.';
  const verb = { lemma: '{IrregularVerb:komen}', ru: 'приходить', forms: { presJij: 'komt', presU: 'komt' }, examples: [
    { tense: 'ott', slot: 'jij_u', text: shared },
    { tense: 'perfectum', nl: '((Ik)) {{ben}} [[gekomen]].' }
  ] };
  await page.setInputFiles('#file-import', json([verb]));
  await expect(page.locator('#import-status')).toContainText('Импортировано записей: 1');
  await page.locator('#search-input').fill('u komt');
  await expect(page.locator('#visible-count')).toHaveText('1');
  await page.locator('#table-body [data-action=edit]').click();
  const field = page.locator('[data-slot-nl="ott-jij"]');
  await expect(field).toHaveValue(shared);
  await field.fill(invalid);
  const error = /Запись 1.*examples\[0\]\.text(?=.*позици)(?=.*pronoun)(?=.*verb)(?=.*2)(?=.*3)/i;
  const dialogMessage = new Promise(resolve => page.once('dialog', async dialog => {
    resolve(dialog.message());
    await dialog.accept();
  }));
  await page.locator('#edit-form button[type=submit]').click();
  expect(await dialogMessage).toMatch(error);
  await expect(field).toHaveValue(invalid);
  await field.fill(shared.replace('vandaag', 'morgen'));
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const [edited] = await cached(page, 'irr-nl');
  expect(edited.examples).toEqual([{ ...verb.examples[0], text: shared.replace('vandaag', 'morgen') }, verb.examples[1]]);
  await page.setInputFiles('#file-import', json([{ ...verb, examples: [{ text: invalid }] }]));
  await expect(page.locator('#import-status')).toHaveText(error);
  expect(await cached(page, 'irr-nl')).toEqual([edited]);
  const csv = await exportFile(page, 'csv');
  await page.setInputFiles('#file-import', csv);
  await expect(page.locator('#import-status')).toContainText('Импортировано записей: 1');
  expect(await cached(page, 'irr-nl')).toMatchObject([{ lemma: verb.lemma, forms: verb.forms, examples: edited.examples }]);
});

test('NL: у zullen после редактирования остаются шесть форм без вспомогательного глагола', async ({ page, mockBackend }) => {
  const examples = ['Ik [[zal]] gaan.', 'Jij [[zult]] gaan.', 'Hij [[zal]] gaan.', 'Wij [[zullen]] gaan.',
    'Ik [[zou]] gaan.', 'Wij [[zouden]] gaan.'].map((nl, i) => ({
    nl, tense: i < 4 ? 'ott' : 'ovt', person: ['ik', 'jij/u', 'hij/zij/het', 'wij/jullie/zij', 'sg', 'pl'][i]
  }));
  await openDictionary(page, 'irr-nl');
  await page.setInputFiles('#file-import', json([{ lemma: 'zullen', ru: 'буду', hasPerfectum: false, examples }]));
  await expect(page.locator('#table-body')).toContainText('6/6 размечено');
  await page.locator('#table-body [data-action=edit]').click();
  await expect(page.locator('[data-slot-nl]')).toHaveCount(6);
  await expect(page.locator('#f-participle, #f-aux-hebben')).toHaveCount(0);
  await page.locator('#f-ru').fill('вспомогательный глагол будущего времени');
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const [verb] = await cached(page, 'irr-nl');
  expect(verb).toMatchObject({ hasPerfectum: false, examples });
  expect(verb.auxiliary).toBeUndefined();
  expect(Object.keys(verb.fsrs.forms)).toHaveLength(6);
});

test('NL: разметка build не меняет дубли и допускается только в первом ответе', async ({ page, mockBackend }) => {
  await openDictionary(page, 'sentences-nl');
  const task = { prompt: 'Я работаю.', answers: ['Ik werk.', 'Werk ik.'], hint: '' };
  const build = { ...task, prompt: '{Subject:Ik} werk. Начни с Ik.', answers: ['{Subject:Ik} {RegularVerb:werk}.', task.answers[1]] };
  await page.setInputFiles('#file-import', json([{ build, write: task }]));
  await expect(page.locator('#table-body')).toContainText('Ik werk.');
  const plain = { ...task, prompt: 'Ik werk.', instruction: 'Начни с Ik.' };
  await page.setInputFiles('#file-append-json', json([{ build: plain, write: task }]));
  await expect(page.locator('#import-status')).toContainText('Пропущено дублей: 1');
  await page.setInputFiles('#file-import', json([{ build: { ...task, answers: ['Ik werk.', '{RegularVerb:Werk} ik.'] }, write: task }]));
  await expect(page.locator('#import-status')).toHaveText(/Ошибка.*build\.answers\[1\].*позици/i);
  expect((await cached(page, 'sentences-nl'))[0].build).toEqual(build);
});

test('NL: таблица глаголов сортирует и отображает чистые инфинитивы', async ({ page, mockBackend }) => {
  const verbs = [{ lemma: '{IrregularVerb:zijn}' }, { lemma: 'komen' }, { lemma: '{RegularVerb:ademen}' }];
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: { verbs } }));
  await page.goto('/Irreguliere%20verba.html');
  await expect(page.locator('#rows strong')).toHaveText(['ademen', 'komen', 'zijn']);
});

test('NL: точные метрики не блокируют редактор, CSV сохраняет расписание и различия форм', async ({page, mockBackend}) => {
  await openDictionary(page, 'irr-nl');
  const pair = {
    recognition: { stability: 3.481762, difficulty: 7.1861, due: 1797783194524, reps: 2, lastReview: 1797351194524 },
    spelling: { stability: 1.573, difficulty: 4.12, due: 1797783100000, reps: 1, lastReview: 1797351190000 }
  };
  const keys = ['ott:ik', 'ott:jij_u', 'ott:hij_zij_het', 'ott:wij_jullie_zij', 'ovt:sg', 'ovt:pl', 'perfectum:perfectum'];
  const verb = {
    id: 'verb', lemma: 'zijn', ru: 'быть', auxiliary: ['zijn'],
    forms: { v1: 'zijn', presJij: 'bent', presHij: 'is', presU: 'bent', presWij: 'zijn' },
    examples: [{ tense: 'ott', nl: 'Ik [verb:ben] thuis.' }],
    distractors: ['was'], conjugation: { presens: { ik: 'ben' } },
    fsrs: { ...pair, forms: Object.fromEntries(keys.map(k => [k, pair])) }
  };
  await page.setInputFiles('#file-import', json([verb]));
  await expect(page.locator('#import-status')).toContainText('Импортировано записей: 1');
  await page.locator('#table-body [data-action=edit]').click();
  await page.locator('#f-lemma').fill('{IrregularVerb:zijn}');
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const expected = [{ ...verb, flagged: false, lesson: '', lemma: '{IrregularVerb:zijn}' }];
  expect(await cached(page, 'irr-nl')).toEqual(expected);
  const csv = await exportFile(page, 'csv');
  // Replace the tab first: the existing metrics must not mask a lossy CSV.
  await page.setInputFiles('#file-import', json([{ lemma: 'werken', ru: 'работать' }]));
  await expect(page.locator('#table-body')).toContainText('работать');
  await page.setInputFiles('#file-import', csv);
  await expect(page.locator('#table-body')).toContainText('быть');
  expect(await cached(page, 'irr-nl')).toEqual(expected);

  await page.locator('[data-tab="nl-ru"]').click();
  await page.setInputFiles('#file-import', json([{ word: '{Subject:leraar}', ru: 'учитель', fsrs: pair }]));
  await expect(page.locator('#table-body')).toContainText('учитель');
  const vocab = await exportFile(page, 'csv');
  await page.setInputFiles('#file-import', json([{ word: 'huis', ru: 'дом' }]));
  await expect(page.locator('#table-body')).toContainText('дом');
  await page.setInputFiles('#file-import', vocab);
  await expect(page.locator('#table-body')).toContainText('учитель');
  expect((await cached(page, 'nl-ru'))[0].fsrs).toEqual(pair);
});

test('NL: только роли эталона меняются, встроенная инструкция и другие этапы сохраняются', async ({page, mockBackend}) => {
  await openDictionary(page, 'sentences-nl');
  const task = { prompt: 'Я работал дома. Начни с Ik.', answers: ['Ik werkte thuis.', 'Thuis werkte ik.'], hint: '' };
  const lesson = { build: task, write: task, rule: { ...task, prompt: 'Вспомни правило.' } };
  await page.setInputFiles('#file-import', json([lesson]));
  await expect(page.locator('#table-body')).toContainText('Ik werkte thuis.');
  await page.locator('#table-body [data-action=edit]').click();
  const answer = '{Subject:Ik} {RegularVerb:werkte} thuis.';
  await page.locator('#f-build-answers').fill([answer, task.answers[1]].join('\n'));
  await page.locator('#edit-form button[type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const expected = [{ ...lesson, flagged: false, build: { ...task, answers: [answer, task.answers[1]] } }];
  expect(await cached(page, 'sentences-nl')).toEqual(expected);
});
