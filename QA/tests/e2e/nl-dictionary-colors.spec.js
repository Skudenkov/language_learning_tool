import {seed,openApp} from './fixtures.js';
import { test, expect, collectCoverage } from './fixtures.js';

async function openDictionary(page, tab, data) {
  seed(page,tab==='irr-nl'?'Irregular_verbs_nl':'Nl_vocab_trainer',data);
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab="' + tab + '"]').click();
  return page.locator('#table-body tr');
}

const paint = locator => locator.evaluate(el => {
  const { color, backgroundColor } = getComputedStyle(el);
  return [color, backgroundColor];
});

const palette = {
  Subject: ['137044','d9f8e6','86efac','113f32'],
  RegularVerb: ['1d4ed8','e1ecff','9dcaff','193763'],
  IrregularVerb: ['b6273b','ffe4e6','ff9f9b','542431'],
  HebbenZijn: ['b34800','ffead5','ffb567','512e15'],
  Time: ['7e22b8','f3e8ff','d8b4fe','40255e']
};
function colorsFor(role, scheme) {
  const offset = scheme === 'dark' ? 2 : 0;
  return palette[role].slice(offset, offset + 2).map(hex =>
    'rgb(' + hex.match(/../g).map(pair => parseInt(pair, 16)).join(', ') + ')');
}

test('NL editor: verbs, time and subjects share all five badge colors with the trainer', async ({page, mockBackend}) => {
  const rows = await openDictionary(page, 'irr-nl', [{
    lemma: '{IrregularVerb:bakken}', ru: 'печь', auxiliary: ['hebben'],
    forms: { presIk: 'bak', pastPl: 'bakten', participle: 'heeft gebakken' },
    examples: [
      { nl: '{Subject:Zij} [verb:{IrregularVerb:bakten}] {Time:gisterenmiddag} appeltaarten voor het feest.', ru: 'Они пекли пироги.' },
      { text: '{Subject:Ze} [aux#2:{IrregularVerb:hebben}] een taart [verb#1:{IrregularVerb:gebakken}].' },
      { nl: '{Time:Toen} {Subject:ik} {RegularVerb:werkte}, {IrregularVerb:was} {Subject:zij} thuis.' }
    ]
  }]);
  const examples = rows.locator('td').nth(4);
  const legend = page.locator('#nlGrammarLegend');
  await expect(legend).toBeVisible();
  const expected = {
    Subject: ['Zij', 'Ze', 'ik', 'zij'], RegularVerb: ['werkte'], IrregularVerb: ['bakten', 'gebakken'],
    HebbenZijn: ['hebben', 'was'], Time: ['gisterenmiddag', 'Toen']
  };
  const trainer = await page.context().newPage();
  await trainer.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173/') ? route.continue() : route.abort());
  await trainer.goto('/trainer.html');
  await trainer.locator('[data-auth-lang="nl"]').click();
  await trainer.locator('#nlGrammarHighlight').evaluate(toggle => toggle.click());
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await trainer.emulateMedia({ colorScheme: scheme });
    const inks = new Set(), backgrounds = new Set();
    for (const [role, words] of Object.entries(expected)) {
      const cls = '.nl-' + role;
      const style = await paint(legend.locator(cls));
      expect(style).toEqual(colorsFor(role, scheme));
      expect(style).toEqual(await paint(trainer.locator('#nlGrammarLegend ' + cls)));
      await expect(examples.locator(cls)).toHaveText(words);
      for (const word of await examples.locator(cls).all()) expect(await paint(word)).toEqual(style);
      inks.add(style[0]); backgrounds.add(style[1]);
    }
    expect(inks.size).toBe(5);
    expect(backgrounds.size).toBe(5);
    expect(backgrounds.has('rgba(0, 0, 0, 0)')).toBe(false);
  }
  await collectCoverage(trainer);
  await trainer.close();
  await expect(rows.locator('td').nth(1).locator('.nl-IrregularVerb')).toHaveText('bakken');
  await expect(rows.locator('td').nth(3).locator('.nl-HebbenZijn')).toHaveText('heeft');
  await expect(rows.locator('td').nth(2).locator('span')).toHaveCount(0);
  await page.locator('[data-tab="irr-en"]').click();
  await expect(legend).toBeHidden();
  await expect(page.locator('#table-body [class*="nl-"]')).toHaveCount(0);
});

test('NL editor: preserve role boundaries, alternatives, possessive zijn and was from afwassen', async ({page, mockBackend}) => {
  const rows = await openDictionary(page, 'irr-nl', [{
    lemma: '{IrregularVerb:afwassen}', ru: 'мыть посуду', forms: { presIk: 'was af' },
    examples: [
      { nl: '[verb#1:{IrregularVerb:Was}] {Subject:jij} zijn borden [verb#1:{IrregularVerb:af}]?' },
      { nl: '[pronoun:{Subject:Jij}|{Subject:U}] [aux#2:{IrregularVerb:hebt}|{IrregularVerb:heeft}] [verb#1:{IrregularVerb:afgewassen}].' }
    ]
  }]);
  const examples = rows.locator('td').nth(4);
  await expect(examples.locator('.nl-HebbenZijn')).toHaveText(['hebt', 'heeft']);
  await expect(examples.locator('.nl-IrregularVerb')).toHaveText(['Was', 'af', 'afgewassen']);
  await expect(examples.locator('.nl-Subject')).toHaveText(['jij', 'Jij', 'U']);
  await expect(rows.locator('td').nth(3).locator('.nl-HebbenZijn')).toHaveCount(0);
  await expect(examples).toContainText('Jij / U hebt / heeft afgewassen.');
});

test('NL editor: highlight only Dutch examples and the reference, not instructions or translations', async ({page, mockBackend}) => {
  const rows = await openDictionary(page, 'nl-ru', [{
    word: '{RegularVerb:werk}', ru: 'работаю', example: '{Time:Vroeger} [target:{RegularVerb:werk}] {Subject:ik}.', exampleRu: 'Toen / Tijdens'
  }]);
  await expect(rows.locator('.nl-RegularVerb')).toHaveText(['werk', 'werk']);
  await expect(rows.locator('.nl-Time')).toHaveText('Vroeger');
  const build = {prompt: '{Time:Tijdens} de les. Начни с Eerst.', answers: ['{Time:Eerst} {RegularVerb:werkte} {Subject:ik}.'], hint: ''};
  const write = {prompt: 'Terwijl', answers: ['Toen.'], hint: ''};
  await page.locator('[data-tab="sentences-nl"]').click();
  seed(page,'Sentence_tasks_nl',[{build,write}]);
  await page.locator('#btn-pull-all').click();
  await expect(rows.locator('.nl-Time')).toHaveText(['Tijdens', 'Eerst']);
  await expect(rows.locator('.nl-RegularVerb')).toHaveText('werkte');
  await expect(rows.locator('td').nth(3).locator('.nl-Time')).toHaveCount(0);
});

test('Таблица глаголов учитывает настройку тренажёра и различает heeft и gewerkt', async ({page, mockBackend}) => {
  mockBackend.dataset.users.learner.settings={trainer:{value:JSON.stringify({nlGrammarHighlight:true}),version:1}};
  seed(page,'Irregular_verbs_nl',{ verbs: [
    { lemma: '{RegularVerb:werken}', forms: { presIk: 'werk', participle: 'heeft gewerkt', pastSg: 'werkte' }, ru: 'работать' }
  ] });
  await openApp(page,'/Irreguliere%20verba.html');
  await expect(page.locator('#rows .nl-RegularVerb')).toHaveText(['werken', 'werk', 'gewerkt', 'werkte']);
  const aux = page.locator('#rows .nl-HebbenZijn');
  await expect(aux).toHaveText('heeft');
  expect((await paint(aux))[1]).not.toBe('rgba(0, 0, 0, 0)');

  const toggle = page.locator('#settings #nlGrammarHighlight');
  await expect(toggle).toBeAttached();
  await expect(toggle).toBeHidden();
  await page.locator('#settings-toggle').click();
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAccessibleName('Грамматическая подсветка NL');
  await expect(toggle).toBeChecked();
  const legend = page.locator('#nlGrammarLegend');
  await expect(legend).toBeVisible();
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const role of Object.keys(palette)) {
      expect(await paint(legend.locator('.nl-' + role))).toEqual(colorsFor(role, scheme));
    }
    expect(await paint(aux)).toEqual(colorsFor('HebbenZijn', scheme));
  }
  const colors = await paint(aux);
  await toggle.uncheck();
  await expect(legend).toBeHidden();
  await expect(aux).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('#rows .nl-RegularVerb').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(JSON.parse(mockBackend.dataset.users.learner.settings.trainer.value).nlGrammarHighlight).toBe(true);
  await expect.poll(()=>mockBackend.dataset.users.learner.settings.palette?.value).toBe('false');
  await openApp(page);
  await expect(toggle).toBeHidden();
  await page.locator("#settings-toggle").click();
  await expect(toggle).not.toBeChecked();
  await expect(aux).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.locator('[data-person=wij]').click();
  await toggle.check();
  expect(await paint(aux)).toEqual(colors);
  await expect(page.locator('[data-number=pluralis]')).toHaveClass(/active/);
});
