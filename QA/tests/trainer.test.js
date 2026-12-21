import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test, expect, beforeEach } from 'vitest';

// Use the browser's classic script scope, without exposing private helpers in production.
const files = ['shared/shared', 'shared/fsrs', 'shared/nl-markup', 'core/utils', 'core/state',
  'core/phrases', 'core/reviews', 'modes/irregular', 'modes/irregular-context', 'modes/vocabulary', 'modes/context'];
const scripts = files.map(file => new vm.Script(readFileSync(new URL('../../js/' + file + '.js', import.meta.url), 'utf8'), { filename: file }));
let api;
beforeEach(() => {
  const scope = vm.createContext({ console });
  scope.window = scope;
  for (const script of scripts) script.runInContext(scope);
  api = vm.runInContext(`({ state, getVerbFormKeyFromTenseSlot, resolvePronounChoice, buildMaskedPhraseAndAnswer,
    collectIrregularContextTasks, buildIrregularContextTasks, buildIrregularVerbQueue, buildIrregularFormsTask,
    getVerbAggregateDue, getEntityFsrsContour, getVerbFormFsrsContour, buildVocabQueue, getFilteredCards,
    isExampleBroken, getVerbFormLabel, maskVocabExample, LanguageLearningShared })`, scope);
});

test.each([
  ['nl', 'present', 'je', 'ott:jij_u'], ['nl', 'presens', 'hij / zij / het', 'ott:hij_zij_het'],
  ['nl', 'ott', 'jullie', 'ott:wij_jullie_zij'], ['nl', 'ott', 'unknown', 'ott:ik'],
  ['nl', 'imperfectum', 'we', 'ovt:pl'], ['nl', 'ovt', 'ik', 'ovt:sg'],
  ['nl', '', 'perfectum', 'perfectum:perfectum'], ['nl', '', 'ovt:pl', 'ovt:pl'],
  ['en', 'v2_past', '', 'v2'], ['fr', 'participe_passe', '', 'v3'], ['fr', 'v2', '', 'v2'],
  ['en', 'past', 'v3', 'v3'], ['en', 'participle', '', 'v3'], ['en', '', '', 'v1']
])('%s: tense %s, slot %s → %s', (lang, tense, slot, expected) => {
  expect(api.getVerbFormKeyFromTenseSlot(tense, slot, lang)).toBe(expected);
});

test('pronoun aliases, number fallbacks and missing options', () => {
  const choose = api.resolvePronounChoice;
  expect(choose(null)).toEqual({ text: '', index: -1 });
  expect(choose(['ik', 'jij / je'], 'JE')).toEqual({ text: 'jij / je', index: 1 });
  expect(choose(['one', 'many'], '', 'pl').text).toBe('many');
  expect(choose(['one', 'many'], '', 'sg').text).toBe('one');
  expect(choose(['we', 'ik'], '', 'sg').text).toBe('ik');
  expect(choose(['ik', 'we'], '', 'pl').text).toBe('we');
  expect(api.getVerbFormLabel('custom')).toBe('custom');
});

test.each([
  ['I {{have}} [[gone]]', 'auto', 'perfectum', 'I ______ gone', 'have'],
  ['I {{have}} [[gone]]', 'verb', 'perfectum', 'I have ______', 'gone'],
  ['I {{am}} here', 'verb', '', 'I ______ here', 'am'],
  ['I [[go]]', 'aux', '', 'I ______', 'go'],
  ['I {{am}} here', 'unknown', '', 'I ______ here', 'am'],
  ['I [[go]] and [[eat]]', 'auto', '', 'I ______ and ______', 'go eat']
])('mask %s (%s)', (text, maskMode, tense, maskedText, answerText) => {
  expect(api.buildMaskedPhraseAndAnswer(text, { maskMode, tense })).toMatchObject({ maskedText, answerText });
});

test('legacy forms: prefer tense-specific matches and keep future reviews ordered', () => {
  const { state, buildIrregularContextTasks } = api;
  const future = Date.now() + 60000;
  state.irregularByLang.en = [{
    id: 'g', forms: { presIk: 'go', presJij: 'goes', presWij: 'go', pastSg: 'went', pastPl: 'went', participle: 'gone' },
    conjugation: { perfectum: { first: 'have gone', empty: '' } },
    examples: [{ text: 'I went.', tense: 'imperfectum' }, { text: 'I have gone.', tense: 'perfectum' },
      { text: 'She goes.', tense: 'presens' }, { text: 'I go.', hasError: true }, { text: 'Some gold.' }, null],
    fsrs: { forms: { v2: { recognition: { status: 'review', due: future + 500 } }, v3: { recognition: { status: 'review', due: future } } } }
  }];
  expect(buildIrregularContextTasks().map(t => [t.answer, t.formKey, t.isPriority, t.maskedSentence])).toEqual([
    ['goes', 'v1', true, 'She ______.'], ['gone', 'v3', false, 'I have ______.'], ['went', 'v2', false, 'I ______.']
  ]);
  for (const key of ['hasError', 'brokenExample', 'isError', 'error']) expect(api.isExampleBroken({ [key]: true })).toBe(true);
});

test('NL: explicit person filters disambiguate fixed subjects, inversion and slots', () => {
  const { state, collectIrregularContextTasks } = api;
  state.lang = 'nl';
  const examples = [['Vandaag [[kom]] ik.', 'ik'], ['[[Kom]] je?', 'jij'], ['Sam [[komt]].', 'hij'],
    ['Ze [[komen]].', 'pl'], ['U [[komt]].', 'u'], ['Zij [[komt]].', 'sg'], ['Sam [[komt]].', 'jij/u']];
  state.irregularByLang.nl = [{ id: 'k', lemma: 'komen', examples: examples.map(([nl, slot]) => ({ nl, slot, tense: 'ott' })) }];
  for (const [person, indices] of Object.entries({ ik: [0], jij: [1], hij: [2, 5], wij: [3], u: [4] })) {
    state.nlContextPerson = person;
    expect(collectIrregularContextTasks().map(t => t.exampleIndex)).toEqual(indices);
  }
});

test('FSRS: incomplete contours initialized independently; missing perfectum is not due', () => {
  const { getVerbFormFsrsContour, getEntityFsrsContour, getVerbAggregateDue } = api;
  const v = { hasPerfectum: false, fsrs: { forms: { 'ott:ik': {} } } };
  expect(getVerbFormFsrsContour(v, '', 'spelling', 'nl', 100).due).toBe(100);
  expect(getVerbFormFsrsContour(null, 'v1').status).toBe('new');
  expect(getEntityFsrsContour(null).status).toBe('new');
  expect(getVerbAggregateDue(v, 'recognition', 'nl', 100).hasNew).toBe(true);
  expect(Object.keys(v.fsrs.forms)).toHaveLength(6);
  for (const item of Object.values(v.fsrs.forms)) item.recognition = { status: 'review', reps: 2, due: 200 };
  expect(getVerbAggregateDue(v, 'recognition', 'nl', 100)).toEqual({ hasNew: false, earliestDue: 200, isDueNow: false });
});

test('review queues sort due verbs and cards, defer future verbs until nothing is due', () => {
  const { state, buildIrregularVerbQueue, buildVocabQueue, getFilteredCards } = api;
  const future = Date.now() + 60000;
  const records = [future + 10, 4, future, 1].map((due, id) => {
    const recognition = { due, status: 'review', reps: 1, difficulty: 6 + id };
    const forms = Object.fromEntries(['v1', 'v2', 'v3'].map(key => [key, { recognition }]));
    return { id, fsrs: { forms, recognition } };
  });
  state.irregularByLang.en = state.vocabByLang.en = records;
  expect(buildIrregularVerbQueue('recognition').map(v => v.id)).toEqual([3, 1]);
  expect(buildVocabQueue().map(v => v.id)).toEqual([3, 1]);
  state.category = 'Сложные (FSRS)';
  expect(getFilteredCards().map(v => v.id)).toEqual([3, 2, 1]);
  state.irregularByLang.en = [records[0], records[2]];
  expect(buildIrregularVerbQueue('recognition').map(v => v.id)).toEqual([2, 0]);
});

test('FR and NL forms keep language-specific labels, plural and optional perfectum', () => {
  api.state.lang = 'fr';
  const fr = api.buildIrregularFormsTask({ forms: { v1: 'être', v2: 'étais', v3: 'été' } });
  expect(fr.fields.map(f => f.expected)).toEqual(['être', 'étais', 'été']);
  api.state.lang = 'nl';
  api.state.nlPronounFilter = 'zij_pl';
  const nl = api.buildIrregularFormsTask({ hasPerfectum: false, auxiliary: 'zijn', forms: { presZijPl: 'komen', pastPl: 'kwamen' } });
  expect(nl.fields.map(f => f.expected)).toEqual(['komen', ['kwamen']]);
});

test('blocked storage, invalid JSON and missing keys preserve the fallback', () => {
  const { readStorage, writeStorage } = api.LanguageLearningShared;
  const denied = () => { throw Error('denied'); };
  for (const getItem of [denied, () => null, () => 'bad']) expect(readStorage('key', 42, { getItem })).toBe(42);
  expect(writeStorage('key', 42, { setItem: denied })).toBe(false);
});
