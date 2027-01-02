import {seed,openApp} from './fixtures.js';
import { expect, nlVerbs, test } from './fixtures.js';

const example = 'Op het werk [target:{RegularVerb:werk}] {Subject:ik} en {IrregularVerb:heb} plezier.';
const perfect = '[pronoun:{Subject:Ik}] [aux#2:{IrregularVerb:heb}] {Time:gisteren} [verb#1:{RegularVerb:gewerkt}].';
const verb = {
  ...nlVerbs.verbs[0], lemma: '{RegularVerb:werken}', ru: 'работать', auxiliary: ['hebben'],
  forms: { presJij: 'werkt', presU: 'werkt', presWij: 'werken', presZijPl: 'werken',
    pastSg: 'werkte', pastPl: 'werkten', participle: 'gewerkt' },
  examples: [{ tense: 'perfectum', person: 'all', text: perfect }]
};

async function openNl(page, mode, { sentence = example, verbs = [verb] } = {}) {
  // Only the first card is due; all four choices can still be shuffled.
  const due = { status: 'review', due: 1, reps: 1, stability: 3, difficulty: 5 };
  const words = [
    { id: '1', word: '{RegularVerb:werk}', ru: 'работаю', example: sentence,
      fsrs: { recognition: due, spelling: due } },
    { id: '2', word: '{Subject:ik}', ru: 'я' },
    { id: '3', word: '{IrregularVerb:heb}', ru: 'имею', example: 'Ik [target:{IrregularVerb:heb}] tijd.' },
    { id: '4', word: 'nu', ru: 'сейчас' }
  ];
  seed(page,'Nl_vocab_trainer',{ words });
  seed(page,'Irregular_verbs_nl',{ verbs });
  await page.addInitScript(() => {
    window.speechSynthesis.speak = utterance => { window.lastSpeech = utterance.text; };
  });
  await openApp(page,'/trainer.html');
  await pickNl(page, mode);
}

async function pickNl(page, mode) {
  await page.addStyleTag({ content: '.hidden { display: none !important; }' });
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-lang="nl"]').click();
  await page.locator(`[data-mode="${mode}"]`).click();
  await page.locator('#btn-close-drawer').click();
}

async function settings(page, ...selectors) {
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  for (const selector of selectors) await page.locator(selector).click();
  await page.locator('#btn-settings-back').click();
}

const color = locator => locator.evaluate(el => getComputedStyle(el).color);
const speak = async page => {
  await page.locator('#btn-speak').click();
  return page.evaluate(() => window.lastSpeech);
};

test('NL → RU: explicit roles follow the shared palette and persist only for NL', async ({ page, mockBackend }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openNl(page, 'en-ru');
  const toggle = page.locator('#nlGrammarHighlight');
  const legend = page.locator('#nlGrammarLegend');
  const main = page.locator('#prompt-main');
  const sub = page.locator('#prompt-sub');
  await expect(toggle).not.toBeChecked();
  await expect(legend).toBeHidden();
  await expect(main).toHaveText('werk');
  await expect(sub).toHaveText('Op het werk werk ik en heb plezier.');
  expect(await speak(page)).toBe('werk');
  const choices = page.locator('#choices-container button');
  const order = await choices.allTextContents();
  await settings(page, '#nlGrammarHighlight');
  await expect(legend).toBeVisible();
  await expect(choices).toHaveText(order);
  await expect(main.locator('.nl-RegularVerb')).toHaveText('werk');
  // The unmarked first "werk" is a noun, not a second copy of the headword role.
  await expect(sub.locator('.nl-RegularVerb')).toHaveText(['werk']);
  const palettes = [];
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const palette = [];
    for (const role of ['Subject', 'RegularVerb', 'HebbenZijn']) {
      const expected = await color(legend.locator(`.nl-${role}`));
      await expect(sub.locator(`.nl-${role}`)).toHaveCSS('color', expected);
      palette.push(expected);
    }
    expect(new Set(palette).size).toBe(3);
    palettes.push(palette);
  }
  expect(palettes[0]).not.toEqual(palettes[1]);
  await openApp(page);
  await pickNl(page, 'en-ru');
  await expect(legend).toBeVisible();
  await page.locator('#btn-open-drawer').click();
  await expect(toggle).toBeChecked();
  for (const lang of ['en', 'fr']) {
    await page.locator(`[data-lang="${lang}"]`).click();
    await expect(toggle).toBeHidden();
    await expect(legend).toBeHidden();
  }
});

test('NL context: an explicit target hides only the second occurrence; feedback wins over grammar', async ({ page, mockBackend }) => {
  await openNl(page, 'context');
  const main = page.locator('#prompt-main');
  await expect(main).toHaveText('Op het werk ______ ik en heb plezier.');
  await settings(page, '#nlGrammarHighlight');
  await expect(main.locator('.nl-RegularVerb')).toHaveCount(0);
  await expect(main.locator('.nl-Subject')).toHaveText('ik');
  const options = page.locator('#choices-container');
  const option = text => options.getByRole('button', { name: text, exact: true });
  await expect(options.locator('[data-option] span')).toHaveCount(0);
  await expect(option('ik')).toHaveCount(0);
  expect(await speak(page)).toBe('Op het werk werk ik en heb plezier.');
  await option('heb').click();
  await expect(page.locator('#status-banner')).toHaveText('Неверно. Правильно: werk');
  await expect(main.locator('.nl-RegularVerb')).toHaveText('werk');
  await expect(option('werk')).toHaveClass(/is-correct/);
  await expect(option('heb')).toHaveClass(/is-wrong/);
});

test('NL context: no implicit or appended gap without a target', async ({page,mockBackend}) => {
  await openNl(page,'context',{sentence:'Op het {Subject:werk} {RegularVerb:werk} ik.'});
  await expect(page.locator('#choices-container [data-option]')).toHaveCount(0);
  expect(await page.evaluate(()=>Account.repo.queue.events.length)).toBe(0);
});

test('NL irregular: toggling grammar and changing theme preserve the exercise, input and focus', async ({ page, mockBackend }) => {
  await openNl(page, 'irregular');
  const field = page.locator('#irr-input-ott');
  await field.fill('wer');
  await field.evaluate(el => el.setSelectionRange(1, 2));
  await settings(page, '#nlGrammarHighlight');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('wer');
  expect(await field.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([1, 2]);
  await expect(page.locator('#prompt-main .nl-RegularVerb')).toHaveText('werken');
  await expect(page.locator('#prompt-sub .nl-Subject')).toHaveText('Ik');
  await expect(page.locator('#prompt-sub .nl-HebbenZijn')).toHaveText('heb');
  await expect(page.locator('#prompt-sub .nl-RegularVerb')).toHaveText('gewerkt');
  expect(await speak(page)).toMatch(/^(Jij werkt\. Jij hebt gewerkt\. Jij werkte|U werkt\. U heeft gewerkt\. U werkte|Wij werken\. Wij hebben gewerkt\. Wij werkten)$/);
});

async function expectPromptRole(page, role, text) {
  const phrase = page.locator('#prompt-main');
  const fragment = phrase.locator(`.nl-${role}`);
  const legendColor = await color(page.locator(`#nlGrammarLegend .nl-${role}`));
  expect(legendColor).not.toBe(await color(phrase));
  await expect(fragment).toHaveText(text);
  await expect(fragment).toHaveCSS('color', legendColor);
}

async function expectNeutralBlank(prompt) {
  const blankColor = await prompt.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.data.includes('______')) return getComputedStyle(node.parentElement).color;
    }
  });
  expect(blankColor).toBe(await color(prompt));
}

test('NL verb practice: each mask hides its role; the full phrase uses the legend after answering', async ({ page, mockBackend }) => {
  await openNl(page, 'irregular-context');
  const prompt = page.locator('#prompt-main');
  await expect(prompt).toHaveText('Ik ______ gisteren gewerkt.');
  await settings(page, '#nlGrammarHighlight', '[data-mask-target="verb"]');
  await expect(page.locator('#nlGrammarLegend')).toBeVisible();
  await expect(prompt).toHaveText('Ik heb gisteren ______.');
  await expectPromptRole(page, 'Subject', 'Ik');
  await expectPromptRole(page, 'Time', 'gisteren');
  await expectPromptRole(page, 'HebbenZijn', 'heb');
  await expectNeutralBlank(prompt);
  await expect(page.locator('#choices-container [data-option="gewerkt"]')).toBeVisible();
  expect(await speak(page)).toBe('Ik heb gisteren gewerkt.');
  await settings(page, '[data-mask-target="aux"]');
  await expect(prompt).toHaveText('Ik ______ gisteren gewerkt.');
  await expectPromptRole(page, 'RegularVerb', 'gewerkt');
  await expectNeutralBlank(prompt);
  await page.locator('#choices-container [data-option="heb"]').click();
  await expect(page.locator('#status-banner')).toHaveText('Верно!');
  await expect(prompt).toHaveText('Ik heb gisteren gewerkt.');
  await expectPromptRole(page, 'HebbenZijn', 'heb');
  await expectPromptRole(page, 'RegularVerb', 'gewerkt');
});

test('NL verb practice: Wij zien keeps its question and revealed answer across toggles', async ({ page, mockBackend }) => {
  const nl = '{Subject:Wij} [verb:{IrregularVerb:zien}] elkaar morgenochtend weer op school.';
  await openNl(page, 'irregular-context', { verbs: [{
    id: 'zien', lemma: '{IrregularVerb:zien}', ru: 'видеть',
    forms: { presIk: 'zie', presHij: 'ziet', presWij: 'zien', pastPl: 'zagen' },
    examples: [{ tense: 'ott', person: 'wij/jullie/zij', nl }]
  }] });
  const prompt = page.locator('#prompt-main');
  const legend = page.locator('#nlGrammarLegend');
  const choices = page.locator('#choices-container button');
  const order = await choices.allTextContents();
  const question = 'Wij ______ elkaar morgenochtend weer op school.';
  const answer = 'Wij zien elkaar morgenochtend weer op school.';
  await expect(legend).toBeHidden();
  await expect(prompt).toHaveText(question);
  await settings(page, '#nlGrammarHighlight');
  await expect(legend).toBeVisible();
  await expect(prompt).toHaveText(question);
  await expect(choices).toHaveText(order);
  await expectPromptRole(page, 'Subject', 'Wij');
  await expectNeutralBlank(prompt);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectPromptRole(page, 'Subject', 'Wij');
  await expectNeutralBlank(prompt);
  await page.locator('#btn-dont-know').click();
  await expect(prompt).toHaveText(answer);
  await expectPromptRole(page, 'Subject', 'Wij');
  await expectPromptRole(page, 'IrregularVerb', 'zien');
  await settings(page, '#nlGrammarHighlight');
  await expect(legend).toBeHidden();
  await expect(prompt).toHaveText(answer);
  await expect(choices).toHaveText(order);
  await expect(choices.first()).toBeDisabled();
  await expect(page.locator('#status-banner')).toContainText('zien');
  await settings(page, '#nlGrammarHighlight');
  await expectPromptRole(page, 'IrregularVerb', 'zien');
});

test('NL verb practice: an inverted phrase binds the selected pronoun to its preceding verb', async ({ page, mockBackend }) => {
  const nl = '[verb:{IrregularVerb:Heb}|{IrregularVerb:Heeft}] [pronoun:{Subject:jij}|{Subject:u}] tijd?';
  await openNl(page, 'irregular-context', { verbs: [
    { id: 'hebben', lemma: '{IrregularVerb:hebben}', forms: { presU: 'heeft', presJij: 'hebt' },
      examples: [{ tense: 'ott', person: 'jij/u', nl }] }
  ] });
  for (const [pronoun, form] of [['jij', 'Heb'], ['u', 'Heeft']]) {
    await settings(page, `[data-context-person="${pronoun}"]`);
    await expect(page.locator('#prompt-main')).toHaveText(`______ ${pronoun} tijd?`);
    await expect(page.locator(`#choices-container [data-option="${form}"]`)).toBeVisible();
    expect(await speak(page)).toBe(`${form} ${pronoun} tijd?`);
  }
});

test('NL verb practice: equivalent neutral and marked reviews produce identical FSRS patches', async ({ page, mockBackend }) => {
  await page.clock.setFixedTime(new Date('2026-09-10T12:00:00Z'));
  const reviews = [];
  for (const text of ['[pronoun:Ik] [aux#2:heb] gisteren [verb#1:gewerkt].', perfect]) {
    const entry = { ...verb, examples: [{ tense: 'perfectum', person: 'all', text }] };
    await openNl(page, 'irregular-context', { verbs: [entry] });
    await expect(page.locator('#prompt-main')).toHaveText('Ik ______ gisteren gewerkt.');
    await expect(page.locator('#count-new')).toHaveText('1');
    await page.locator('#choices-container [data-option="heb"]').click();
    await expect(page.locator('#status-banner')).toContainText('Верно');
    const {lastEventId,aliasRev,...patch} = await page.evaluate(()=>Account.repo.view('nl').verbs[0].fsrs.forms['perfectum:perfectum'].recognition);
    expect(patch.reps).toBe(1);
    await expect(page.locator('#count-new')).toHaveText('0');
    expect(await page.evaluate(() => window.lastSpeech)).toBe('Ik heb gisteren gewerkt.');
    reviews.push(patch);
  }
  expect(reviews[0]).toEqual(reviews[1]);
});

test('NL spelling: grading and feedback use the plain word, without role colors', async ({ page, mockBackend }) => {
  await openNl(page, 'spelling');
  await settings(page, '#nlGrammarHighlight');
  await expect(page.locator('#nlGrammarLegend')).toBeHidden();
  const spelling = page.locator('#answer-input');
  await spelling.fill('werk');
  await page.locator('#btn-check-input').click();
  await expect(page.locator('#status-banner')).toHaveText('Верно!');
  expect(await page.evaluate(() => window.lastSpeech)).toBe('werk');
});

test('NL context: a damaged role excludes the example, not the word', async ({page,mockBackend}) => {
  await openNl(page,'context',{sentence:'{Unknown:Ik} [target:{RegularVerb:werk}] om 10:30.'});
  await expect(page.locator('#choices-container [data-option]')).toHaveCount(0);
  await pickNl(page,'en-ru');
  await expect(page.locator('#prompt-main')).toHaveText('werk');
});

test('NL practice: skip invalid lists and resolve a verb without pronoun by number', async ({ page, mockBackend }) => {
  await openNl(page, 'irregular-context', { verbs: [{ ...verb, examples: [
    { tense: 'ott', slot: 'jij_u', text: '[pronoun:Jij|U] [verb:hebt|heeft|hebben] tijd.' },
    { tense: 'ovt', slot: 'pl', text: '{Subject:Wij} [verb:{RegularVerb:werkte}|{RegularVerb:werkten}] thuis.' }
  ] }] });
  await expect(page.locator('#count-new')).toHaveText('1');
  await expect(page.locator('#prompt-main')).toHaveText('Wij ______ thuis.');
  await expect(page.locator('#choices-container [data-option="werkten"]')).toBeVisible();
  expect(await speak(page)).toBe('Wij werkten thuis.');
});

test('NL practice: common pronoun respects number and display-only examples are not questions', async ({ page, mockBackend }) => {
  await openNl(page, 'irregular-context', { verbs: [{ ...verb, examples: [
    { tense: 'ott', slot: 'ik', text: '{Subject:Ik} {RegularVerb:werk} thuis.' },
    { tense: 'ovt', slot: 'pl', text: '[pronoun:{Subject:Zij}] [verb:werkte|werkten] thuis.' }
  ] }] });
  await expect(page.locator('#count-new')).toHaveText('1');
  await expect(page.locator('#prompt-main')).toHaveText('Zij ______ thuis.');
  expect(await speak(page)).toBe('Zij werkten thuis.');
});

test('NL practice: a shared first pronoun does not override the linked list', async ({ page, mockBackend }) => {
  const nl = '[pronoun:Ik] zie dat [pronoun:jij|u] [verb:hebt|heeft] geboekt.';
  await openNl(page, 'irregular-context', { verbs: [{ ...verb, examples: [{ tense: 'ott', person: 'jij/u', nl }] }] });
  await settings(page, '[data-context-person="u"]');
  await expect(page.locator('#prompt-main')).toHaveText('Ik zie dat u ______ geboekt.');
  expect(await speak(page)).toBe('Ik zie dat u heeft geboekt.');
});

test('EN and FR keep local pronoun lists; write/rule speech is not parsed as NL markup', async ({ page, mockBackend }) => {
  await openApp(page,'/trainer.html');
  const results = await page.evaluate(() => [
    buildMaskedPhraseAndAnswer('((I|We)) [[am|are]] happy. ((He|They)) [[is|are]] too.', { lang: 'en', pronoun: 'They' }).answerText,
    buildMaskedPhraseAndAnswer('((Je|Nous)) [[suis|sommes]] ici. ((Il|Ils)) [[est|sont]] là.', { lang: 'fr', pronoun: 'Ils' }).answerText,
    sanitizeTextForSpeech('Ik gebruik A | B en het [lidwoord] hier.', { lang: 'nl', legacy: true })
  ]);
  expect(results).toEqual(['am are', 'suis sont', 'Ik gebruik A | B en het lidwoord hier.']);
});

test('NL-2: plural options follow the actual answer, not the lemma',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',{words:[
    {word:'de fiets',ru:'велосипед',example:'[target:{Subject:De fietsen}] staan hier.'},
    {word:'het boek',ru:'книга',example:'Hier staan [target:{Subject:de boeken}].'},
    {word:'het huis',ru:'дом',example:'[target:{Subject:Het huis}] is mooi.'}
  ]});
  await openApp(page,'/trainer.html');
  await pickNl(page,'context');
  expect((await page.locator('#choices-container [data-option]').allTextContents()).map(s=>s.toLowerCase()).sort())
    .toEqual(['de boeken','de fietsen']);
  const first=(await page.locator('#prompt-main').innerText()).startsWith('______');
  for(const label of await page.locator('#choices-container [data-option]').allTextContents())
    expect(label.startsWith('De ')).toBe(first);
});

test('NL-2: split verb input grades the whole group once',async({page,mockBackend})=>{
  await openNl(page,'irregular-context',{verbs:[{...verb,lemma:'{RegularVerb:opbellen}',examples:[
    {tense:'ott',slot:'ik',text:'{Subject:Ik} [verb#1:{RegularVerb:bel}] mijn moeder [verb#1:{RegularVerb:op}].'}
  ]}]});
  await expect(page.locator('#prompt-main')).toHaveText('Ik ______ mijn moeder ______.');
  await page.getByLabel('Пропуск 1').fill('bel');
  await page.getByLabel('Пропуск 2').fill('aan');
  await page.getByRole('button',{name:'Проверить',exact:true}).filter({visible:true}).click();
  await expect(page.locator('#status-banner')).toContainText('bel … op');
  const events=await page.evaluate(()=>Account.repo.queue.events);
  expect(events).toHaveLength(1);
  expect(Object.values(events[0].effects)).toMatchObject([{correct:false}]);
});

test('NL-2: one configured joint task, two skills, no fragment schedules', async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',{words:[{id:'L1',word:'aandoen',ru:'включать'},{id:'L2',word:'het licht',ru:'свет'}]});
  const catalog=mockBackend.dataset.languages.nl.catalog;
  const targets={};
  for (const i of [1,2]) {
    const lexemeId='L'+i, lex=catalog.lexemes[lexemeId];
    const senseId=Object.keys(lex.senses)[0];
    targets[i]={lexemeId,senseId};
    lex.examples={['X'+i]:{sentenceId:'N1',senseId,order:0}};
  }
  catalog.sentences.N1={markup:'NL-2',version:1,state:'active',targets,
    text:'[verb#1:{IrregularVerb:Doe}] {Subject:jij} [target#2:het licht] [verb#1:{IrregularVerb:aan}]?'};
  seed(page,'Sentence_tasks_nl',[{id:'T1',build:{prompt:'Вставьте слова',answers:['Doe jij het licht aan?'],sentenceId:'N1',targets:[1,2]}}]);
  await openApp(page,'/trainer.html');
  await pickNl(page,'sentences');
  await expect(page.locator('#sentence-phrase')).toHaveText('______ jij ______ ______?');
  await page.getByLabel('Пропуск 1').fill('Doe');
  await page.getByLabel('Пропуск 2').fill('het licht');
  await page.getByLabel('Пропуск 3').fill('uit');
  const last = page.getByLabel('Пропуск 3');
  await last.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  expect(await page.evaluate(()=>Account.repo.queue.events)).toHaveLength(0);
  await last.press('Enter');
  await expect(page.locator('#sentence-action')).toContainText('Далее');
  const events=await page.evaluate(()=>Account.repo.queue.events);
  expect(events).toHaveLength(1);
  expect(events[0].entityId).toBe('T1');
  expect(Object.keys(events[0].effects)).toHaveLength(2);
  for(const i of [1,2])expect(events[0].effects['sense:'+targets[i].senseId+':recognition'].correct).toBe(i===2);
});
