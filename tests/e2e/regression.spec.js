import { test, expect } from './fixtures.js';

test.describe('negative and regression scenarios', () => {
  test('пустой словарь показывает пустое состояние', async ({ page, mockBackend }) => {
    await page.route('**/users/test-user/*_vocab_trainer.json*', async (route) => route.fulfill({ json: { words: [] } }));
    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.evaluate(() => localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({ category: 'К повтору сейчас' })));
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('[data-picker-mode="en-ru"]').click();
    await expect(page.locator('#empty-state-view')).toBeAttached();
  });

  test('некорректный JSON/CSV не ломает интерфейс импорта', async ({ page, mockBackend }) => {
    await page.goto('/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.setInputFiles('#file-import', { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ broken') });
    await expect(page.locator('#tabs-bar')).toBeVisible();
    await page.setInputFiles('#file-import', { name: 'broken.csv', mimeType: 'text/csv', buffer: Buffer.from('not,a,valid\n') });
    await expect(page.locator('#tabs-bar')).toBeVisible();
  });

  test('отсутствие голоса и повторное нажатие кнопок не вызывают падение', async ({ page, mockBackend }) => {
    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.evaluate(() => { Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }); });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-close-drawer').click();
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-close-drawer').click();
    await expect(page.locator('body')).toBeVisible();
  });

  test('мобильный размер, обновление страницы и повторное открытие приложения', async ({ page, mockBackend }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
  });
});
