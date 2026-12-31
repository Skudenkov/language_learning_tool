import {seed,openApp} from './fixtures.js';
import { test, expect, collectCoverage } from './fixtures.js';

async function openDictionary(page, tab, data) {
  seed(page,tab==='irr-nl'?'Irregular_verbs_nl':'Nl_vocab_trainer',[]);
  data=data.map(v=>({...v,lesson:'1 Mond (2.1)'}));
  await openApp(page,'/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
  await page.locator('[data-tab="' + tab + '"]').click();
  await page.setInputFiles('#file-import', {
    name: 'dictionary.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
  });
  await expect(page.locator('#import-status')).toContainText('Импортировано записей');
  return page.locator('#table-body tr');
}

const paint = locator => locator.evaluate(el => {
  const { color, backgroundColor } = getComputedStyle(el);
  return [color, backgroundColor];
});

test('NL editor: verbs, time and subjects share all five badge colors with the trainer', async ({page, mockBackend}) => {
  const rows = await openDictionary(page, 'irr-nl', [{
    lemma: '{IrregularVerb:bakken}', ru: 'печь', auxiliary: ['hebben'],
    forms: { presIk: 'bak', pastPl: 'bakten', participle: 'heeft gebakken' },
    examples: [
      { nl: '{Subject:Zij} [verb:{IrregularVerb:bakten}] gisterenmiddag appeltaarten voor het feest.', ru: 'Они пекли пироги.' },
      { text: '{Subject:Ze} [aux:{IrregularVerb:hebben}] een taart [verb:{IrregularVerb:gebakken}].' },
      { nl: 'Toen {Subject:ik} {RegularVerb:werkte}, {IrregularVerb:was} {Subject:zij} thuis.' }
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
      { nl: '[verb:{IrregularVerb:Was}] {Subject:jij} zijn borden [verb:{IrregularVerb:af}]?' },
      { nl: '[pronoun:{Subject:Jij}|{Subject:U}] [aux:{IrregularVerb:hebt}|{IrregularVerb:heeft}] [verb:{IrregularVerb:afgewassen}].' }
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
    word: '{RegularVerb:werk}', ru: 'работаю', example: 'Vroeger [target:{RegularVerb:werk}] {Subject:ik}.', exampleRu: 'Toen / Tijdens'
  }]);
  await expect(rows.locator('.nl-RegularVerb')).toHaveText(['werk', 'werk']);
  await expect(rows.locator('.nl-Time')).toHaveText('Vroeger');
  const build = {prompt: 'Tijdens de les. Начни с Eerst.', answers: ['Eerst {RegularVerb:werkte} {Subject:ik}.'], hint: ''};
  const write = {prompt: 'Terwijl', answers: ['Toen.'], hint: ''};
  await page.locator('[data-tab="sentences-nl"]').click();
  await page.setInputFiles('#file-import', { name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ build, write }])) });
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
  const colors = await paint(aux);
  await toggle.uncheck();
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
