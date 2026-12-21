import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';

export const vocab = { words: [
  { id: 'w1', word: 'apple', ru: 'яблоко', category: 'Еда', example: 'I eat an apple.', exampleRu: 'Я ем яблоко.', fsrs: {} },
  { id: 'w2', word: 'book', ru: 'книга', category: 'Учёба', fsrs: {} },
  { id: 'w3', word: 'house', ru: 'дом', category: 'Дом', fsrs: {} },
  { id: 'w4', word: 'water', ru: 'вода', category: 'Еда', fsrs: {} }
] };

export const verbs = { verbs: [{ id: 'v1', lemma: 'go', ru: 'идти', forms: { v1: 'go', v2: 'went', v3: 'gone', pres3sg: 'goes' }, examples: [{ en: 'I [[go]] home.', ru: 'Я иду домой.', tense: 'present' }], fsrs: { forms: {} } }] };
export const nlVerbs = { verbs: [{ id: 'nl1', lemma: 'komen', ru: 'приходить', auxiliary: ['zijn'], forms: { presIk: 'kom', presJij: 'komt', presU: 'komt', presWij: 'komen', presZijPl: 'komen', pastSg: 'kwam', pastPl: 'kwamen', participle: 'gekomen' }, examples: [{ nl: 'Ik [[kom]] vandaag.', ru: 'Я прихожу сегодня.', tense: 'ott', slot: 'ik' }, { nl: 'Ik {{ben}} [[gekomen]].', ru: 'Я пришёл.', tense: 'perfectum', slot: 'perfectum' }], fsrs: { forms: {} } }] };

export async function collectCoverage(page) {
  const dir = process.env.QA_COVERAGE_DIR;
  if (!dir || page.url() === 'about:blank') return;
  const snapshots = await page.evaluate(() => window.coverageSnapshots());
  for (const json of snapshots) writeFileSync(dir + '/' + randomUUID() + '.json', json);
}

export const test = base.extend({
  coverageSnapshot: [async ({ context }, use) => {
    if (!process.env.QA_COVERAGE_DIR) return use();
    // pagehide runs synchronously. Keep just the counters across same-origin
    // reloads, without waiting on Playwright while a navigation is in flight.
    await context.addInitScript(() => {
      const key = 'qa-coverage';
      const previous = JSON.parse(sessionStorage.getItem(key) || '[]');
      sessionStorage.removeItem(key);
      window.coverageSnapshots = () => {
        const counters = {};
        for (const [file, { s, f, b }] of Object.entries(window.__coverage__ || {})) {
          counters[file] = { s, f, b };
        }
        return [...previous, JSON.stringify(counters)];
      };
      addEventListener('pagehide', () => sessionStorage.setItem(key, JSON.stringify(window.coverageSnapshots())));
    });
    await use();
    for (const page of context.pages()) await collectCoverage(page);
  }, { auto: true }],

  mockBackend: async ({ page }, use) => {
    await page.addInitScript(() => {
      const email = 'learner@example.invalid';
      const password = 'mock-backend-only';
      const settings = {
        dict_table_utility_v2: { email, password },
        language_learning_trainer_preferences_v1: { firebaseEmail: email, firebasePassword: password },
        'irreguliere-verba-connection': { email, password }
      };
      for (const [key, credentials] of Object.entries(settings)) {
        const saved = JSON.parse(localStorage.getItem(key) || '{}');
        localStorage.setItem(key, JSON.stringify({ ...credentials, ...saved }));
      }
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.includes('identitytoolkit.googleapis.com')) {
        await route.fulfill({ json: { idToken: 'test-token', localId: 'test-user', expiresIn: '3600' } }); return;
      }
      if (url.includes('firebaseio.com') || url.includes('firebasedatabase.app')) {
        if (url.includes('/Sentence_tasks_nl.json')) {
          await route.fulfill({ contentType: 'application/json', body: 'null', headers: { ETag: '"empty"' } });
          return;
        }
        const node = ['En_vocab_trainer', 'Nl_vocab_trainer', 'Fr_vocab_trainer', 'Irregular_verbs_en', 'Irregular_verbs_nl', 'Irregular_verbs_fr'].find((name) => url.includes(`/${name}.json`));
        const payload = node?.endsWith('_vocab_trainer') ? vocab : node === 'Irregular_verbs_nl' ? nlVerbs : node?.startsWith('Irregular_verbs_') ? verbs : { words: [] };
        await route.fulfill({ json: payload }); return;
      }
      if (url.startsWith('http://127.0.0.1:4173')) { await route.continue(); return; }
      await route.abort();
    });
    await use(page);
    expect(errors, 'Unhandled browser errors').toEqual([]);
  }
});

export { expect };
