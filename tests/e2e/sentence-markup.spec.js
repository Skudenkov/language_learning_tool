import { test, expect } from './fixtures.js';

async function openLessons(page, builds, stage = 'build') {
  const write = { prompt: 'Я пишу.', answers: ['Ik schrijf.'], hint: 'Проверь глагол.' };
  const lessons = builds.map(build => ({ build: { prompt: 'Пример', hint: '', ...build }, write }));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: lessons }));
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('#open-sentences').click();
  await expect(page.locator('#sentences')).toHaveAttribute('data-stage', stage);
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
