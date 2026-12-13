import { test, expect } from './fixtures.js';
import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync('Sentence_tasks_nl.json', 'utf8'));
test('Подсказка разбирает текущее задание и закрывается при переходе', async ({ page, mockBackend }) => {
  const lesson = catalog[0];
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer-стабильный.html');
  await page.locator('#open-sentences').click();
  const toggle = page.locator('#sentence-help-toggle');
  const panel = page.locator('#sentence-help');
  await expect(panel).toBeHidden();
  await toggle.click();
  await expect(panel).toContainText('Imperfectum');
  await expect(panel).toContainText('werken → werkte');
  await expect(panel).toContainText('Порядок слов: SVI');
  await toggle.click();
  await expect(panel).toBeHidden();
  await toggle.click();
  await page.locator('#sentence-skip').click();
  await page.locator('#sentence-action').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(panel).toContainText('koken → kookte');
  await page.locator('#sentence-mode').selectOption('rule');
  await expect(panel).toBeHidden();
  await toggle.click();
  await expect(panel).toContainText('lezen → lees');
  await expect(panel).toContainText('Presens');
});

for (const connector of ['Dan', 'Daarna']) {
  test('Средний шаг рассказа: ' + connector, async ({ page, mockBackend }) => {
    const lesson = catalog.find(item => item.rule?.prompt.includes('___ aten we.'));
    expect(lesson, 'В каталоге должно быть задание про средний шаг рассказа').toBeDefined();
    await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
    await page.goto('/trainer-стабильный.html');
    await page.locator('#open-sentences').click();
    await page.locator('#sentence-mode').selectOption('rule');
    await expect(page.locator('#sentence-prompt')).toContainText('___ aten we.');
    const input = page.locator('#sentence-input');
    await input.fill('aten');
    await input.press('Enter');
    await expect(page.locator('#sentence-status')).toContainText('следующий шаг');
    await input.fill(connector);
    await input.press('Enter');
    await expect(page.locator('#sentence-status')).toHaveText('Верно!');
  });
}
test('Предложения открываются как основной режим и переключаются через меню', async ({ page, mockBackend }) => {
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: catalog }));
  await page.goto('/trainer-стабильный.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#mode-picker-title')).toHaveText('Выберите режим тренировки');
  await page.locator('#open-sentences').click();
  await expect(page.locator('main #sentences')).toBeVisible();
  await expect(page.locator('#mode-picker-screen')).toBeHidden();
  await expect(page.locator('#study-card')).toBeHidden();
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode="en-ru"]').click();
  await expect(page.locator('#study-card')).toBeVisible();
  await expect(page.locator('#sentences')).toBeHidden();
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode="sentences"]').click();
  await expect(page.locator('#sentence-course')).toBeEnabled();
  await expect(page.locator('#sentence-prompt')).not.toBeEmpty();
});
test('Письмо без карточек и повтор правила после ошибки', async ({ page, mockBackend }) => {
  const lesson = catalog.find(item => item.topic === 'Отделяемая приставка');
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer-стабильный.html');
  await page.locator('#open-sentences').click();
  await page.locator('#sentence-mode').selectOption('write');
  const input = page.locator('#sentence-input');
  const status = page.locator('#sentence-status');
  const action = page.locator('#sentence-action');
  await expect(page.locator('#sentence-bank button')).toHaveCount(0);
  await input.fill('Na het werk haalden we onze zoon op.');
  await action.click();
  await expect(status).toHaveText(lesson.write.hint);
  await input.fill('Na het werk haalden we mijn zoon op.');
  await action.click();
  await expect(status).toHaveText('Верно!');
  await page.locator('#sentence-mode').selectOption('rule');
  await input.fill('af');
  await action.click();
  await expect(status).toContainText('Ответ: op');
  await input.fill('op');
  await action.click();
  await action.click();
  await expect(page.locator('#sentence-progress')).toContainText('2 / 2');
  await expect(input).toHaveValue('');
  await input.fill('op');
  await action.click();
  await action.click();
  await expect(status).toContainText('пройдены');
});
for (const title of ['Sch3 • Een dag uit mijn leven', 'Sch4 • Wie was dat?', 'Mond4 • Helemaal zen', 'Mond4']) {
  test(title + ': обе стадии всех заданий', async ({ page, mockBackend }) => {
    test.setTimeout(90000);
    await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: catalog }));
    await page.goto('/trainer-стабильный.html');
    await page.addStyleTag({ content: '.hidden { display:none !important }' });
    await page.locator('#open-sentences').click();
    await page.locator('#sentence-course').selectOption(title);
    const tasks = catalog.filter(item => item.source === title);
    expect(tasks.length).toBeGreaterThanOrEqual(9);
    const action = page.locator('#sentence-action');
    for (const { build, write } of tasks) {
      await expect(page.locator('#sentence-prompt')).toHaveText(build.prompt);
      for (const token of build.answers[0].split(' ')) {
        await page.locator('#sentence-bank').getByRole('button', { name: token, exact: true }).first().click();
      }
      await action.click();
      await expect(page.locator('#sentence-status')).toHaveText('Верно!');
      await action.click();
      await expect(page.locator('#sentence-prompt')).toHaveText(write.prompt);
      await page.locator('#sentence-input').fill(write.answers.at(-1).replaceAll('’', "'"));
      await action.click();
      await expect(page.locator('#sentence-status')).toHaveText('Верно!');
      await action.click();
    }
    await expect(page.locator('#sentence-status')).toContainText('все конструкции пройдены');
  });
}

test('NL: собрать фразу и применить конструкцию без карточек', async ({ page, mockBackend }) => {
  const [lesson] = JSON.parse(readFileSync('Sentence_tasks_nl.json', 'utf8'));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer-стабильный.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('#open-sentences').click();
  await expect(page.locator('header #sentence-course')).toBeVisible();
  await expect(page.locator('#sentence-phrase')).toHaveText('Я работал дома.');
  await expect(page.locator('#sentence-hint')).toHaveText('Начни с Ik.');
  const firstWord = page.locator('#sentence-bank').getByRole('button', { name: 'werkte', exact: true });
  await firstWord.scrollIntoViewIfNeeded();
  const from = await firstWord.boundingBox();
  const to = await page.locator('#sentence-answer').boundingBox();
  await page.mouse.move(from.x + 3, from.y + 3);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + 20, { steps: 5 });
  const preview = page.locator('.sentence-drag-preview');
  await expect(preview).toHaveText('werkte');
  const floating = await preview.boundingBox();
  expect(floating.x).toBeCloseTo(to.x + 17, 0);
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(page.locator('#sentence-answer button:not(#sentence-speak)')).toHaveText('werkte');
  for (const word of ['Ik', 'thuis.']) {
    await page.locator('#sentence-bank').getByRole('button', { name: word, exact: true }).click();
  }
  const assembled = page.locator('#sentence-answer button:not(#sentence-speak)');
  await assembled.nth(1).dragTo(assembled.first());
  await expect(assembled).toHaveText(['Ik', 'werkte', 'thuis.']);
  const action = page.locator('#sentence-action');
  await action.click();
  await expect(page.locator('#sentence-status')).toHaveText('Верно!');
  await action.click();
  await page.locator('#sentence-input').fill('неверно');
  await action.click();
  await expect(page.locator('#sentence-status')).toHaveText(lesson.write.hint);
  await page.locator('#sentence-input').fill(lesson.write.answers[0]);
  await action.click();
  await action.click();
  await expect(page.locator('#sentence-status')).toContainText('все конструкции пройдены');
});

test('Старое название, пропуск и три попытки письменного ввода', async ({ page, mockBackend }) => {
  const task = { prompt: 'Я работал дома.', answers: ['Ik werkte thuis.'], hint: 'Прошедшее время.' };
  const lesson = { source: 'H6 • Artiesten in', build: task, write: task };
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer-стабильный.html');
  await page.locator('#open-sentences').click();
  await expect(page.locator('#sentence-course option:checked')).toHaveText('Mond4');
  const skip = page.getByRole('button', { name: '🤷 Не знаю', exact: true });
  const action = page.locator('#sentence-action');
  await skip.click();
  await expect(page.locator('#sentence-status')).toContainText(task.answers[0]);
  await action.click();
  await page.locator('#sentence-input').fill('Ik thuis');
  const words = page.locator('#sentence-feedback span');
  for (let attempt = 0; attempt < 3; attempt++) {
    await action.click();
    await expect(words).toHaveText(['ik', '___', 'thuis']);
    await expect(words.nth(1)).toHaveAttribute('style', /--err-text/);
    await expect(words.last()).toHaveAttribute('style', /--ok-text/);
  }
  await action.click();
  await expect(words).toHaveCount(0);
  await skip.click();
  await action.click();
  await expect(page.locator('#sentence-status')).toContainText('пройдены');
});
