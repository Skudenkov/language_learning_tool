import { expect, nlVerbs, test } from './fixtures.js';

async function openNlVerbs(page, verbs, mode = 'irregular-context') {
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: { verbs } }));
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display: none !important; }' });
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-lang="nl"]').click();
  await page.locator(`[data-mode="${mode}"]`).click();
  await page.locator('#btn-close-drawer').click();
}

async function chooseSettings(page, ...selectors) {
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  for (const selector of selectors) await page.locator(selector).click();
  await page.locator('#btn-settings-back').click();
}

test('NL menu switches verb forms without duplicating the form label on the card', async ({ page, mockBackend }) => {
  await openNlVerbs(page, nlVerbs.verbs, 'irregular');
  await page.locator('#btn-open-drawer').click();
  const drawer = page.locator('#nav-drawer');
  const filter = drawer.locator('#nl-pronoun-filter');
  await filter.selectOption('jij');
  await expect(page.locator('#prompt-meta')).toHaveText('Новое (написание) · jij / je');
  await drawer.locator('#btn-open-settings').click();
  const settingsFilter = page.locator('#settings-screen #nl-pronoun-filter');
  await expect(settingsFilter).toHaveValue('jij');
  await settingsFilter.selectOption('wij');
  await page.locator('#btn-settings-back').click();
  await expect(page.locator('#prompt-meta')).toHaveText('Новое (написание) · wij / we');

  await page.locator('#btn-open-drawer').click();
  await expect(filter).toHaveValue('wij');
  await drawer.locator('[data-mode="irregular-context"]').click();
  await expect(filter).toBeHidden();
  const ik = drawer.locator('[data-context-person="ik"]');
  await ik.click();
  await expect(ik).toHaveAttribute('aria-pressed', 'true');
  await drawer.locator('[data-mode="en-ru"]').click();
  await expect(ik).toBeHidden();
  await expect(filter).toBeHidden();
});

test('NL spelling asks only for OTT and OVT when a verb has no perfectum', async ({ page, mockBackend }) => {
  const zullen = {
    id: 'zullen', lemma: '{IrregularVerb:zullen}', ru: 'вспомогательный глагол будущего времени',
    hasPerfectum: false,
    forms: { v1: 'zullen', presIk: 'zal', presJij: 'zult', presU: 'zult', presHij: 'zal',
      presWij: 'zullen', presZijPl: 'zullen', pastSg: 'zou', pastPl: 'zouden' }
  };
  await openNlVerbs(page, [zullen], 'irregular');
  await page.locator('#btn-open-drawer').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#nl-pronoun-filter').selectOption('wij');
  await page.locator('#btn-settings-back').click();

  await expect(page.locator('#irregular-inputs-grid input')).toHaveCount(2);
  await page.locator('#irr-input-ott').fill('zullen');
  await page.locator('#irr-input-ovt').fill('zouden');
  await page.locator('#btn-check-irregular').click();
  await expect(page.locator('#status-banner')).toHaveText('Все формы верны!');
});

test('NL context counts and schedules available forms, not individual examples', async ({ page, mockBackend }) => {
  const now = Date.now();
  await page.clock.setFixedTime(new Date(now));
  const review = { status: 'review', reps: 2, stability: 3, difficulty: 5, lastReview: now - 86400000 };
  const verb = {
    ...nlVerbs.verbs[0],
    examples: [
      { tense: 'ott', person: 'ik', nl: 'Ik [[kom]] vandaag.' },
      { tense: 'ott', person: 'ik', nl: 'Ik [[kom]] morgen.' },
      { tense: 'ott', person: 'jij/u', nl: 'Jij [[komt]] vandaag.' },
      { tense: 'ott', person: 'wij/jullie/zij', nl: 'Wij [[komen]] morgen.' },
      { tense: 'ott', person: 'hij/zij/het', nl: 'Hij [[komt]].', hasError: true },
      { tense: 'ovt', person: 'sg', nl: 'Ik [[kwam]] gisteren.' }
    ],
    fsrs: { forms: {
      'ott:jij_u': { recognition: { ...review, due: now - 1 } },
      'ott:wij_jullie_zij': { recognition: { ...review, due: now + 3600000 } }
    } }
  };
  await openNlVerbs(page, [verb]);
  const newCount = page.locator('#count-new');
  const dueCount = page.locator('#count-due');
  await expect(newCount).toHaveText('2');
  await expect(dueCount).toHaveText('1');

  await chooseSettings(page, '[data-tense-filter="ott"]');
  await expect(newCount).toHaveText('1');
  await expect(dueCount).toHaveText('1');

  const prompt = page.locator('#prompt-main');
  const answer = { Ik: 'kom', Jij: 'komt' };
  const answered = new Set();
  for (let i = 0; i < 2; i++) {
    const person = (await prompt.innerText()).split(' ')[0];
    expect(Object.keys(answer)).toContain(person);
    expect(answered.has(person)).toBe(false);
    answered.add(person);
    await page.locator('#choices-container').getByRole('button', { name: answer[person], exact: true }).click();
    await expect(newCount).toHaveText(answered.has('Ik') ? '0' : '1');
    await expect(dueCount).toHaveText(answered.has('Jij') ? '0' : '1');
    await page.locator('#btn-next').click();
  }
  await expect(page.locator('#empty-state-view')).toBeVisible();
  await page.locator('#btn-practice-ahead').click();
  await expect(prompt).toContainText('Wij ______ morgen.');
});

test('NL person selection distinguishes fixed subjects and resolves paired pronoun and verb choices', async ({ page, mockBackend }) => {
  const komen = { ...nlVerbs.verbs[0], examples: [
    { tense: 'ott', person: 'jij/u', nl: 'Jij [[komt]] thuis.' },
    { tense: 'ovt', person: 'pl', nl: '((Wij)) [[kwamen]] thuis.' },
    { tense: 'perfectum', person: 'all', nl: '((Ik)) {{ben}} thuis [[gekomen]].' }
  ] };
  const hebben = { id: 'hebben', lemma: 'hebben', forms: { presJij: 'hebt', presU: 'heeft' }, examples: [
    { tense: 'ott', person: 'jij/u', nl: '((Jij|U)) [[hebt|heeft]] tijd.' }
  ] };
  await openNlVerbs(page, [komen, hebben]);
  const prompt = page.locator('#prompt-main');
  const count = page.locator('#count-new');
  await chooseSettings(page, '[data-context-person="jij"]');
  await expect(count).toHaveText('2');
  await chooseSettings(page, '[data-context-person="u"]');
  await expect(count).toHaveText('1');
  await expect(prompt).toHaveText('U ______ tijd.');
  await page.locator('#choices-container').getByRole('button', { name: 'heeft', exact: true }).click();
  await expect(count).toHaveText('0');

  await chooseSettings(page, '[data-context-person="wij"]');
  await expect(count).toHaveText('1');
  await expect(prompt).toHaveText('Wij ______ thuis.');
  await chooseSettings(page, '[data-context-person="ik"]');
  await expect(prompt).toHaveText('Ik ______ thuis gekomen.');
  await chooseSettings(page, '[data-context-person="hij"]');
  await expect(page.locator('#empty-state-view')).toBeVisible();
  await chooseSettings(page, '[data-context-person="all"]');
  await expect(count).toHaveText('3');
});

test('NL easy uses other verbs in the matching form; hard restores spelling distractors', async ({ page, mockBackend }) => {
  const werken = { id: 'werken', lemma: 'werken', auxiliary: ['hebben'],
    forms: { presIk: 'werk', pastPl: 'werkten', participle: 'gewerkt' },
    distractors: ['werkk', 'werkteh', 'gewerrkt'],
    examples: [
      { tense: 'ott', person: 'ik', nl: 'Ik [[werk]] thuis.' },
      { tense: 'ovt', person: 'pl', nl: 'Wij [[werkten]] thuis.' },
      { tense: 'perfectum', person: 'all', nl: 'Ik {{heb}} thuis [[gewerkt]].' }
    ]
  };
  const others = [
    { lemma: 'lezen', forms: { presIk: 'lees', pastPl: 'lazen', participle: 'gelezen' } },
    { lemma: 'koken', forms: { presIk: 'kook', pastPl: 'kookten', participle: 'gekookt' } },
    { lemma: 'zingen', forms: { presIk: 'zing', pastPl: 'zongen', participle: 'gezongen' } }
  ].map(verb => ({ ...verb, id: verb.lemma, auxiliary: ['hebben'] }));
  await openNlVerbs(page, [werken, ...others]);

  const options = page.locator('#choices-container button');
  const expectChoices = async values => expect((await options.allTextContents()).sort()).toEqual([...values].sort());
  await chooseSettings(page, '[data-verb-difficulty="easy"]', '[data-tense-filter="ott"]');
  await expectChoices(['werk', 'lees', 'kook', 'zing']);
  await chooseSettings(page, '[data-tense-filter="ovt"]');
  await expectChoices(['werkten', 'lazen', 'kookten', 'zongen']);
  await chooseSettings(page, '[data-tense-filter="perfectum"]');
  await expect(page.locator('#prompt-main')).toHaveText('Ik heb thuis ______.');
  await expectChoices(['gewerkt', 'gelezen', 'gekookt', 'gezongen']);
  await chooseSettings(page, '[data-verb-difficulty="hard"]', '[data-tense-filter="ott"]');
  await expectChoices(['werk', ...werken.distractors]);
});
