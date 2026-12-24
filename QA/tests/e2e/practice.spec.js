import { test, expect, verbs, vocab } from './fixtures.js';

async function start(page, mode, lang = 'en') {
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await expect(page.locator('#btn-open-drawer')).toBeVisible();
  if (lang !== 'en' || mode !== 'en-ru') {
    await page.locator('#btn-open-drawer').click();
    if (lang !== 'en') await page.locator('#lang-switcher [data-lang="' + lang + '"]').click();
    await page.locator('#mode-switcher [data-mode="' + mode + '"]').click();
    await page.locator('#btn-close-drawer').click();
  }
}

test('Enter: ignore blanks, mark wrong and missing letters, clear feedback on next card', async ({ page, mockBackend }) => {
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { words: [{ ...vocab.words[0], fsrs: { spelling: { status: 'review', reps: 1, due: 1, stability: 3, difficulty: 5 } } }, vocab.words[1]] } }));
  await start(page, 'spelling');
  const input = page.locator('#answer-input');
  await input.fill('   ');
  await input.press('Enter');
  await expect(input).toBeEnabled();
  await input.fill('Ap<l');
  await input.press('Enter');
  await expect(input).toBeDisabled();
  await expect(page.locator('#status-banner')).toContainText('Неверно. Ожидалось: apple');
  const diff = page.locator('#char-diff-preview');
  await expect(diff.locator('span[title]')).toHaveText(['<', '·']);
  await expect(diff.locator('span[title]').first()).toHaveAttribute('title', 'Ожидалось: p');
  await expect(diff.locator('strong')).toHaveText('apple');
  await page.locator('#btn-next').click();
  await expect(diff).toBeHidden();
  await expect(diff).toBeEmpty();
});

test('dictation: correct answer advances only after speech ends and the delay expires', async ({ page, mockBackend }) => {
  const now = new Date('2026-01-01T10:00:00Z');
  await page.clock.install({ time: now });
  await page.addInitScript(() => {
    speechSynthesis.speak = utterance => { window.currentUtterance = utterance; };
  });
  await start(page, 'dictation');
  const input = page.locator('#answer-input');
  const word = await page.evaluate(() => window.currentUtterance.text);
  await page.clock.pauseAt(new Date(now.getTime() + 60000));
  await input.fill(word.toUpperCase());
  await input.press('Enter');
  await expect(page.locator('#status-banner')).toHaveText('Верно!');
  await page.evaluate(() => window.currentUtterance.onend());
  await page.clock.runFor(999);
  await expect(input).toBeDisabled();
  await page.clock.runFor(2);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('');
  expect(await page.evaluate(() => window.currentUtterance.text)).not.toBe(word);
});

test('future cards: earliest review first, practice ahead and return to all words', async ({ page, mockBackend }) => {
  const words = vocab.words.slice(0, 2).map((w, i) => ({ ...w, fsrs: {
    recognition: { status: 'review', reps: 2, due: Date.now() + (2-i)*600000, stability: 5, difficulty: 8+i }
  } }));
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { words } }));
  await start(page, 'en-ru');
  await expect(page.locator('#empty-next-review-text')).toContainText('10 мин (book)');
  await page.locator('#btn-practice-ahead').click();
  await expect(page.locator('#prompt-main')).toHaveText('book');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#category-list button').filter({ hasText: 'Сложные' }).click();
  await page.locator('#category-list button').filter({ hasText: 'Люди и качества' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-screen')).toBeHidden();
  await expect(page.locator('#empty-next-review-text')).toContainText('Нет карточек');
  await page.locator('#btn-show-all-words').click();
  await expect(page.locator('#empty-next-review-text')).toContainText('book');
});

test('EN: unmarked past tense becomes a gap, invalid examples skipped, answer reveals original', async ({ page, mockBackend }) => {
  const verb = { ...verbs.verbs[0], examples: [{ text: 'I went home.', ru: 'Я пошёл домой.' }, { text: 'No match.' }] };
  await page.route('**/Irregular_verbs_en.json*', route => route.fulfill({ json: { verbs: [verb] } }));
  await start(page, 'irregular-context');
  await expect(page.locator('#prompt-main')).toHaveText('I ______ home.');
  await page.locator('#choices-container [data-option="went"]').click();
  await expect(page.locator('#status-banner')).toContainText('Верно');
  await expect(page.locator('#prompt-main')).toHaveText('I went home.');
});

test('voice preference, pronoun filter and pronoun tab survive reload', async ({ page, mockBackend }) => {
  await page.addInitScript(() => {
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    speechSynthesis.getVoices = () => [{ lang: 'nl-NL', name: 'A' }, { lang: 'nl-BE', name: 'B' }, { lang: 'en-US', name: 'C' }];
    speechSynthesis.speak = u => { window.spoken = [u.text, u.voice.name]; };
  });
  await start(page, 'en-ru', 'nl');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  const select = page.locator('#voice-select');
  await expect(select).toHaveValue('B');
  await select.selectOption('A');
  await page.locator('#btn-settings-back').click();
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode=irregular]').click();
  await page.locator('[data-pronoun-tab=jij]').click();
  await page.locator('#btn-toggle-verb-dict').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#nl-pronoun-filter').selectOption('wij');
  await page.locator('#btn-settings-back').click();
  await start(page, 'irregular', 'nl');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-toggle-verb-dict').click();
  await expect(page.locator('[data-pronoun-tab=jij]')).toHaveClass(/is-active/);
  await page.locator('#btn-open-settings').click();
  await expect(select).toHaveValue('A');
  await expect(page.locator('#nl-pronoun-filter')).toHaveValue('wij');
});

test('EN: hint, speech and Enter validate all three forms and reveal the mistake', async ({ page, mockBackend }) => {
  await page.addInitScript(() => { speechSynthesis.speak = u => { window.spoken = u.text; }; });
  await start(page, 'irregular');
  await page.locator('#btn-toggle-en-hint').click();
  await expect(page.locator('#en-forms-hint-box strong')).toHaveText(['go', 'went', 'gone']);
  await page.locator('#btn-speak-3-forms').click();
  expect(await page.evaluate(() => window.spoken)).toBe('go, went, gone');
  await page.locator('#btn-toggle-en-hint').click();
  await expect(page.locator('#en-forms-hint-box')).toBeHidden();
  await page.locator('#irr-input-v1').fill('go');
  await page.locator('#irr-input-v2').fill('goed');
  await page.locator('#irr-input-v3').fill('gone');
  await page.locator('#irr-input-v3').press('Enter');
  await expect(page.locator('#status-banner')).toContainText('Есть ошибки');
  await expect(page.locator('#prompt-feedback-detail')).toContainText('went');
  await expect(page.locator('#irr-input-v2')).toBeDisabled();
});

test('verb dictionary: language and pronoun changes select the corresponding conjugation', async ({ page, mockBackend }) => {
  await page.route('**/Irregular_verbs_fr.json*', route => route.fulfill({ json: { verbs: [{
    id: 'fr', lemma: 'être', ru: 'быть', forms: { v1: 'être', v2: 'étais', v3: 'été', presJe: 'suis', presTu: 'es', presIl: 'est', presNous: 'sommes' }
  }] } }));
  await start(page, 'irregular');
  await page.locator('#btn-open-drawer').click();
  const cells = page.locator('#verb-pronoun-table-body td');
  for (const [lang, forms] of Object.entries({
    en: { he_she_it: 'goes', we_they: 'go', v2_past: 'went', v3_participle: 'gone' },
    fr: { inf_je: 'être (suis)', tu: 'es', il_elle_on: 'est', nous_vous_ils: 'sommes', participe_passe: 'été' },
    nl: { wij_jullie_zij: 'kwamen', hij_zij_het: 'kwam' }
  })) {
    await page.locator('#lang-switcher [data-lang="' + lang + '"]').click();
    for (const [tab, expected] of Object.entries(forms)) {
      await page.locator('[data-pronoun-tab="' + tab + '"]').click();
      await expect(cells.nth(lang === 'nl' ? 2 : 1).locator('div').first()).toHaveText(expected);
    }
  }
});

for (const [result, past] of [['wrong', 'kwam'], ['correct', 'kwamen']]) {
  test(`${result} NL past form: show results under inputs and accept the auxiliary prefix`, async ({ page, mockBackend }) => {
    await start(page, 'irregular', 'nl');
    await page.locator('#btn-open-drawer').click();
    await page.locator('#btn-open-settings').click();
    await page.locator('#nlGrammarHighlight').check();
    await page.locator('#nl-pronoun-filter').selectOption('wij');
    await page.locator('#btn-settings-back').click();
    const check = page.locator('#btn-check-irregular');
    const next = page.locator('#btn-next');
    await expect(next).toBeHidden();
    await expect(page.locator('#status-banner + #btn-check-irregular')).toBeVisible();
    await page.locator('#irr-input-ott').fill('komen');
    await page.locator('#irr-input-ovt').fill(past);
    await page.locator('#irr-input-participle').fill('zijn gekomen');
    const pending = page.waitForRequest(r => r.method() === 'PATCH' && r.url().includes('Irregular_verbs_nl'));
    await check.click();
    const correct = result === 'correct';
    await expect(page.locator('#status-banner')).toHaveText(correct ? 'Все формы верны!' : 'Есть ошибки в формах.');
    await expect(page.locator('#prompt-feedback-detail')).toBeHidden();
    await expect(page.locator('#irregular-inputs-grid input + [role=status] > *')).toHaveText([
      'komen', '✓ Верно',
      'zijn gekomen', '✓ Верно',
      'kwamen', correct ? '✓ Верно' : '✗ Неверно'
    ]);
    const present = page.locator('#irr-result-ott');
    const green = await present.locator('small').evaluate(el => getComputedStyle(el).color);
    await expect(present.locator('strong .nl-IrregularVerb')).toHaveCSS('color', green);
    await expect(present.locator('strong .nl-IrregularVerb')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    if (!correct) {
      await expect(page.locator('#irr-result-ovt .nl-IrregularVerb')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await expect(check).toBeHidden();
    if (correct) await expect(next).toBeHidden();
    else await next.click();
    await expect(check).toBeVisible();
    await expect(next).toBeHidden();
    await expect(page.locator('#irr-input-ovt')).toHaveValue('');
    await expect(page.locator('#irr-result-ovt')).toBeEmpty();
    const forms = (await pending).postDataJSON()['verbs/0/fsrs'].forms;
    expect(forms['ovt:sg'].spelling).toMatchObject({ reps: 0 });
    expect(forms['ovt:pl'].spelling).toMatchObject({ reps: 1, lapses: correct ? 0 : 1 });
    expect(forms['perfectum:perfectum'].spelling).toMatchObject({ reps: 1, lapses: 0 });
  });
}

test('listening and writing: no speech engine, reveal answer, reset and submit again', async ({ page, mockBackend }) => {
  await page.addInitScript(() => { delete Window.prototype.speechSynthesis; delete window.speechSynthesis; });
  await start(page, 'listen-write');
  const prompt = page.locator('#prompt-main');
  const first = await prompt.textContent();
  await page.locator('#btn-speak').click();
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#char-diff-preview strong')).toHaveText(first);
  await page.locator('#btn-dont-know').click();
  await expect(prompt).not.toHaveText(first);
  await page.locator('#answer-input').fill(await prompt.textContent());
  await page.locator('#btn-check-input').click();
  await expect(page.locator('#status-banner')).toHaveText('Верно!');
  await expect(page.locator('#answer-input')).toBeEnabled();
});

test('EN marked examples: wrong choice shows submitted and expected forms, next moves through queue', async ({ page, mockBackend }) => {
  const verb = { ...verbs.verbs[0], examples: [
    { text: 'I [[go]] home.', tense: 'present' }, { text: 'He [[went]] away.', tense: 'past' }
  ] };
  await page.route('**/Irregular_verbs_en.json*', route => route.fulfill({ json: { verbs: [verb] } }));
  await start(page, 'irregular-context');
  const prompt = page.locator('#prompt-main');
  const before = await prompt.innerText();
  const correct = before.includes('home') ? 'go' : 'went';
  await page.locator('[data-option=gone]').click();
  await expect(page.locator('#status-banner')).toContainText('Правильная форма: ' + correct);
  await expect(page.locator('#prompt-feedback-detail')).toContainText('Ваш ответ: gone');
  await page.locator('#btn-next').click();
  await expect(prompt).not.toHaveText(before);
  await page.locator('#btn-next').click();
  await expect(prompt).toContainText('______');
});

test('easy NL choices follow person, inversion, tense and auxiliary across filters', async ({ page, mockBackend }) => {
  const cases = [
    ['ik', 'ott', 'Ik [[kom]].', 'werk'],
    ['jij', 'ott', 'Jij [[komt]].', 'werkt'],
    ['jij', 'ott', '[[Kom]] jij?', 'werk'],
    ['u', 'ott', 'U [[komt]].', 'werkt'],
    ['hij', 'ott', 'Hij [[komt]].', 'werkt'],
    ['wij', 'ott', 'Wij [[komen]].', 'werken'],
    ['ik', 'ovt', 'Ik [[kwam]].', 'werkte'],
    ['wij', 'ovt', 'Wij [[kwamen]].', 'werkten'],
    ['ik', 'perfectum', 'Ik {{ben}} [[gekomen]].', 'vertrokken']
  ];
  await start(page, 'irregular-context', 'nl');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('[data-verb-difficulty=easy]').click();
  await page.locator('#btn-settings-back').click();
  for (const [person, tense, nl, expected] of cases) {
    await page.evaluate(({ person, tense, nl }) => {
      const current = state.irregularByLang.nl[0];
      current.examples = [{ nl, tense }];
      state.nlContextPerson = person;
      state.irregularByLang.nl = [current, { id: 'other', lemma: 'werken', auxiliary: ['hebben'],
        conjugation: { ott: { ik: 'werk', jij: 'werkt', u: 'werkt', hij_zij_het: 'werkt', wij_jullie_zij: 'werken' },
          imperfectum: { ik: 'werkte', wij_jullie_zij: 'werkten' } } }];
      rebuildQueueAndNext();
    }, { person, tense, nl });
    const answer = nl.match(/\[\[(.*?)\]\]/)[1];
    await expect(page.locator('#prompt-main')).toHaveText(nl.replace(/\[\[.*?\]\]/, '______').replace(/[{}]/g, ''));
    expect((await page.locator('#choices-container button').allTextContents()).sort()).toEqual([answer, expected].sort());
  }
});

test('reviewed verb queue: oldest due form first, skip rotates, hints do not reveal another item', async ({ page, mockBackend }) => {
  const items = ['swim', 'go'].map((lemma, i) => {
    const spelling = { status: 'review', reps: 2, due: 2 - i, stability: 5, difficulty: 4, lastReview: 1 };
    const forms = Object.fromEntries(['v1', 'v2', 'v3'].map(key => [key, { spelling }]));
    return { id: lemma, lemma, ru: i ? 'идти' : 'плыть', forms: i ? verbs.verbs[0].forms : { v1: 'swim', v2: 'swam', v3: 'swum' }, fsrs: { forms } };
  });
  await page.route('**/Irregular_verbs_en.json*', route => route.fulfill({ json: { verbs: items } }));
  await start(page, 'irregular');
  await expect(page.locator('#count-due')).toHaveText('2');
  await expect(page.locator('#prompt-main')).toContainText('go');
  await expect(page.locator('#prompt-meta')).toContainText('D: 4.0');
  await page.locator('#btn-toggle-en-hint').click();
  await page.locator('#btn-next').click();
  await expect(page.locator('#prompt-main')).toContainText('swim');
  await expect(page.locator('#en-forms-hint-box')).toBeHidden();
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#prompt-feedback-detail')).toContainText('swam');
});

test('menu drawer: switch directions, change language and restore vocabulary', async ({ page, mockBackend }) => {
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display:none !important }' });
  await page.locator('#btn-open-drawer').click();
  await page.locator('#lang-switcher [data-lang=nl]').click();
  await page.locator('[data-mode=ru-en]').click();
  await page.locator('#drawer-backdrop').dispatchEvent('click');
  const prompt = page.locator('#prompt-main');
  const translation = await prompt.innerText();
  const answer = vocab.words.find(w => w.ru === translation).word;
  await page.locator('[data-option="' + answer + '"]').click();
  await expect(page.locator('#status-banner')).toHaveText('Верно!');
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-mode=sentences]').click();
  await expect(page.locator('#sentences')).toBeVisible();
  await page.locator('#btn-open-drawer').click();
  await page.locator('#lang-switcher [data-lang=fr]').click();
  await expect(page.locator('#sentences')).toBeHidden();
  await expect(page.locator('[data-mode=en-ru]')).toHaveClass(/is-active/);
  await expect(prompt).not.toBeEmpty();
});

test('sparse legacy verb records render missing fields safely across all languages', async ({ page, mockBackend }) => {
  await page.route('**/Irregular_verbs_*.json*', route => route.fulfill({ json: { verbs: [{
    id: 'legacy', lemma: 'test', ru: 'пример', examples: [null, { error: true }, { text: '' }]
  }] } }));
  await start(page, 'irregular');
  await page.locator('#btn-open-drawer').click();
  for (const lang of ['en', 'fr', 'nl']) {
    await page.locator('#lang-switcher [data-lang=' + lang + ']').click();
    const tabs = page.locator('[data-pronoun-tab]');
    const count = await tabs.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click();
      await expect(page.locator('#verb-pronoun-table-body')).toContainText('—');
    }
    await expect(page.locator('#prompt-sub')).toHaveText('Введите нужные формы глагола');
    await expect(page.locator('#prompt-main')).not.toContainText('undefined');
  }
});

test('NL verb review: singular imperfectum and no perfectum update only the submitted tracks', async ({ page, mockBackend }) => {
  const item = { id: 'modal', lemma: 'kunnen', ru: 'мочь', hasPerfectum: false,
    forms: { presJij: 'kunt', pastSg: 'kon', pastPl: 'konden' } };
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: { verbs: [item] } }));
  await start(page, 'irregular', 'nl');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#nl-pronoun-filter').selectOption('jij');
  await page.locator('#btn-settings-back').click();
  await expect(page.locator('#irr-input-participle')).toHaveCount(0);
  await page.locator('#irr-input-ott').fill('kunt');
  await page.locator('#irr-input-ovt').fill('kon');
  const pending = page.waitForRequest(r => r.method() === 'PATCH');
  await page.locator('#irr-input-ovt').press('Enter');
  const forms = (await pending).postDataJSON()['verbs/0/fsrs'].forms;
  expect(forms['ovt:sg'].spelling.reps).toBe(1);
  expect(forms['ovt:pl'].spelling.reps).toBe(0);
  expect(forms['perfectum:perfectum']).toBeUndefined();
  await expect(page.locator('#prompt-feedback-detail')).toContainText('Нет формы Perfectum');
});

test('legacy FSRS cards display safe metrics even without last review, difficulty or stability', async ({ page, mockBackend }) => {
  const recognition = { status: 'review', reps: 2, due: 1 };
  const spelling = { ...recognition, lastReview: 1, stability: 4, difficulty: 6 };
  const words = [{ id: 'old', word: 'older', ru: 'старше', fsrs: { recognition, spelling } }];
  await page.route('**/En_vocab_trainer.json*', route => route.fulfill({ json: { words } }));
  await start(page, 'en-ru');
  await expect(page.locator('#prompt-meta')).toContainText('S: 0.0д · D: 5.0 · R: 100%');
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#status-banner')).toContainText('старше');
});
