import { readFile } from 'node:fs/promises';
import { test, expect, openApp,seed } from './fixtures.js';

test.describe('интеграционный цикл словарь → тренажёр → FSRS → backend', () => {
  test('создать слово, экспортировать, открыть тренажёр и восстановить состояние', async ({ page, mockBackend }) => {
    seed(page,'En_vocab_trainer',[]);
    await openApp(page,'/Dictionary%20app.html','teacher');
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
    const record = exported.entries.find(w => w.word === 'integration-word');
    expect(record.senses[0].ru).toEqual(['интеграционное слово']);

    expect(record).not.toHaveProperty('fsrs');
    await openApp(page,'/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('[data-mode=ru-en]').click();
    await page.locator('#btn-close-drawer').click();
    await expect(page.locator('#prompt-main')).toHaveText(record.senses[0].ru[0]);
    await page.locator('#choices-container').getByText('integration-word').click();
    await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
    const fsrs=await page.evaluate(()=>Account.repo.view('en').vocab[0].fsrs);
    expect(fsrs.recognition).toMatchObject({reps:1,lapses:0});
    expect(fsrs.spelling).toBeUndefined();
    await openApp(page);
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#empty-next-review-text')).toContainText('integration-word');
  });

  test('сохраняет настройки тренировки и восстанавливает их после reload', async ({ page, mockBackend }) => {
    await openApp(page,'/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await page.locator('#btn-toggle-fsrs-panel').click();
    await page.locator('#retention-slider').fill('95');
    await page.locator('#toggle-autoplay').uncheck();
    await expect.poll(()=>JSON.parse(mockBackend.dataset.users.learner.settings?.trainer?.value || '{}').autoplay).toBe(false);
    await openApp(page);
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await page.locator('#btn-toggle-fsrs-panel').click();
    await expect(page.locator('#retention-slider')).toHaveValue('95');
    await expect(page.locator('#toggle-autoplay')).not.toBeChecked();
  });
});
