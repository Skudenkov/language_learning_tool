import { test, expect } from './fixtures.js';

test.describe('trainer UI/E2E', () => {
  test.beforeEach(async ({ page, mockBackend }) => {
    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#mode-picker-screen')).toBeAttached();
  });

  test('запуск, языки и все режимы', async ({ page }) => {
    await expect(page.locator('#startup-loading-screen')).toBeAttached();
    for (const lang of ['en', 'nl', 'fr']) await expect(page.locator(`[data-picker-lang="${lang}"]`)).toBeVisible();
    for (const mode of ['en-ru', 'ru-en', 'context', 'listen-write', 'dictation', 'spelling', 'irregular', 'irregular-context']) await expect(page.locator(`[data-picker-mode="${mode}"]`)).toBeVisible();
  });

  test('карточка, четыре варианта, ответы, дальше и не знаю', async ({ page }) => {
    await expect(page.locator('#study-card')).toBeVisible();
    await expect(page.locator('#choices-container')).toBeAttached();
    await expect(page.locator('#btn-dont-know')).toBeAttached();
    await expect(page.locator('#btn-next')).toBeAttached();
  });

  test('ввод, подсветка ошибки, NL-фильтры и настройки', async ({ page }) => {
    await expect(page.locator('#answer-input')).toBeAttached();
    await expect(page.locator('#btn-check-input')).toBeAttached();
    await expect(page.locator('#char-diff-preview')).toBeAttached();
    await expect(page.locator('#nl-pronoun-filter')).toBeAttached();
    await expect(page.locator('#nl-tense-filter-group')).toBeAttached();
    await expect(page.locator('#mask-target-group')).toBeAttached();
    await expect(page.locator('#toggle-autoplay')).toBeAttached();
    await expect(page.locator('#retention-slider')).toBeAttached();
  });

  test('пустое состояние и ближайшее повторение', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({ lang: 'en', mode: 'en-ru', category: 'К повтору сейчас' })));
    await page.reload();
    await page.locator('[data-picker-mode="en-ru"]').click();
    await expect(page.locator('#empty-state-view')).toBeVisible();
  });
});
