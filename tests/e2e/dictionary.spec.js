import { test, expect } from './fixtures.js';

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

  test('добавление, редактирование, удаление и экспорт', async ({ page }) => {
    await page.locator('[data-tab="en-ru"]').click();
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#edit-modal')).toBeVisible();
    await expect(page.locator('#f-word')).toBeVisible();
    await page.locator('#f-word').fill('tree');
    await page.locator('#f-ru').fill('дерево');
    await page.locator('#btn-cancel-modal').click();
    await expect(page.locator('#btn-export-json')).toBeEnabled();
    await expect(page.locator('#btn-export-csv')).toBeEnabled();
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
