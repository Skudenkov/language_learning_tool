import {seed,openApp} from './fixtures.js';
import { test, expect } from './fixtures.js';

async function openLessons(page, builds, stage = 'build') {
  const write = { prompt: 'Я пишу.', answers: ['Ik schrijf.'], hint: 'Проверь глагол.' };
  const lessons = builds.map(build => ({ build: { prompt: 'Пример', hint: '', ...build }, write }));
  seed(page,'Sentence_tasks_nl',lessons);
  await openApp(page,'/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode="sentences"]').click();
  await expect(page.locator('#sentences')).toHaveAttribute('data-stage', stage);
}

const paint = locator => locator.evaluate(el => {
  const { color, backgroundColor } = getComputedStyle(el);
  return { color, backgroundColor };
});

for (const { meaning, marked, plain, roles } of [
  {
    meaning: 'zijn',
    marked: '{Time:Toen} {Subject:Marie} jong {IrregularVerb:was}, {RegularVerb:studeerde} {Subject:ze} hard.',
    plain: 'Toen Marie jong was, studeerde ze hard.',
    roles: { Time: ['Toen'], Subject: ['Marie', 'ze'], HebbenZijn: ['was'], RegularVerb: ['studeerde'] }
  },
  {
    meaning: 'wassen',
    marked: '{Subject:Ik} {IrregularVerb:was} mijn hond.',
    plain: 'Ik was mijn hond.',
    roles: { Subject: ['Ik'], IrregularVerb: ['was'] }
  }
]) {
  test(`Цвет и фон was от ${meaning} сохраняются от примера до собранного ответа`, async ({ page, mockBackend }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openLessons(page, [{ prompt: marked, answers: [marked] }]);
    const bank = page.locator('#sentence-bank');
    const answer = page.locator('#sentence-answer');
    const legend = page.locator('#nlGrammarLegend');
    const toggle = () => page.locator('#nlGrammarHighlight').evaluate(el => el.click());
    await toggle();
    await expect(legend).toBeVisible();
    const irregular = await paint(legend.locator('.nl-IrregularVerb'));
    const auxiliary = await paint(legend.locator('.nl-HebbenZijn'));
    expect(irregular.color).not.toBe(auxiliary.color);
    expect(irregular.backgroundColor).not.toBe(auxiliary.backgroundColor);

    async function checkPalette(area) {
      for (const [role, words] of Object.entries(roles)) {
        const spans = area.locator('.nl-' + role);
        expect((await spans.allTextContents()).sort()).toEqual([...words].sort());
        const expected = await paint(legend.locator('.nl-' + role));
        expect(expected.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
        for (const span of await spans.all()) expect(await paint(span)).toEqual(expected);
      }
      if (meaning === 'wassen') await expect(area.locator('.nl-HebbenZijn')).toHaveCount(0);
    }

    await checkPalette(page.locator('#sentence-phrase'));
    await checkPalette(bank);
    const words = plain.split(' ');
    const pick = word => bank.getByText(word, { exact: true }).click();
    for (const word of words.slice(0, 2)) await pick(word);
    const remaining = await bank.locator('button').allTextContents();
    await toggle();
    await expect(legend).toBeHidden();
    const highlights = page.locator('#sentences :is(.nl-Time, .nl-Subject, .nl-HebbenZijn, .nl-RegularVerb, .nl-IrregularVerb)');
    expect(await highlights.evaluateAll(nodes => nodes.every(node =>
      getComputedStyle(node).color === getComputedStyle(node.parentElement).color &&
      getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)'
    ))).toBe(true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await toggle();
    await expect(bank.locator('button')).toHaveText(remaining);
    await expect(answer.locator('button:not(#sentence-speak)')).toHaveText(words.slice(0, 2));
    for (const word of words.slice(2)) await pick(word);
    await checkPalette(answer);
    await page.locator('#sentence-skip').click();
    await expect(page.locator('#sentence-status')).toContainText('Правильный ответ');
    await checkPalette(page.locator('#sentence-status'));
  });
}

test('Роль остаётся у своего вхождения при клике, перетаскивании и возврате в банк', async ({ page, mockBackend }) => {
  await page.addInitScript(() => {
    window.speechSynthesis.speak = utterance => { window.lastSpeech = utterance.text; };
  });
  await openLessons(page, [{
    prompt: 'Hoe {RegularVerb:voel} {Subject:je} je? Начни с Hoe.',
    answers: ['Hoe {RegularVerb:voel} {Subject:je} je?']
  }]);
  await expect(page.locator('#sentence-phrase')).toHaveText('Hoe voel je je?');
  await expect(page.locator('#sentence-phrase .nl-Subject')).toHaveText('je');
  await expect(page.locator('#sentence-hint')).toHaveText('Начни с Hoe.');
  const bank = page.locator('#sentence-bank');
  const answer = page.locator('#sentence-answer');
  const subject = bank.getByRole('button', { name: 'je', exact: true });
  const other = bank.getByRole('button', { name: 'je?', exact: true });
  await expect(other.locator('.nl-Subject')).toHaveCount(0);
  await subject.dragTo(answer, { targetPosition: { x: 20, y: 20 } });
  await expect(answer.locator('.nl-Subject')).toHaveText('je');
  await bank.getByRole('button', { name: 'voel' }).click();
  await answer.getByRole('button', { name: 'voel' }).dragTo(answer.locator('.nl-Subject'));
  const remaining = await bank.locator('button').allTextContents();
  await page.locator('#nlGrammarHighlight').evaluate(toggle => toggle.click());
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('#nlGrammarLegend')).toBeVisible();
  const color = await page.locator('#nlGrammarLegend .nl-Subject').evaluate(el => getComputedStyle(el).color);
  await expect(answer.locator('.nl-Subject')).toHaveCSS('color', color);
  await expect(bank.locator('button')).toHaveText(remaining);
  await expect(answer.locator('button:not(#sentence-speak)')).toHaveText(['voel', 'je']);
  await answer.getByRole('button', { name: 'je', exact: true }).dragTo(other);
  await expect(subject.locator('.nl-Subject')).toHaveText('je');
  await answer.locator('.nl-RegularVerb').click();
  await expect(bank.locator('.nl-RegularVerb')).toHaveText('voel');
  await page.locator('#sentence-skip').click();
  await expect(page.locator('#sentence-status')).toHaveText('Правильный ответ: Hoe voel je je?');
  await expect(page.locator('#sentence-status .nl-Subject')).toHaveText('je');
  await page.locator('#sentence-speak').click();
  expect(await page.evaluate(() => window.lastSpeech)).toBe('Hoe voel je je?');
  await page.locator('#sentence-action').click();
  await expect(page.locator('#nlGrammarLegend')).toBeHidden();
});

test('Границы кнопок зависят от пробелов, подсказки — от чистого эталона', async ({ page, mockBackend }) => {
  await openLessons(page, [
    { answers: ["{Subject:Onze leraar} {IrregularVerb:is} expert in auto-onderdelen en foto's."] },
    { answers: ['{Subject:Ik} {RegularVerb:werkte} thuis.'] }
  ]);
  const bank = page.locator('#sentence-bank');
  await expect(bank.locator('button')).toHaveCount(8);
  for (const word of ['Onze', 'leraar']) {
    await expect(bank.getByRole('button', { name: word, exact: true }).locator('.nl-Subject')).toHaveText(word);
  }
  await expect(bank.getByRole('button', { name: "foto's.", exact: true })).toBeVisible();
  await expect(bank.getByRole('button', { name: 'auto-onderdelen', exact: true })).toBeVisible();
  for (const stage of ['build', 'write']) {
    await expect(page.locator('#sentences')).toHaveAttribute('data-stage', stage);
    await page.locator('#sentence-skip').click();
    await page.locator('#sentence-action').click();
  }
  await page.locator('#sentence-help-toggle').click();
  await expect(page.locator('#sentence-help')).toContainText('werken → werkte');
});

test('Банк строится из первого ответа, принимаются оба порядка слов', async ({ page, mockBackend }) => {
  const build = { answers: ['{Subject:Ik} {RegularVerb:werk} vandaag thuis.', 'Vandaag werk ik thuis.'] };
  await openLessons(page, [build, build]);
  const action = page.locator('#sentence-action');
  for (const order of ['Ik werk vandaag thuis.', 'vandaag werk Ik thuis.']) {
    const bank = page.locator('#sentence-bank');
    await expect(bank.locator('.nl-Subject')).toHaveText('Ik');
    for (const word of order.split(' ')) await bank.getByRole('button', { name: word, exact: true }).click();
    await action.click();
    await expect(page.locator('#sentence-status')).toHaveText('Верно!');
    await action.click();
    await expect(page.locator('#sentences')).toHaveAttribute('data-stage', 'write');
    await expect(page.locator('#sentence-phrase .nl-Subject, #sentence-answer .nl-Subject')).toHaveCount(0);
    await page.locator('#sentence-skip').click();
    await action.click();
  }
});

test('Ошибочные списки исключают только сборку, а не письмо или следующий пример', async ({ page, mockBackend }) => {
  await openLessons(page, [
    { answers: ['[pronoun:Jij|U] [verb:hebt|heeft|hebben] tijd.'] },
    { answers: ['{Subject:Ik} {RegularVerb:werk}.'] }
  ], 'write');
  await expect(page.locator('#sentence-phrase')).toHaveText('Я пишу.');
  await page.locator('#sentence-input').fill('Ik schrijf.');
  await page.locator('#sentence-action').click();
  await expect(page.locator('#sentence-status')).toHaveText('Верно!');
  await page.locator('#sentence-action').click();
  await expect(page.locator('#sentence-bank .nl-Subject')).toHaveText('Ik');
});
