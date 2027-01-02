import {seed,openApp} from './fixtures.js';
import { test, expect } from './fixtures.js';

const json = data => ({ name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(Array.isArray(data) ? data.map(item=>({markup:'NL-2',...item})) : {markup:'NL-2',...data})) });
const cached = (page, tab) => page.evaluate(key => state.data[key], tab);

async function openDictionary(page, tab) {
  seed(page,'Nl_vocab_trainer',[]);
  seed(page,'Irregular_verbs_nl',[]);
  await openApp(page,'/Dictionary%20app.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
  await page.locator(`[data-tab="${tab}"]`).click();
}

async function load(page,name,rows){
  seed(page,name,rows);
  await page.evaluate(()=>pullAllFromFirebase());
}

test('NL: словарная разметка сохраняется в кэше и Firebase, но не участвует в поиске', async ({ page, mockBackend }) => {
  await openDictionary(page, 'nl-ru');
  const item = { word: '{Subject:leraar}', example: '{Subject:Onze} [target:{Subject:leraar}] {IrregularVerb:is} "goed", toch?', ru: 'учитель', lesson: '1 Mond (2.1)' };
  await page.locator('#btn-add-row').click();
  await expect(page.locator('#f-lesson')).toHaveValue('');
  for (const field of ['word', 'example', 'ru']) await page.locator('#f-' + field).fill(item[field]);
  await page.locator('#f-lesson').selectOption(item.lesson);
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await expect(page.locator('#table-body')).not.toContainText('Onze leraar');
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#table-body')).toContainText('Onze leraar is "goed", toch?');
  await expect(page.getByRole('columnheader', { name: 'Урок', exact: true })).toBeVisible();
  await page.locator('#search-input').fill('mond (2.1)');
  await expect(page.getByRole('cell', { name: item.lesson })).toBeVisible();
  await page.locator('#search-input').fill('subject');
  await expect(page.locator('#visible-count')).toHaveText('0');
  await page.locator('#search-input').fill('leraar is');
  await expect(page.locator('#visible-count')).toHaveText('1');
  expect(Object.keys(mockBackend.dataset.users.learner.drafts.nl)).toHaveLength(1);
  await openApp(page);
  await page.locator('[data-tab=nl-ru]').click();
  await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
  await page.locator('#btn-work-drafts').click();
  expect(await cached(page, 'nl-ru')).toMatchObject([item]);
});

test('NL: формы проверяются при редактировании, text и nl сохраняют исходные ключи', async ({ page, mockBackend }) => {
  await openDictionary(page, 'irr-nl');
  const shared = '[pronoun:{Subject:Jij}|{Subject:U}] [verb:{IrregularVerb:komt}] vandaag.';
  const invalid = '[pronoun:Jij|U] [verb:komt|komt|komen] vandaag.';
  const verb = { lesson:'1 Mond (2.1)',lemma: '{IrregularVerb:komen}', ru: 'приходить', forms: { presJij: 'komt', presU: 'komt' }, examples: [
    { tense: 'ott', slot: 'jij_u', text: shared },
    { tense: 'perfectum', nl: '[pronoun:Ik] [aux#2:ben] [verb#1:gekomen].' }
  ] };
  await load(page,'Irregular_verbs_nl',[verb]);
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
  await page.locator('#btn-save-draft').click();
  expect(await dialogMessage).toMatch(error);
  await expect(field).toHaveValue(invalid);
  await field.fill(shared.replace('vandaag', 'morgen'));
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-drafts').click();
  const [edited] = await cached(page, 'irr-nl');
  expect(edited.examples).toMatchObject([{ ...verb.examples[0], text: shared.replace('vandaag', 'morgen') }, verb.examples[1]]);
  await openApp(page);
  await page.locator('[data-tab=irr-nl]').click();
  await page.locator('#btn-work-drafts').click();
  expect((await cached(page,'irr-nl'))[0].examples).toEqual(edited.examples);
});

test('NL: у zullen после редактирования остаются шесть форм без вспомогательного глагола', async ({ page, mockBackend }) => {
  const examples = ['Ik [verb:zal] gaan.', 'Jij [verb:zult] gaan.', 'Hij [verb:zal] gaan.', 'Wij [verb:zullen] gaan.',
    'Ik [verb:zou] gaan.', 'Wij [verb:zouden] gaan.'].map((nl, i) => ({
    nl, tense: i < 4 ? 'ott' : 'ovt', person: ['ik', 'jij/u', 'hij/zij/het', 'wij/jullie/zij', 'sg', 'pl'][i]
  }));
  await openDictionary(page, 'irr-nl');
  await load(page,'Irregular_verbs_nl',[{lemma:'zullen',ru:'буду',hasPerfectum:false,examples}]);
  await expect(page.locator('#table-body')).toContainText('6/6 размечено');
  await page.locator('#table-body [data-action=edit]').click();
  await expect(page.locator('[data-slot-nl]')).toHaveCount(6);
  await expect(page.locator('#f-participle, #f-aux-hebben')).toHaveCount(0);
  await page.locator('#f-ru').fill('вспомогательный глагол будущего времени');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-drafts').click();
  const [verb] = await cached(page, 'irr-nl');
  expect(verb).toMatchObject({ hasPerfectum: false, examples });
  expect(verb.auxiliary).toBeUndefined();
  expect(Object.keys(verb.fsrs.forms)).toHaveLength(6);
});

test('NL: разметка build не меняет дубли и допускается только в первом ответе', async ({ page, mockBackend }) => {
  await openDictionary(page, 'sentences-nl');
  const task = { prompt: 'Я работаю.', answers: ['Ik werk.', 'Werk ik.'], hint: '' };
  const build = { ...task, prompt: '{Subject:Ik} werk. Начни с Ik.', answers: ['{Subject:Ik} {RegularVerb:werk}.', task.answers[1]] };
  await load(page,'Sentence_tasks_nl',[{build,write:task}]);
  await expect(page.locator('#table-body')).toContainText('Ik werk.');
  await page.locator('#table-body [data-action=edit]').click();
  await page.locator('#f-build-answers').fill('Ik werk.\n{RegularVerb:Werk} ik.');
  const error=page.waitForEvent('dialog').then(async d=>{const message=d.message();await d.accept();return message;});
  await page.locator('#btn-save-draft').click();
  expect(await error).toMatch(/build\.answers\[1\].*позици/i);
  expect((await cached(page, 'sentences-nl'))[0].build).toEqual(build);
});

test('NL: таблица глаголов сортирует и отображает чистые инфинитивы', async ({ page, mockBackend }) => {
  const verbs = [{ lemma: '{IrregularVerb:zijn}' }, { lemma: 'komen' }, { lemma: '{RegularVerb:ademen}' }];
  seed(page,'Irregular_verbs_nl',{ verbs });
  await openApp(page,'/Irreguliere%20verba.html');
  await expect(page.locator('#rows strong')).toHaveText(['ademen', 'komen', 'zijn']);
});

test('NL: только роли эталона меняются, встроенная инструкция и другие этапы сохраняются', async ({page, mockBackend}) => {
  await openDictionary(page, 'sentences-nl');
  const task = { prompt: 'Я работал дома. Начни с Ik.', answers: ['Ik werkte thuis.', 'Thuis werkte ik.'], hint: '' };
  const lesson = { build: task, write: task, rule: { ...task, prompt: 'Вспомни правило.' } };
  await load(page,'Sentence_tasks_nl',[lesson]);
  await expect(page.locator('#table-body')).toContainText('Ik werkte thuis.');
  await page.locator('#table-body [data-action=edit]').click();
  const answer = '{Subject:Ik} {RegularVerb:werkte} thuis.';
  await page.locator('#f-build-answers').fill([answer, task.answers[1]].join('\n'));
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-drafts').click();
  const expected = [{ ...lesson, flagged: false, build: { ...task, answers: [answer, task.answers[1]] } }];
  expect(await cached(page, 'sentences-nl')).toMatchObject(expected);
});

test('NL-2: reject unversioned imports before creating drafts',async({page,mockBackend})=>{
  await openDictionary(page,'nl-ru');
  await page.setInputFiles('#file-import',json([{markup:null,word:'boek',ru:'книга',lesson:'1 Mond (2.1)'}]));
  await expect(page.locator('#import-status')).toContainText('Нужен JSON нового формата');
  expect(mockBackend.dataset.users.learner.drafts?.nl).toBeUndefined();
});
