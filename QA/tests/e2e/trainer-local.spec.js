import { test, expect } from '@playwright/test';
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
  const picker = page.locator('#mode-picker-screen');
  await expect(picker).toHaveClass(/\bflex\b/);
  await page.locator('[data-picker-lang="nl"]').click();
  await expect(page.locator('#picker-label-en-ru')).toHaveText('NL → RU');
  await page.locator('[data-picker-mode="irregular"]').click();
  await expect(picker).toHaveClass(/\bhidden\b/);
  expect(errors).toEqual([]);
});
