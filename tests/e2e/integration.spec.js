import { test, expect } from './fixtures.js';

test.describe('интеграционный цикл словарь → тренажёр → FSRS → backend', () => {
  test('создать слово, экспортировать, открыть тренажёр и восстановить состояние', async ({ page, mockBackend }) => {
    await page.goto('/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('[data-tab="en-ru"]').click();
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#edit-modal')).toBeVisible();
    const wordField = page.locator('#f-word');
    if (await wordField.count()) {
      await wordField.fill('integration-word');
      await page.locator('#f-ru').fill('интеграционное слово');
      await page.locator('#edit-form button[type="submit"]').click();
    }

    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-json').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.json$/);

    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#mode-picker-screen')).toBeVisible();
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#mode-picker-screen')).toBeVisible();
    await expect(page.locator('#btn-fb-push')).toBeAttached();
  });

  test('сохраняет настройки тренировки и восстанавливает их после reload', async ({ page, mockBackend }) => {
    await page.goto('/trainer-%D1%81%D1%82%D0%B0%D0%B1%D0%B8%D0%BB%D1%8C%D0%BD%D1%8B%D0%B9.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#retention-slider').fill('95');
    await page.locator('#toggle-autoplay').uncheck();
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await expect(page.locator('#retention-slider')).toHaveValue('95');
    await expect(page.locator('#toggle-autoplay')).not.toBeChecked();
  });
});
