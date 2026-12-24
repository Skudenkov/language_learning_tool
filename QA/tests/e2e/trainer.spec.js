import { test, expect, vocab } from './fixtures.js';

test.describe('trainer UI/E2E', () => {
  test.beforeEach(async ({ page, mockBackend }) => {
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#btn-open-drawer')).toBeVisible();
  });

  test('запуск, языки и все режимы в меню', async ({ page }) => {
    await expect(page.locator('#mode-picker-screen')).toHaveCount(0);
    await expect(page.locator('#drawer-sec-dict')).toHaveCount(0);
    await page.locator('#btn-open-drawer').click();
    await expect(page.locator('#btn-open-settings')).toBeVisible();
    for (const lang of ['en', 'nl', 'fr']) await expect(page.locator(`#lang-switcher [data-lang="${lang}"]`)).toBeVisible();
    for (const mode of ['en-ru', 'ru-en', 'context', 'listen-write', 'dictation', 'spelling', 'irregular', 'sentences', 'irregular-context']) {
      await expect(page.locator(`#mode-switcher [data-mode="${mode}"]`)).toBeVisible();
    }
  });

  test('карточка, четыре варианта, ответы, дальше и не знаю', async ({ page }) => {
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
    await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('language_learning_trainer_preferences_v1') || '{}');
      localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({ ...saved, category: 'К повтору сейчас' }));
    });
    const future = { status: 'review', reps: 3, due: Date.now() + 86400000, lastReview: Date.now(), difficulty: 7, stability: 4 };
    const words = [vocab.words[0], { ...vocab.words[1], fsrs: { recognition: future } }];
    await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { words } }));
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#prompt-main')).toHaveText('apple');
    await expect(page.locator('#count-due')).toHaveText('1');
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await expect(page.locator('#category-list .is-active')).toContainText('К повтору сейчас');
    await page.locator('#btn-settings-back').click();
    await page.locator('#btn-dont-know').click();
    await page.locator('#btn-next').click();
    await expect(page.locator('#empty-state-view')).toBeVisible();
  });
});

test.describe('новый экран входа, настроек и cookie', () => {
  test('без авторизации открывается #auth-screen, настройки работают и FSRS свёрнут', async ({ page }) => {
    await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173') ? route.continue() : route.abort());
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });

    await expect(page.locator('#mode-picker-screen')).toHaveCount(0);
    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('#auth-lang-switcher button')).toHaveText(['🇺🇸 En', '🇳🇱 NL', '🇫🇷 Fr']);

    await page.locator('#btn-auth-open-settings').click();
    await expect(page.locator('#settings-screen')).toBeVisible();
    await expect(page.locator('#nlGrammarSetting')).toBeVisible();
    await expect(page.locator('#btn-toggle-fsrs-panel')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#fsrs-panel-body')).toBeHidden();

    await page.locator('#btn-toggle-fsrs-panel').click();
    await expect(page.locator('#btn-toggle-fsrs-panel')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#fsrs-panel-body')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-screen')).toBeHidden();
    await expect(page.locator('#auth-screen')).toBeVisible();
  });

  test('ошибка авторизации и сетевой сбой показывают #auth-error на #auth-screen', async ({ page }) => {
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith('http://127.0.0.1:4173')) return route.continue();
      if (url.includes('identitytoolkit.googleapis.com')) {
        return route.fulfill({ status: 403, json: { error: { message: 'INVALID_LOGIN_CREDENTIALS' } } });
      }
      return route.abort();
    });
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });

    await page.locator('#auth-email').fill('user@example.invalid');
    await page.locator('#auth-password').fill('wrong-pass');
    await page.locator('#btn-auth-submit').click();
    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('#auth-error')).toContainText('INVALID_LOGIN_CREDENTIALS');

    await page.evaluate(() => {
      localStorage.setItem('language_learning_trainer_preferences_v1', JSON.stringify({
        firebaseEmail: 'user@example.invalid',
        firebasePassword: 'secret'
      }));
    });
    await page.route(/identitytoolkit\.googleapis\.com/, route => route.abort());
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#auth-screen')).toBeVisible();
    await expect(page.locator('#auth-error')).toContainText('ошибка связи с БД');
  });

  test('успешный вход, cookie trainer_last_session и автооткрытие sentences', async ({ page, mockBackend }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('test_cleared_once')) {
        sessionStorage.setItem('test_cleared_once', '1');
        localStorage.removeItem('language_learning_trainer_preferences_v1');
      }
    });
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });

    await expect(page.locator('#auth-screen')).toBeVisible();
    await page.locator('[data-auth-lang="fr"]').click();
    await page.locator('#auth-email').fill('learner@example.invalid');
    await page.locator('#auth-password').fill('mock-backend-only');
    await page.locator('#btn-auth-submit').click();

    await expect(page.locator('#auth-screen')).toBeHidden();
    await expect(page.locator('#header-title')).toContainText('FR');

    const cookieStr = await page.evaluate(() => document.cookie);
    expect(cookieStr).toContain('trainer_last_session=');
    expect(cookieStr).not.toContain('mock-backend-only');
    expect(cookieStr).not.toContain('test-token');

    await page.locator('#btn-open-drawer').click();
    await page.locator('[data-mode="sentences"]').click();
    await expect(page.locator('main #sentences')).toBeVisible();

    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('main #sentences')).toBeVisible();

    // Битая cookie сбрасывается к en / en-ru независимо от localStorage
    await page.evaluate(() => {
      document.cookie = 'trainer_last_session=%7Bbroken; Path=/';
    });
    await page.reload();
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#header-title')).toContainText('EN');
  });

  test('адаптив 390x844 в светлой и тёмной темах без горизонтального переполнения', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173') ? route.continue() : route.abort());
    await page.goto('/trainer.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });

    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      const authOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(authOverflow).toBe(false);
      await page.locator('#btn-auth-open-settings').click();
      const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(settingsOverflow).toBe(false);
      await page.locator('#btn-settings-back').click();
    }
  });
});
