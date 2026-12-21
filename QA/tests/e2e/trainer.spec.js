import { test, expect, vocab } from './fixtures.js';

test.describe('trainer UI/E2E', () => {
  test.beforeEach(async ({ page, mockBackend }) => {
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#mode-picker-screen')).toBeAttached();
  });

  test('запуск, языки и все режимы', async ({ page }) => {
    await expect(page.locator('#startup-loading-screen')).toBeAttached();
    for (const lang of ['en', 'nl', 'fr']) await expect(page.locator(`[data-picker-lang="${lang}"]`)).toBeVisible();
    for (const mode of ['en-ru', 'ru-en', 'context', 'listen-write', 'dictation', 'spelling', 'irregular', 'irregular-context']) await expect(page.locator(`[data-picker-mode="${mode}"]`)).toBeVisible();
  });

  test('карточка, четыре варианта, ответы, дальше и не знаю', async ({ page }) => {
    await page.locator('[data-picker-mode=en-ru]').click();
    const prompt = page.locator('#prompt-main');
    const first = await prompt.innerText();
    const answer = vocab.words.find(card => card.word === first).ru;
    const choices = page.locator('#choices-container button');
    await expect(choices).toHaveCount(4);
    await choices.filter({ hasNotText: answer }).first().click();
    await expect(page.locator('#choices-container .is-correct')).toHaveText(answer);
    await expect(page.locator('#choices-container .is-wrong')).toHaveCount(1);
    await expect(page.locator('#choices-container button:disabled')).toHaveCount(4);
    await page.locator('#btn-next').click();
    await expect(prompt).not.toHaveText(first);
    await page.locator('#btn-dont-know').click();
    await expect(page.locator('#choices-container .is-correct')).toHaveCount(1);
  });

  test('после перезагрузки фильтр повторений оставляет новые слова и исключает будущие', async ({ page }) => {
    await page.evaluate(() => localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({ lang: 'en', mode: 'en-ru', category: 'К повтору сейчас' })));
    const future = { status: 'review', reps: 3, due: Date.now() + 86400000, lastReview: Date.now(), difficulty: 7, stability: 4 };
    const words = [vocab.words[0], { ...vocab.words[1], fsrs: { recognition: future } }];
    await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { words } }));
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.locator('[data-picker-mode="en-ru"]').click();
    await expect(page.locator('#prompt-main')).toHaveText('apple');
    await expect(page.locator('#count-due')).toHaveText('1');
    await page.locator('#btn-open-drawer').click();
    await expect(page.locator('#category-list .is-active')).toContainText('К повтору сейчас');
    await page.locator('#btn-toggle-dict').click();
    await expect(page.locator('#dictionary-list')).toContainText('S:4.0д D:7.0');
    await page.locator('#btn-close-drawer').click();
    await page.locator('#btn-dont-know').click();
    await page.locator('#btn-next').click();
    await expect(page.locator('#empty-state-view')).toBeVisible();
  });
});
