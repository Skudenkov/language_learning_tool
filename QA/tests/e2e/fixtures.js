import {backend} from './backend-v2.js';
export {seed,login,openApp} from './backend-v2.js';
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
export const nlVerbs = { verbs: [{ id: 'nl1', lemma: 'komen', ru: 'приходить', auxiliary: ['zijn'], forms: { presIk: 'kom', presJij: 'komt', presU: 'komt', presWij: 'komen', presZijPl: 'komen', pastSg: 'kwam', pastPl: 'kwamen', participle: 'gekomen' }, examples: [{ nl: 'Ik [verb:kom] vandaag.', ru: 'Я прихожу сегодня.', tense: 'ott', slot: 'ik' }, { nl: 'Ik [aux#2:ben] [verb#1:gekomen].', ru: 'Я пришёл.', tense: 'perfectum', slot: 'perfectum' }], fsrs: { forms: {} } }] };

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
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const mock=await backend(page,{vocab,verbs,nlVerbs});
    await use(mock);
    expect(errors, 'Unhandled browser errors').toEqual([]);
  }
});

export { expect };

// Exercise the same-interface fallback on browsers that block popup creation.
export async function inlineWork(page,mode='mine',tab=''){
  await page.evaluate(()=>{window.open=()=>null;});
  await page.locator(mode==='review'?'#inbox':'#btn-work-mine').click();
  await page.locator('#work-fallback').click();
  if(tab)await page.locator('#work-inline').getByRole('button',{name:tab,exact:true}).click();
}
