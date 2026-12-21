import { test, expect } from './fixtures.js';
import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync('Sentence_tasks_nl.json', 'utf8'));

for (const width of [375, 1280]) {
  test(`Подсказка и правило не сдвигают задание (${width}px)`, async ({ page, mockBackend }) => {
    await page.setViewportSize({ width, height: 900 });
    const lesson = structuredClone(catalog[0]);
    const longRule = 'Если в начале стоит обстоятельство времени, за ним идёт личная форма глагола. '.repeat(30);
    lesson.build.explanation = lesson.write.explanation = longRule;
    await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
    await page.goto('/trainer.html');
    await page.locator('#open-sentences').click();

    const result = page.locator('#sentence-result');
    const help = result.locator('#sentence-help');
    const rule = result.locator('#sentence-explanation');
    const action = page.locator('#sentence-action');
    for (const stage of ['build', 'write']) {
      const answerId = stage === 'build' ? 'sentence-bank' : 'sentence-input';
      await expect(page.locator('#' + answerId)).toBeVisible();
      const layout = () => result.evaluate((el, answerId) => {
        const area = el.getBoundingClientRect();
        const answer = document.getElementById(answerId).getBoundingClientRect();
        const action = document.getElementById('sentence-action').getBoundingClientRect();
        return {
          resultHeight: area.height, resultTop: area.top + scrollY,
          answerBottom: answer.bottom + scrollY, actionTop: action.top + scrollY
        };
      }, answerId);
      const before = await layout();
      expect(before.resultHeight).toBeGreaterThan(0);
      expect(before.resultTop).toBeGreaterThanOrEqual(before.answerBottom);
      expect(before.actionTop).toBeGreaterThanOrEqual(before.resultTop + before.resultHeight);

      await page.locator('#sentence-help-toggle').click();
      await expect(help).toBeVisible();
      expect(await layout()).toEqual(before);
      await page.locator('#sentence-rule').click();
      await expect(rule).toBeVisible();
      await expect(help).toBeHidden();
      expect(await layout()).toEqual(before);
      expect(await result.evaluate(el => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      })).toBeGreaterThan(0);
      await page.locator('#sentence-rule').click();
      await expect(rule).toBeHidden();
      expect(await layout()).toEqual(before);
      if (stage === 'build') {
        await page.locator('#sentence-skip').click();
        await action.click();
      }
    }
  });
}

test('Правило не завершает задание и не стирает открытый ответ', async ({ page, mockBackend }) => {
  const lesson = catalog.find(item => item.build.answers[0] === 'Gisteren werkte ik.');
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  const rule = page.locator('#sentence-rule');
  const explanation = page.locator('#sentence-explanation');
  await rule.click();
  await expect(explanation).toContainText('IVS');
  await expect(explanation).toContainText('gewerkt');
  await expect(page.locator('#sentence-action')).toBeDisabled();
  await page.locator('#sentence-skip').click();
  await expect(explanation).toBeHidden();
  const status = page.locator('#sentence-status');
  await expect(status).toContainText('Gisteren werkte ik.');
  await rule.click();
  await expect(status).toBeHidden();
  await rule.click();
  await expect(status).toBeVisible();
  await expect(status).toContainText('Gisteren werkte ik.');
  await page.locator('#sentence-action').click();
  await rule.click();
  await expect(explanation).toContainText('Daarna');
});

test('Изменения из редактора предложений читаются тренажёром', async ({ page, mockBackend }) => {
  let lessons = [structuredClone(catalog[1])];
  lessons[0].build.extra = 'сохранить';
  await page.route('**/Sentence_tasks_nl.json*', route => {
    if (route.request().method() === 'PUT') lessons = route.request().postDataJSON();
    return route.fulfill({ json: lessons, headers: { ETag: '"example"' } });
  });
  await page.goto('/Dictionary%20app.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('[data-tab="sentences-nl"]').click();
  await page.locator('#table-body [data-action="edit"]').click();
  await expect(page.locator('#f-build-prompt')).toHaveValue('Вчера я работал.');
  await expect(page.locator('#f-build-instruction')).toHaveValue('Начни с Gisteren.');
  await expect(page.locator('#f-build-explanation')).toHaveValue(/IVS/);
  await page.locator('#f-build-explanation').fill('После Gisteren глагол стоит перед ik.');
  await page.locator('#f-build-instruction').fill('Начни с обстоятельства времени.');
  await page.locator('#edit-form button[type="submit"]').click();
  await page.locator('#btn-push-tab').click();
  await expect.poll(() => lessons[0].build.explanation).toBe('После Gisteren глагол стоит перед ik.');
  expect(lessons[0].build.extra).toBe('сохранить');
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  await expect(page.locator('#sentence-hint')).toHaveText('Начни с обстоятельства времени.');
  await page.locator('#sentence-rule').click();
  await expect(page.locator('#sentence-explanation')).toHaveText(lessons[0].build.explanation);
});

test('Подсказка разбирает текущее задание и закрывается при переходе', async ({ page, mockBackend }) => {
  const lesson = catalog[0];
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [lesson] }));
  await page.goto('/trainer.html');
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
    await page.goto('/trainer.html');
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
  await page.goto('/trainer.html');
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
  await page.goto('/trainer.html');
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
test('Уроки идут по учебнику, пустые недоступны, варианты названия объединены', async ({ page, mockBackend }) => {
  const tasks = ['Мой урок', '  ', 'Hoofdstuk 7 · De dag van een vrijwilliger', '4 Mond (2.1)', 'Scr3 · Een dag uit mijn leven', '3 Schrif (2.1)']
    .map((source, i) => ({ ...catalog[i], source }));
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: tasks }));
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  const course = page.locator('#sentence-course');
  const textbook = ['Mond', 'Schrif'].flatMap(type =>
    Array.from({ length: 12 }, (_, i) => `${i + 1} ${type} (2.1)`));
  await expect(course.locator('option')).toHaveText([...textbook, 'Мой урок', 'Базовые конструкции']);
  await expect(course.locator('option:enabled')).toHaveText(['4 Mond (2.1)', '3 Schrif (2.1)', 'Мой урок', 'Базовые конструкции']);
  await expect(course).toHaveValue('4 Mond (2.1)');
  await expect(page.locator('#sentence-progress')).toContainText('1 / 1');
  await course.selectOption('3 Schrif (2.1)');
  await expect(page.locator('#sentence-progress')).toContainText('1 / 3');
  for (const [title, index] of [['Мой урок', 0], ['Базовые конструкции', 1]]) {
    await course.selectOption(title);
    await expect(page.locator('#sentence-prompt')).toHaveText(tasks[index].build.prompt);
  }
});

test('Без доступных заданий тренировка не запускается', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  await expect(page.locator('#sentence-status')).toContainText('пока нет заданий');
  await expect(page.locator('#sentence-course')).toBeDisabled();
  await expect(page.locator('#sentence-mode')).toBeDisabled();
  await expect(page.locator('#sentence-action')).toBeHidden();
});

for (const title of ['3 Schrif (2.1)', '4 Schrif (2.1)', '4 Mond (2.1)', '6 Mond (2.1)']) {
  test(title + ': обе стадии всех заданий', async ({ page, mockBackend }) => {
    test.setTimeout(90000);
    await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: catalog }));
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display:none !important }' });
    await page.locator('#open-sentences').click();
    await page.locator('#sentence-course').selectOption(title);
    const tasks = catalog.filter(item => item.source === title);
    expect(tasks.length).toBeGreaterThanOrEqual(9);
    const action = page.locator('#sentence-action');
    for (const { build, write } of tasks) {
      await expect(page.locator('#sentence-prompt')).toHaveText([build.prompt, build.instruction].filter(Boolean).join(' '));
      for (const token of build.answers[0].split(' ')) {
        await page.locator('#sentence-bank').getByRole('button', { name: token, exact: true }).first().click();
      }
      await action.click();
      await expect(page.locator('#sentence-status')).toHaveText('Верно!');
      await action.click();
      await expect(page.locator('#sentence-prompt')).toHaveText([write.prompt, write.instruction].filter(Boolean).join(' '));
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
  await page.goto('/trainer.html');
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
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  await expect(page.locator('#sentence-course option:checked')).toHaveText('6 Mond (2.1)');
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

test('стрелки переставляют слова, сохраняют фокус и не выходят за границы ответа', async ({ page, mockBackend }) => {
  await page.route('**/Sentence_tasks_nl.json*', route => route.fulfill({ json: [catalog[0]] }));
  await page.goto('/trainer.html');
  await page.locator('#open-sentences').click();
  const bank = page.locator('#sentence-bank button');
  const answer = page.locator('#sentence-answer button:not(#sentence-speak)');
  await bank.first().click();
  await bank.first().click();
  const original = await answer.allTextContents();
  await answer.first().press('ArrowLeft');
  await expect(answer).toHaveText(original);
  await answer.first().press('ArrowRight');
  await expect(answer).toHaveText([original[1], original[0]]);
  await expect(answer.last()).toBeFocused();
  await answer.last().press('ArrowLeft');
  await expect(answer).toHaveText(original);
});
