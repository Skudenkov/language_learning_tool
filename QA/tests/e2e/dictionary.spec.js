import { test, expect } from './fixtures.js';

function jsonFile(data) {
  return { name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) };
}

test.describe('dictionary UI/E2E', () => {
  test.beforeEach(async ({ page, mockBackend }) => {
    await page.goto('/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#tabs-bar')).toBeVisible();
  });

  test('вкладки слов, глаголов и предложений, поиск, фильтр и сортировка', async ({ page }) => {
    await expect(page.locator('#tabs-bar [data-tab]')).toHaveCount(7);
    await page.locator('#search-input').fill('apple');
    await expect(page.locator('#search-input')).toHaveValue('apple');
    await page.locator('#search-input').fill('');
    await expect(page.locator('#filter-select')).toBeVisible();
    await page.locator('#sort-select').selectOption('default');
    for (const tab of ['en-ru', 'nl-ru', 'fr-ru', 'irr-en', 'irr-nl', 'irr-fr', 'sentences-nl']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await expect(page.locator(`[data-tab="${tab}"]`)).toHaveClass(/is-active/);
    }
  });

  test('добавление, редактирование и удаление слова', async ({ page }) => {
    await page.locator('[data-tab="en-ru"]').click();
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#edit-modal')).toBeVisible();
    await expect(page.locator('#f-word')).toBeVisible();
    await page.locator('#f-word').fill('tree');
    await page.locator('#f-ru').fill('дерево');
    const save = page.locator('#edit-form button[type=submit]');
    await save.click();
    const row = page.locator('#table-body tr').filter({ hasText: 'tree' });
    await expect(row).toContainText('дерево');
    await row.locator('[data-action=edit]').click();
    await page.locator('#f-ru').fill('древо');
    await save.click();
    await expect(row).toContainText('древо');
    await row.locator('[data-action=delete]').click();
    await expect(row).toHaveCount(0);
    await expect(page.locator('#table-body tr')).toHaveCount(4);
  });

  test('урок 274 слов NL загружается из БД, его можно очистить, новые слова без урока', async ({ page }) => {
    const words = Array.from({ length: 274 }, (_, i) => ({
      id: 'nl-' + i, word: 'woord ' + i, ru: 'слово ' + i, lesson: '1 Mond (2.1)',
      fsrs: { recognition: { reps: i }, spelling: { reps: 2 } }
    }));
    let payload = { words };
    await page.route('**/Nl_vocab_trainer.json*', route => {
      if (route.request().method() === 'PUT') payload = route.request().postDataJSON();
      return route.fulfill({ json: payload });
    });
    await page.locator('#btn-pull-all').click();
    await expect(page.locator('#badge-nl-ru')).toHaveText('(274)');
    await page.locator('[data-tab="nl-ru"]').click();
    await expect(page.getByRole('cell', { name: '1 Mond (2.1)', exact: true })).toHaveCount(274);
    await page.locator('#btn-push-tab').click();
    await expect(page.locator('#conn-status')).toContainText('сохранён');
    expect(payload.words).toMatchObject(words);
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('#f-lesson')).toHaveValue('1 Mond (2.1)');
    await page.locator('#f-lesson').selectOption('');
    await page.locator('#edit-form button[type=submit]').click();
    await page.locator('#btn-push-tab').click();
    await expect(page.locator('#conn-status')).toContainText('сохранён');
    await page.locator('#btn-pull-all').click();
    await expect(page.locator('#conn-status')).toContainText('Загружено');
    await expect(page.locator('#dirty-indicator')).toBeHidden();
    await expect(page.getByRole('cell', { name: '1 Mond (2.1)', exact: true })).toHaveCount(273);
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#f-lesson')).toHaveValue('');
  });

  test('общий список из 24 уроков, перенос старых названий и выбор урока без заданий', async ({ page }) => {
    const titles = ['Mond', 'Schrif'].flatMap(track =>
      Array.from({ length: 12 }, (_, i) => `${i + 1} ${track} (2.1)`));
    await expect(page.locator('#conn-status')).toContainText('Загружено');
    await page.locator('[data-tab="nl-ru"]').click();
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('select#f-lesson option')).toHaveText(['Без урока', ...titles]);
    await page.locator('#f-lesson').selectOption('12 Schrif (2.1)');
    await page.locator('#edit-form button[type=submit]').click();
    await expect(page.locator('#table-body tr').first()).toContainText('12 Schrif (2.1)');

    await page.locator('[data-tab="sentences-nl"]').click();
    const sources = ['Scr3 · Een dag uit mijn leven', undefined, 'Scr4 · Wie was dat?',
      'M4 · Helemaal zen', 'M6 · Artiesten in beeld', 'Hoofdstuk 7 · De dag van een vrijwilliger'];
    const tasks = sources.map((source, i) => {
      const task = { prompt: 'Я читаю ' + i, answers: ['Ik lees.'], hint: '' };
      return { source, build: task, write: task, topic: 'Тема ' + i };
    });
    await page.setInputFiles('#file-import', jsonFile(tasks));
    await expect(page.locator('#filter-select option')).toHaveText([
      'Все уроки', '4 Mond (2.1)', '6 Mond (2.1)', '3 Schrif (2.1)', '4 Schrif (2.1)', 'Базовые конструкции'
    ]);
    await page.locator('#filter-select').selectOption('3 Schrif (2.1)');
    await expect(page.locator('#table-body tr')).toHaveText([/Тема 0/, /Тема 5/]);
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('select#f-source option')).toHaveText(['Базовые конструкции', ...titles]);
    await expect(page.locator('#f-source')).toHaveValue('3 Schrif (2.1)');
    await page.locator('#btn-edit-meta-names').click();
    await expect(page.locator('select#meta-edit-source option')).toHaveText(['Базовые конструкции', ...titles]);
    await page.locator('#meta-edit-source').selectOption('7 Mond (2.1)');
    await page.locator('#btn-save-meta-modal').click();
    await page.locator('#btn-cancel-modal').click();
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('#f-source')).toHaveValue('3 Schrif (2.1)');
    await page.locator('#f-source').selectOption('12 Mond (2.1)');
    await page.locator('#edit-form button[type=submit]').click();
    await expect(page.locator('#table-body tr')).toHaveText([/Тема 5/]);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('dict_table_utility_v2')).data['sentences-nl']);
    expect(saved.map(item => item.source)).toEqual([
      '12 Mond (2.1)', undefined, '4 Schrif (2.1)', '4 Mond (2.1)', '6 Mond (2.1)', '3 Schrif (2.1)'
    ]);
  });

  test('кнопка пополнения: чужой раздел и одни дубли не меняют вкладку', async ({ page }) => {
    await expect(page.locator('#conn-status')).toContainText('Загружено');
    await page.locator('[data-tab="en-ru"]').click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: /Пополнить JSON/ }).click()
    ]);
    await chooser.setFiles(jsonFile({ node: 'Fr_vocab_trainer', words: [{ word: 'arbre', ru: 'дерево' }] }));
    await expect(page.locator('#import-status')).toContainText('Ошибка');
    await page.setInputFiles('#file-append-json', jsonFile({ word: ' Apple ', ru: 'Яблоко' }));
    await expect(page.locator('#import-status')).toContainText('Добавлено: 0');
    await expect(page.locator('#dirty-indicator')).toBeHidden();
    await expect(page.locator('#total-count')).toHaveText('4');
  });

  test('пополнение слов и глаголов сохраняет записи и FSRS, пропускает повторы', async ({ page }) => {
    await expect(page.locator('#conn-status')).toContainText('Загружено');
    for (const tab of ['en-ru', 'nl-ru', 'fr-ru', 'irr-en', 'irr-nl', 'irr-fr']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      const readTab = () => page.evaluate(key => JSON.parse(localStorage.getItem('dict_table_utility_v2')).data[key], tab);
      const before = await readTab();
      const field = tab.startsWith('irr-') ? 'lemma' : 'word';
      const addition = { [field]: 'read', ru: 'читать', fsrs: { recognition: { reps: 4 } } };
      const items = [
        { ...before[0], ru: 'другой перевод', fsrs: { recognition: { reps: 20 } } },
        { [field]: before[0][field], ru: before[0].ru },
        addition, addition
      ];
      const file = jsonFile(field === 'lemma' ? { verbs: items } : { words: items });
      await page.setInputFiles('#file-append-json', file);
      await expect(page.locator('#total-count')).toHaveText(String(before.length + 1));
      await expect(page.locator('#import-status')).toContainText('Добавлено: 1');
      await expect(page.locator('#dirty-indicator')).toBeVisible();
      const after = await readTab();
      expect(after.slice(0, -1)).toEqual(before);
      expect(after.at(-1)).toMatchObject(addition);
      await page.setInputFiles('#file-append-json', file);
      await expect(page.locator('#import-status')).toContainText('Добавлено: 0');
      expect(await readTab()).toEqual(after);
    }
  });

  test('пополнение предложений проверяет весь файл, обычный импорт по-прежнему заменяет список', async ({ page }) => {
    await expect(page.locator('#conn-status')).toContainText('Загружено');
    await page.locator('[data-tab="sentences-nl"]').click();
    const task = { prompt: 'Я читаю.', answers: ['Ik lees.'], hint: '' };
    const first = { build: task, write: task };
    const second = { build: { prompt: 'Он читает.', answers: ['Hij leest.'], hint: '' }, write: task };
    await page.setInputFiles('#file-import', jsonFile([first]));
    await expect(page.locator('#total-count')).toHaveText('1');
    await page.setInputFiles('#file-append-json', jsonFile([second, { build: task }]));
    await expect(page.locator('#import-status')).toContainText('Ошибка');
    await expect(page.locator('#total-count')).toHaveText('1');
    await page.setInputFiles('#file-append-json', jsonFile([first, second]));
    await expect(page.locator('#import-status')).toContainText('Добавлено: 1');
    await expect(page.locator('#table-body tr')).toHaveText([/Я читаю/, /Он читает/]);
    await page.setInputFiles('#file-import', jsonFile([second]));
    await expect(page.locator('#table-body tr')).toHaveText([/Он читает/]);
  });

  test('локальный кэш и pull/push backend', async ({ page }) => {
    await page.locator('#search-input').fill('apple');
    await page.reload();
    await expect(page.locator('#search-input')).toHaveValue('');
    await page.locator('#btn-pull-all').click();
    await expect(page.locator('#conn-status')).toContainText(/Загружено|подключ|Firebase/i);
    await page.locator('#btn-push-tab').click();
    await expect(page.locator('#conn-status')).toContainText(/Сохранено|Firebase|ошибка/i);
  });
});
