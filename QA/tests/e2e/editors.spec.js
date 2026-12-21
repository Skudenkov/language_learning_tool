import { readFile } from 'node:fs/promises';
import { test, expect, nlVerbs } from './fixtures.js';

test('manual examples: preserve tense, clean speech, export the edited records as JSON', async ({ page, mockBackend }) => {
  await page.addInitScript(() => {
    speechSynthesis.speak = utterance => { window.spoken = [utterance.text, utterance.lang]; };
  });
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab="irr-en"]').click();
  await page.locator('[data-action="edit"]').first().click();
  await page.locator('#f-examples').fill(' I [[go]] home. | Я иду домой. \n\n They {{went}} away. | Они ушли.');
  await page.locator('#edit-form button[type=submit]').click();
  const audio = page.locator('[data-action="speak-ex"]');
  await expect(audio).toHaveCount(2);
  await audio.last().click();
  expect(await page.evaluate(() => window.spoken)).toEqual(['They went away.', expect.stringMatching(/^en-/)]);
  const pending = page.waitForEvent('download');
  await page.locator('#btn-export-json').click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('Irregular_verbs_en.json');
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(data.node).toBe('Irregular_verbs_en');
  expect(data.verbs[0].examples).toMatchObject([
    { tense: 'present', nl: 'I [[go]] home.', ru: 'Я иду домой.' },
    { nl: 'They {{went}} away.', ru: 'Они ушли.' }
  ]);
  await page.locator('[data-tab="irr-nl"]').click();
  await audio.first().click();
  expect(await page.evaluate(() => window.spoken)).toEqual(['Ik kom vandaag.', 'nl-NL']);
});

test('verb table: column order and visibility persist, filters and forms use selected person', async ({ page, mockBackend }) => {
  const verb = nlVerbs.verbs[0];
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: {
    a: { ...verb, category: 'Люди и качества', fsrs: { forms: { 'ott:ik': { spelling: { lapses: 1, status: 'new' } } } } },
    b: { lemma: 'gaan', forms: { presIk: 'ga' } }
  } }));
  await page.goto('/Irreguliere%20verba.html');
  const rows = page.locator('#rows tr');
  await expect(rows).toHaveCount(2);
  await page.locator('#settings-toggle').click();
  for (const filter of ['hard', 'due', 'category:Люди и качества']) {
    await page.locator('[data-filter="' + filter + '"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('komen');
  }
  for (const [person, form] of Object.entries({ jij: 'komt', u: 'komt', hij: '—', wij: 'komen', ik: 'kom' })) {
    await page.locator('[data-person="' + person + '"]').click();
    await expect(rows.locator('td').nth(2)).toHaveText(form);
    await expect(rows.locator('td').last()).toHaveText(person === 'wij' ? 'kwamen' : 'kwam');
  }
  await page.locator('[data-number="pluralis"]').click();
  await expect(rows.locator('td').nth(2)).toHaveText('komen');
  await expect(rows.locator('td').last()).toHaveText('kwamen');
  await page.locator('[data-column-visible=ru]').uncheck();
  await page.locator('[data-column-index="2"]').dragTo(page.locator('[data-column-index="0"]'));
  const headers = page.locator('#table-head th');
  const expected = ['Het present', 'Infinitief', 'Het perfectum', 'Het inperfectum'];
  await expect(headers).toHaveText(expected);
  await page.locator('#database-email').fill('changed@example.invalid');
  await page.locator('#settings-save').click();
  await page.reload();
  await expect(headers).toHaveText(expected);
  await expect(page.locator('#database-email')).toHaveValue('changed@example.invalid');
  await page.locator('#settings-toggle').click();
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ status: 403, json: {} }), { times: 1 });
  await page.locator('#reload').click();
  await expect(page.locator('#rows')).toContainText('Не удалось загрузить');
  await page.locator('#reload').click();
  await expect(rows).toHaveCount(2);
});

test('dictionary: sort by word and by the harder / less stable review track', async ({ page, mockBackend }) => {
  const words = ['zulu', 'alpha'].map((word, i) => ({
    id: word, word, ru: word, fsrs: {
      recognition: { difficulty: 4, stability: 8 }, spelling: { difficulty: i ? 6 : 9, stability: i ? 1 : 7 }
    }
  }));
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { a: words[0], b: words[1] } }));
  await page.route('**/Irregular_verbs_en.json*', route => route.fulfill({ json: { verbs: words.map(w => ({
    id: w.id, lemma: w.word, ru: w.ru, forms: { v1: w.word }, fsrs: { forms: { v1: w.fsrs, v2: w.fsrs, v3: w.fsrs } }
  })) } }));
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  for (const tab of ['en-ru', 'irr-en']) {
    await page.locator('[data-tab="' + tab + '"]').click();
    for (const [sort, expected] of [['alpha-asc', 'alpha'], ['alpha-desc', 'zulu'], ['stability-asc', 'alpha'], ['difficulty-desc', 'zulu']]) {
      await page.locator('#sort-select').selectOption(sort);
      await expect(page.locator('#table-body tr').first()).toContainText(expected);
    }
  }
});

test('dictionary connection settings persist, failed pull does not discard loaded words', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  const status = page.locator('#conn-status');
  await expect(status).toContainText('Загружено');
  await page.locator('#btn-toggle-conn').click();
  const settings = { 'db-url': 'https://test.firebaseio.com', 'api-key': 'test', email: 'new@example.invalid', password: 'fake' };
  for (const [key, value] of Object.entries(settings)) {
    const field = page.locator('#cfg-' + key);
    await field.fill(value);
    await field.blur();
  }
  await page.reload();
  await expect(status).toContainText('Загружено');
  for (const [key, value] of Object.entries(settings)) await expect(page.locator('#cfg-' + key)).toHaveValue(value);
  await page.locator('[data-tab=en-ru]').click();
  await page.route('**/En_vocab_trainer.json*', route => route.abort());
  await page.locator('#btn-pull-all').click();
  await expect(status).toContainText('Ошибка');
  await expect(page.locator('#table-body')).toContainText('apple');
});

test('CSV round trip keeps EN verb forms, translated examples and review data', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=irr-en]').click();
  const pending = page.waitForEvent('download');
  await page.locator('#btn-export-csv').click();
  const csv = await pending;
  await page.locator('[data-action=delete]').first().click();
  await expect(page.locator('#table-body')).not.toContainText('went');
  await page.setInputFiles('#file-import', { name: csv.suggestedFilename(), mimeType: 'text/csv', buffer: await readFile(await csv.path()) });
  await expect(page.locator('#import-status')).toContainText('Импортировано записей');
  await expect(page.locator('#table-body')).toContainText('went');
  await expect(page.locator('#table-body')).toContainText('Я иду домой.');
  await page.locator('[data-action=edit]').first().click();
  await expect(page.locator('#f-v3')).toHaveValue('gone');
  await page.locator('#btn-close-modal').click();
  await expect(page.locator('#edit-modal')).toHaveClass(/hidden/);
});

test('per-form FSRS: edit independent tracks, retry failed save and verify the PUT body', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  const status = page.locator('#conn-status');
  await expect(status).toContainText('Загружено');
  await page.locator('[data-tab=irr-en]').click();
  await page.locator('[data-action=edit]').first().click();
  const field = (form, track, key) => page.locator('[data-fsrs-form=' + form + '][data-contour=' + track + '][data-field=' + key + ']');
  await field('v1', 'recognition', 'reps').fill('4');
  await field('v1', 'recognition', 'stability').fill('7.5');
  await field('v2', 'spelling', 'reps').fill('3');
  await field('v2', 'spelling', 'difficulty').fill('8');
  await page.locator('#edit-form button[type=submit]').click();
  const saves = [];
  await page.route('**/Irregular_verbs_en.json*', route => {
    if (route.request().method() !== 'PUT') return route.fulfill({ json: [] });
    saves.push(route.request().postDataJSON());
    return route.fulfill({ status: saves.length === 1 ? 503 : 200, json: {} });
  });
  const push = page.locator('#btn-push-tab');
  await push.click();
  await expect(status).toContainText('HTTP 503');
  await push.click();
  await expect(status).toContainText('сохранён');
  expect(saves).toHaveLength(2);
  const forms = saves[1].verbs[0].fsrs.forms;
  expect(forms.v1.recognition).toMatchObject({ reps: 4, stability: 7.5, status: 'review' });
  expect(forms.v1.spelling.reps).toBe(0);
  expect(forms.v2.spelling).toMatchObject({ reps: 3, difficulty: 8, status: 'review' });
  expect(forms.v2.recognition.reps).toBe(0);
});

test('sentence draft survives reload; stale ETag stops overwrite; CSV round trip keeps extra fields', async ({ page, mockBackend }) => {
  const task = { prompt: 'Я дома.', hint: '', answers: ['Ik ben thuis.'] };
  const item = { topic: 'Home', source: '1 Mond (2.1)', build: task, write: task, extraTag: 'A,B', flagged: false };
  let match;
  await page.route('**/Sentence_tasks_nl.json*', route => {
    if (route.request().method() === 'PUT') {
      match = route.request().headers()['if-match'];
      return route.fulfill({ status: 412, json: {} });
    }
    return route.fulfill({ json: [item], headers: { ETag: '"v1"', 'Access-Control-Expose-Headers': 'ETag' } });
  });
  await page.goto('/Dictionary%20app.html');
  const status = page.locator('#conn-status');
  await expect(status).toContainText('Загружено');
  await page.locator('[data-tab=sentences-nl]').click();
  const download = page.waitForEvent('download');
  await page.locator('#btn-export-csv').click();
  const file = await download;
  const csv = (await readFile(await file.path(), 'utf8')).replace('Home', 'Local');
  await page.setInputFiles('#file-import', { name: 'lessons.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.locator('#import-status')).toContainText('Импортировано');
  await page.reload();
  await expect(status).toContainText('Загружено');
  await expect(page.locator('#table-body')).toContainText('Local');
  await page.locator('#btn-push-tab').click();
  await expect(status).toContainText('изменились на сервере');
  expect(match).toBe('"v1"');
  const json = page.waitForEvent('download');
  await page.locator('#btn-export-json').click();
  expect(JSON.parse(await readFile(await (await json).path(), 'utf8'))).toMatchObject([{ ...item, topic: 'Local' }]);
});

test('dictionary filters combine search, auxiliary and example presence without mutating records', async ({ page, mockBackend }) => {
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: [
    nlVerbs.verbs[0], { id: 'b', lemma: 'werken', auxiliary: 'hebben', ru: 'работать' }
  ] }));
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=irr-nl]').click();
  const filter = page.locator('#filter-select');
  const results = page.locator('#table-body [data-action=edit]');
  for (const [key, count] of [['no-examples', 1], ['needs-markup', 2], ['aux-hebben', 1], ['aux-zijn', 1]]) {
    await filter.selectOption(key);
    await expect(results).toHaveCount(count);
  }
  await page.locator('#search-input').fill('работать');
  await expect(results).toHaveCount(0);
  await filter.selectOption('all');
  await expect(results).toHaveCount(1);
  await expect(page.locator('#table-body')).toContainText('werken');
  await page.locator('#search-input').fill('vandaag');
  await expect(page.locator('#table-body')).toContainText('komen');
  await page.locator('#search-input').fill('');
  await expect(results).toHaveCount(2);
});

test('verb merge chooses freshest review per track and retains non-standard form keys', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  const merged = await page.evaluate(() => {
    const review = (reps, lastReview) => ({ reps, lastReview, stability: 3, difficulty: 4 });
    const old = { fsrs: { forms: {
      v1: { recognition: review(8, 200), spelling: review(4, 100) },
      v2: { recognition: review(2, 100), spelling: review(1, 200) },
      custom: { recognition: review(7, 100), spelling: review(5, 120), lastReview: 120 }
    } } };
    const fresh = { fsrs: { forms: {
      v1: { recognition: review(6, 100), spelling: review(5, 200) },
      v2: { recognition: review(3, 100), spelling: review(4, 200) },
      optional: { reps: 6, lastReview: 110 }
    } } };
    return mergeVerbFormsFsrs(old, fresh, 'en').forms;
  });
  expect(merged.v1).toMatchObject({ recognition: { reps: 8 }, spelling: { reps: 5 }, lastReview: 200 });
  expect(merged.v2).toMatchObject({ recognition: { reps: 3 }, spelling: { reps: 4 } });
  expect(merged.custom.recognition.reps).toBe(7);
  expect(merged.optional.spelling.reps).toBe(6);
});

test('new NL verb: modal fills derived forms and saves only nonempty examples', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=irr-nl]').click();
  await page.locator('#btn-add-row').click();
  for (const [field, value] of Object.entries({ lemma: 'lopen', ru: 'ходить', 'pres-ik': 'loop',
    'pres-jij': 'loopt', 'past-sg': 'liep', 'past-pl': 'liepen', participle: 'gelopen' })) {
    await page.locator('#f-' + field).fill(value);
  }
  await page.locator('#f-aux-hebben').check();
  await page.locator('#f-aux-zijn').check();
  await page.locator('[data-slot-nl]').first().fill('Ik [verb:loop].');
  await page.locator('[data-slot-ru]').first().fill('Я иду.');
  await page.locator('#edit-form button[type=submit]').click();
  const pending = page.waitForEvent('download');
  await page.locator('#btn-export-json').click();
  const data = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(data.verbs.find(v => v.lemma === 'lopen')).toMatchObject({
    auxiliary: ['hebben', 'zijn'], forms: { presU: 'loopt', presHij: 'loopt', presWij: 'lopen', presZijPl: 'lopen' },
    examples: [{ tense: 'ott', nl: 'Ik [verb:loop].', ru: 'Я иду.' }]
  });
});

test('verb table: legacy aliases, no active filter results, palette changes from other tabs', async ({ page, mockBackend }) => {
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: [
    { v1: 'zijn', lemma: 'zijn', translation: 'быть', ik: 'ben', presJijU: 'bent', presentU: 'bent',
      presHijZijHet: 'is', wij_jullie_zij: 'zijn', 'ovt:sg': 'was', 'ovt:pl': 'waren', v3: 'geweest',
      fsrs: { forms: { 'ott:ik': { spelling: { status: 'review', due: Date.now() + 86400000, difficulty: 8 } } } } },
    null, { meta: true }
  ] }));
  await page.goto('/Irreguliere%20verba.html');
  await expect(page.locator('#rows td')).toHaveText(['zijn', 'быть', 'ben', 'geweest', 'was']);
  for (const [person, value] of Object.entries({ jij: 'bent', u: 'bent', hij: 'is', wij: 'zijn' })) {
    await page.locator('[data-person=' + person + ']').click();
    await expect(page.locator('#rows td').nth(2)).toHaveText(value);
  }
  await expect(page.locator('[data-number=pluralis]')).toHaveClass(/active/);
  await expect(page.locator('#rows td').last()).toHaveText('waren');
  await page.locator('#settings-toggle').click();
  await page.locator('[data-filter=due]').click();
  await expect(page.locator('#rows')).toContainText('Глаголы не найдены');
  await page.locator('[data-filter=hard]').click();
  await expect(page.locator('#rows')).toContainText('быть');
  await page.evaluate(() => {
    const key = 'language_learning_trainer_preferences_v1';
    localStorage.setItem(key, JSON.stringify({ nlGrammarHighlight: true }));
    dispatchEvent(new StorageEvent('storage', { key }));
  });
  await expect(page.locator('html')).toHaveClass(/nl-grammar/);
});

test('file read failure is reported without replacing data; a second import succeeds', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=en-ru]').click();
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function () {
      FileReader.prototype.readAsText = read;
      this.dispatchEvent(new ProgressEvent('error'));
    };
  });
  const file = { name: 'words.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ custom: { word: 'dry', ru: 'сухой' } })) };
  await page.setInputFiles('#file-import', file);
  await expect(page.locator('#import-status')).toContainText('не удалось прочитать файл');
  await expect(page.locator('#table-body')).toContainText('apple');
  await page.setInputFiles('#file-import', file);
  await expect(page.locator('#table-body')).toContainText('сухой');
  await expect(page.locator('#table-body')).not.toContainText('apple');
});

test('append accepts a single record, rejects an incomplete translation and mismatched language', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=irr-en]').click();
  const append = data => page.setInputFiles('#file-append-json', { name: 'one.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await append({ forms: { v1: 'give' }, ru: 'давать' });
  await expect(page.locator('#table-body')).toContainText('давать');
  await append({ lemma: 'take', ru: ' ' });
  await expect(page.locator('#import-status')).toContainText('проверьте поля');
  await append({ lang: 'nl', verbs: [] });
  await expect(page.locator('#import-status')).toContainText('не соответствует');
  await expect(page.locator('#table-body [data-action=edit]')).toHaveCount(2);
});

test('legacy NL CSV derives missing plural; malformed JSON column does not replace the import', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=irr-nl]').click();
  const csv = text => page.setInputFiles('#file-import', { name: 'legacy.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await csv('lemma,ru,presIk,presJij,auxiliary\nwerken,работать,werk,werkt,hebben\nlopen,ходить,,,zijn');
  await expect(page.locator('#import-status')).toContainText('Импортировано');
  await csv('lemma,ru,examplesJson\ntesten,проверять,{bad');
  await expect(page.locator('#import-status')).toContainText('examplesJson');
  const pending = page.waitForEvent('download');
  await page.locator('#btn-export-json').click();
  const data = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(data.verbs).toMatchObject([
    { lemma: 'werken', forms: { presU: 'werkt', presHij: 'werkt', presWij: 'werken', presZijPl: 'werken' } },
    { lemma: 'lopen', forms: { presWij: 'lopen' } }
  ]);
});

test('bulk topic rename updates matching lessons only; grammar fields survive export', async ({ page, mockBackend }) => {
  const task = { prompt: 'Я дома.', answers: ['Ik ben thuis.'], hint: '' };
  const lessons = ['A', 'A', 'B'].map(topic => ({ source: '1 Mond (2.1)', topic, build: task, write: task, flagged: false }));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: lessons }));
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  await page.locator('[data-tab=sentences-nl]').click();
  await page.locator('[data-action=edit]').first().click();
  await page.locator('#btn-edit-meta-names').click();
  await page.locator('#meta-edit-topic').fill('Дом');
  await page.locator('#btn-save-meta-modal').click();
  await page.locator('#f-build-tense').fill('OTT');
  await page.locator('#f-build-forms').fill('zijn\nben');
  await page.locator('#f-build-order').fill('S + V');
  await page.locator('#f-build-instruction').fill('Начни с Ik');
  await page.locator('#edit-form button[type=submit]').click();
  const pending = page.waitForEvent('download');
  await page.locator('#btn-export-json').click();
  const result = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(result.map(l => l.topic)).toEqual(['Дом', 'Дом', 'B']);
  expect(result[0].build).toMatchObject({ grammar: ['OTT', ['zijn', 'ben'], 'S + V'], instruction: 'Начни с Ik' });
  expect(result[1].build).toEqual(task);
});

test('legacy FSRS: normalize partial and unknown forms without losing custom review history', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Загружено');
  const result = await page.evaluate(() => {
    const forms = normalizeVerbFormsFsrs({ fsrs: { forms: {
      unknown: null, archived: { recognition: { reps: 2, lastReview: 50 }, spelling: { reps: 3, lastReview: 80 } }
    } } });
    const flat = normalizeVocabCard({ word: '  item ', fsrs: { reps: 3, stability: 2, retrievability: 0.75 } });
    const empty = normalizeVocabCard(null);
    const verb = normalizeVerbItem(null);
    const old = createFsrsContour({ reps: 2, retrievability: 0.65 });
    const incomplete = normalizeFsrsPair(null);
    return { forms: forms.forms, flat, empty, verb, old, incomplete };
  });
  expect(result.forms.unknown).toMatchObject({ lastReview: null, spelling: { reps: 0 } });
  expect(result.forms.archived).toMatchObject({ lastReview: 80, recognition: { reps: 2 }, spelling: { reps: 3 } });
  expect(result.flat.word).toBe('item');
  for (const track of ['recognition', 'spelling']) {
    expect(result.flat.fsrs[track]).toMatchObject({ status: 'review', reps: 3, stability: 2 });
    expect(result.incomplete[track].status).toBe('new');
  }
  expect(result.old.retrievability).toBe(0.65);
  expect(result.empty.word).toBe('');
  expect(result.verb.examples).toEqual([]);
});

test('dictionary accepts cards and flat records, rejects malformed lesson data and failed flag writes', async ({ page, mockBackend }) => {
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { cards: [null, { ru: 'перевод' }, { word: 'legacy' }] } }));
  await page.route('**/Irregular_verbs_en.json*', route => route.fulfill({ json: { a: { ru: 'тест' }, b: { forms: { v1: 'run' } }, meta: [] } }));
  await page.route('**/Fr_vocab_trainer.json*', route => route.fulfill({ body: 'null' }));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: { invalid: true } }), { times: 1 });
  await page.goto('/Dictionary%20app.html');
  const status = page.locator('#conn-status');
  await expect(status).toContainText('ожидался массив');
  await page.locator('[data-tab=en-ru]').click();
  await expect(page.locator('#table-body')).toContainText('legacy');
  await page.locator('[data-tab=irr-en]').click();
  await expect(page.locator('#table-body')).toContainText('run');
  await page.route('**/users/test-user.json*', route => route.fulfill({ status: 500, json: {} }));
  await page.locator('#btn-pull-all').click();
  await expect(status).toContainText('500');
  await expect(page.locator('#btn-append-json')).toBeEnabled();
});

test('dictionary blocks saving sentences to a different database until a fresh pull', async ({ page, mockBackend }) => {
  await page.goto('/Dictionary%20app.html');
  const status = page.locator('#conn-status');
  await expect(status).toContainText('Загружено');
  await page.locator('[data-tab=sentences-nl]').click();
  await page.locator('#btn-toggle-conn').click();
  await page.locator('#cfg-db-url').fill('https://other.firebaseio.com/');
  const writes = [];
  page.on('request', r => { if (r.method() === 'PUT') writes.push(r.url()); });
  await page.locator('#btn-push-tab').click();
  await expect(status).toContainText('Сначала загрузите задания');
  expect(writes).toEqual([]);
  await page.locator('#btn-pull-all').click();
  await expect(status).toContainText('Загружено');
  await page.locator('#btn-push-tab').click();
  await expect(status).toContainText('сохранён');
  expect(writes).toEqual([expect.stringMatching(/^https:\/\/other\.firebaseio\.com\/users\/test-user\/Sentence_tasks_nl\.json/)]);
});
