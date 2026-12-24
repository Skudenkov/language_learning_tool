import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';

test.describe('интеграционный цикл словарь → тренажёр → FSRS → backend', () => {
  test('создать слово, экспортировать, открыть тренажёр и восстановить состояние', async ({ page, mockBackend }) => {
    await page.goto('/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('[data-tab="en-ru"]').click();
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#edit-modal')).toBeVisible();
    await page.locator('#f-word').fill('integration-word');
    await page.locator('#f-ru').fill('интеграционное слово');
    await page.locator('#edit-form button[type=submit]').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-json').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('En_vocab_trainer.json');
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    const record = exported.words.find(w => w.word === 'integration-word');
    expect(record).toMatchObject({ ru: 'интеграционное слово' });

    // A one-card backend makes the selected word deterministic across reloads.
    await page.route('**/En_vocab_trainer.json*', route => {
      if (route.request().method() === 'PATCH') {
        record.fsrs = route.request().postDataJSON()['words/0/fsrs'];
      }
      return route.fulfill({ json: { words: [record] } });
    });
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('[data-mode=ru-en]').click();
    await page.locator('#btn-close-drawer').click();
    await expect(page.locator('#prompt-main')).toHaveText(record.ru);
    const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes('En_vocab_trainer'));
    await page.locator('#choices-container').getByText('integration-word').click();
    await saved;
    expect(record.fsrs.recognition).toMatchObject({ reps: 1, lapses: 0 });
    expect(record.fsrs.spelling.reps).toBe(0);
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#empty-next-review-text')).toContainText('integration-word');
  });

  test('сохраняет настройки тренировки и восстанавливает их после reload', async ({ page, mockBackend }) => {
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await page.locator('#btn-toggle-fsrs-panel').click();
    await page.locator('#retention-slider').fill('95');
    await page.locator('#toggle-autoplay').uncheck();
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await page.locator('#btn-toggle-fsrs-panel').click();
    await expect(page.locator('#retention-slider')).toHaveValue('95');
    await expect(page.locator('#toggle-autoplay')).not.toBeChecked();
  });
});
