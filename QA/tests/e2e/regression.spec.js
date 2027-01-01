import {seed,openApp} from './fixtures.js';
import { test, expect } from './fixtures.js';

test.describe('negative and regression scenarios', () => {
  test('пустой словарь показывает пустое состояние', async ({ page, mockBackend }) => {
    seed(page,'En_vocab_trainer',[]);
    await openApp(page,'/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('language_learning_trainer_preferences_v1') || '{}');
      localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({ ...saved, category: 'К повтору сейчас' }));
    });
    await openApp(page);
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#empty-state-view')).toBeVisible();
    await expect(page.locator('#empty-next-review-text')).toContainText('Нет карточек');
  });

  test('некорректный JSON/CSV не ломает интерфейс импорта', async ({ page, mockBackend }) => {
    await openApp(page,'/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await page.setInputFiles('#file-import', { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{ broken') });
    const status = page.locator('#import-status');
    await expect(status).toContainText('Ошибка импорта');
    const before = await page.locator('#table-body').innerText();
    await page.setInputFiles('#file-import', { name: 'broken.csv', mimeType: 'text/csv', buffer: Buffer.from('not,a,valid\n') });
    await expect(status).toContainText('Нужен JSON нового формата');
    await expect(page.locator('#table-body')).toHaveText(before, { useInnerText: true });
  });

  test('мобильный размер, обновление страницы и повторное открытие приложения', async ({ page, mockBackend }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page,'/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
    await openApp(page);
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
  });
});
