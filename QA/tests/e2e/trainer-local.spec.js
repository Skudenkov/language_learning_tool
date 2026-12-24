import { test, expect } from './fixtures.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('локальный запуск тренажёра без сервера и доступа к сети', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => {
    if (request.url().startsWith('file:')) errors.push(request.url());
  });
  await page.route(/^https?:/, route => route.abort());
  await page.goto(pathToFileURL(resolve('trainer.html')).href);
  await expect(page.locator('#mode-picker-screen')).toHaveCount(0);
  const auth = page.locator('#auth-screen');
  await expect(auth).toBeVisible();
  await page.locator('[data-auth-lang="nl"]').click();
  await expect(page.locator('[data-auth-lang="nl"]')).toHaveClass(/\bis-active\b/);
  await page.locator('#btn-auth-open-settings').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#btn-settings-back').click();
  await expect(page.locator('#settings-screen')).toBeHidden();
  expect(errors).toEqual([]);
});
