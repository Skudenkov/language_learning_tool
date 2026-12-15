import { expect, nlVerbs, test } from './fixtures.js';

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
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({ json: { verbs: [verb] } }));
  await page.goto('/trainer.html');
  await page.addStyleTag({ content: '.hidden { display: none !important; }' });
  await page.locator('[data-picker-lang="nl"]').click();
  await page.locator('[data-picker-mode="irregular-context"]').click();
  const newCount = page.locator('#count-new');
  const dueCount = page.locator('#count-due');
  await expect(newCount).toHaveText('2');
  await expect(dueCount).toHaveText('1');

  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-tense-filter="ott"]').click();
  await page.locator('#btn-close-drawer').click();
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
