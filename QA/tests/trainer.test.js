import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test, expect, beforeEach, afterEach, vi } from 'vitest';

// Use the browser's classic script scope, without exposing private helpers in production.
const files = ['shared/shared', 'shared/fsrs', 'shared/nl-markup', 'shared/sentence-grammar-nl', 'core/utils', 'core/state',
  'core/settings', 'core/speech', 'core/phrases', 'core/reviews', 'modes/irregular', 'modes/irregular-context', 'modes/vocabulary', 'modes/context'];
const scripts = files.map(file => new vm.Script(readFileSync(new URL('../../js/' + file + '.js', import.meta.url), 'utf8'), { filename: file }));
let api;
beforeEach(() => {
  const scope = vm.createContext({
    console, syncFsrsMetricsToBackend: vi.fn(), goToNextCard: vi.fn(),
    setTimeout: (...args) => setTimeout(...args), clearTimeout: id => clearTimeout(id),
    setInterval: (...args) => setInterval(...args), clearInterval: id => clearInterval(id),
    Date: { now: () => Date.now() },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } }
  });
  scope.window = scope;
  for (const script of scripts) script.runInContext(scope);
  api = vm.runInContext(`({ state, window, getSentenceGrammar, getSentenceExplanation, getSentencePromptParts,
    buildVocabTask, getVerbFormSpecs, variantIndex, isCardDifficult, isCardDue, applyFsrsReviewToCard, applyFsrsReviewToVerbForm, loadTrainerPreferences,
    scheduleAdvanceAfterSpeech, clearAutoAdvance, speakText, getVerbFormKeyFromTenseSlot, resolvePronounChoice, buildMaskedPhraseAndAnswer,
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
  expect(nl.fields.map(f => f.expected)).toEqual(['komen', 'kwamen']);
  expect(nl.speechText).toBe('Wij komen. Wij kwamen');
});

test('NL forms agree with the subject and avoid a duplicate auxiliary', () => {
  api.state.lang = 'nl';
  const verb = { lemma: 'zeggen', auxiliary: ['hebben'], forms: {
    presIk: 'zeg', presU: 'zegt', presHij: 'zegt', presWij: 'zeggen',
    pastSg: 'zei', pastPl: 'zeiden', participle: 'heeft gezegd'
  } };
  for (const [group, subject, present, past, perfect] of [
    ['ik', 'Ik', 'zeg', 'zei', 'heb gezegd'], ['jij', 'U', 'zegt', 'zei', 'heeft gezegd'],
    ['hij', 'Hij', 'zegt', 'zei', 'heeft gezegd'], ['wij', 'Wij', 'zeggen', 'zeiden', 'hebben gezegd']
  ]) {
    api.state.nlPronounFilter = group;
    const task = api.buildIrregularFormsTask(verb);
    expect(task.fields.map(f => f.expected)).toEqual([present, perfect, past]);
    expect(task.speechText).toBe(`${subject} ${present}. ${subject} ${perfect}. ${subject} ${past}`);
  }
  api.state.nlPronounFilter = 'jij';
  const jij = api.buildIrregularFormsTask({ ...verb, forms: { ...verb.forms, presJij: 'zegt', presU: undefined } });
  expect(jij.speechText).toBe('Jij zegt. Jij hebt gezegd. Jij zei');
});

test('blocked storage, invalid JSON and missing keys preserve the fallback', () => {
  const { readStorage, writeStorage } = api.LanguageLearningShared;
  const denied = () => { throw Error('denied'); };
  for (const getItem of [denied, () => null, () => 'bad']) expect(readStorage('key', 42, { getItem })).toBe(42);
  expect(writeStorage('key', 42, { setItem: denied })).toBe(false);
});

afterEach(() => vi.useRealTimers());

test.each([[0, 4, 4], [2000, 3, 4], [3000, 3, 3], [5000, 2, 3], [6000, 2, 2]])(
  'ratings at %i ms: word %i, verb %i; independent tracks and sync', (ms, word, verb) => {
    vi.useFakeTimers();
    const card = { id: 'w' };
    const item = { id: 'v', fsrs: {} };
    api.state.promptShownAt = Date.now() - ms;
    expect(api.applyFsrsReviewToCard(card, true)).toBe(word);
    expect(api.applyFsrsReviewToVerbForm(item, 'v1', true, 'spelling', 'v')).toBe(verb);
    expect(card.fsrs.recognition.reps).toBe(1);
    expect(card.fsrs.spelling.reps).toBe(0);
    expect(item.fsrs.forms.v1.spelling.reps).toBe(1);
    expect(item.fsrs.forms.v1.recognition.reps).toBe(0);
    expect(api.window.syncFsrsMetricsToBackend).toHaveBeenCalledTimes(2);
  }
);

test('preferences ignore malformed fields and clamp retention before constructing a scheduler', () => {
  const saved = { lang: 'unknown', requestRetention: 3, autoplay: 'false', nlContextDifficulty: 'invalid' };
  api.window.localStorage = { getItem: () => JSON.stringify(saved) };
  api.loadTrainerPreferences();
  expect(api.state).toMatchObject({ lang: 'en', requestRetention: 0.97, autoplay: true, nlContextDifficulty: 'hard' });
  saved.requestRetention = 0;
  api.loadTrainerPreferences();
  expect(api.state.requestRetention).toBe(0.8);
});

test.each(['missing', 'throws', 'double event', 'silent', 'stuck'])('speech: %s yields one advance only', scenario => {
  vi.useFakeTimers();
  let utterance;
  if (scenario !== 'missing') api.window.speechSynthesis = {
    speaking: scenario === 'stuck', getVoices: () => [], cancel() {},
    speak(u) {
      if (scenario === 'throws') throw Error('unavailable');
      utterance = u;
    }
  };
  api.scheduleAdvanceAfterSpeech('Speak');
  if (scenario === 'double event') {
    utterance.onerror();
    utterance.onend();
  }
  vi.advanceTimersByTime(999);
  expect(api.window.goToNextCard).not.toHaveBeenCalled();
  vi.advanceTimersByTime(15000);
  expect(api.window.goToNextCard).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('missing saved voice falls back to NL; manual navigation cancels pending delay', () => {
  vi.useFakeTimers();
  api.state.selectedVoices.nl = 'removed';
  api.window.speechSynthesis = {
    getVoices: () => [{ lang: 'en-GB' }, { lang: 'nl-NL', name: 'NL' }], cancel() {}, speak() {}
  };
  expect(api.speakText('Hallo', 'nl').voice.name).toBe('NL');
  api.scheduleAdvanceAfterSpeech('');
  api.clearAutoAdvance();
  vi.advanceTimersByTime(2000);
  expect(api.window.goToNextCard).not.toHaveBeenCalled();
});

test('context gaps span formatted fragments and preserve the surrounding letters', () => {
  const mask = (text, word, segments) => api.maskVocabExample(text, word, segments).map(p => p.text).join('');
  expect(mask('', 'test')).toBe('______');
  expect(mask('word', '')).toBe('word');
  expect(mask('sword', 'word')).toBe('sword (______)');
  expect(mask('A word!', 'word', api.window.NlMarkup.parse('A {Subject:wo}rd!'))).toBe('A ______!');
});

test('NL practice ahead only includes future forms in order of due time', () => {
  api.state.lang = 'nl';
  const now = Date.now();
  api.state.nlContextForms = [20000, -1, 10000].map(offset => [{
    formKey: 'ott:ik', id: offset, verb: { fsrs: { forms: { 'ott:ik': {
      recognition: { reps: 1, status: 'review', due: now + offset }
    } } } }
  }]);
  expect(api.buildIrregularContextTasks().map(t => t.id)).toEqual([-1]);
  api.state.practiceAhead = true;
  expect(api.buildIrregularContextTasks().map(t => t.id)).toEqual([10000, 20000]);
});

test.each(['en', 'fr'])('%s: missing forms and empty auxiliary do not produce undefined speech', lang => {
  api.state.lang = lang;
  const task = api.buildIrregularFormsTask({ lemma: 'unknown' });
  expect(task.fields.map(f => f.expected)).toEqual(['', '', '']);
  expect(task.speechText).not.toContain('undefined');
});

test('missing collections are restored; corrupted examples are ignored', () => {
  const { state, window } = api;
  state.irregularByLang.en = null;
  state.vocabByLang.en = 'invalid';
  expect(api.buildIrregularVerbQueue()).toEqual([]);
  expect(api.buildVocabQueue()).toEqual([]);
  state.irregularByLang.en = [null, {}, { examples: [null, {}, { text: 'Read this.' }] }];
  expect(api.collectIrregularContextTasks()).toEqual([]);
  expect(window.syncFsrsMetricsToBackend).not.toHaveBeenCalled();
});

test('NL verb without perfectum and no pronoun data still has a safe spoken label', () => {
  api.state.lang = 'nl';
  api.state.nlPronounFilter = 'unknown';
  const task = api.buildIrregularFormsTask({ forms: { v1: 'zijn' }, hasPerfectum: false });
  expect(task.fields).toHaveLength(2);
  expect(task.pronounLabel).toBe('jij / je');
  expect(task.speechText).toBe('zijn');
});

test('sentence grammar: nullable Firebase arrays, invalid types, explicit instructions and hints', () => {
  for (const grammar of [[null, [], 'order'], ['OTT', 1, 'order'], ['OTT', [1], 'order'], ['OTT', [], null], ['', [], '']]) {
    expect(api.getSentenceGrammar({ grammar })).toBeNull();
  }
  expect(api.getSentenceGrammar({ grammar: ['', null, 'S + V'] })).toEqual(['', [], 'S + V']);
  expect(api.getSentenceGrammar({ grammar: ['', ['zijn'], ''] })).toEqual(['', ['zijn'], '']);
  expect(api.getSentencePromptParts({ instruction: 'Begin' })).toEqual(['', 'Begin']);
  expect(api.getSentenceExplanation({ hint: 'hint' })).toBe('hint');
  expect(api.getSentenceExplanation({})).toBe('');
});

test('legacy records: missing due dates are due, and difficulty is independent of spelling', () => {
  const recognition = { status: 'review', reps: 1, lapses: 1 };
  const card = { id: 'legacy', word: 'book', ru: 'книга', fsrs: { recognition, spelling: { status: 'new' } } };
  api.state.vocabByLang.en = [card, { ...card, id: 'other', fsrs: { recognition: { ...recognition } } }];
  expect(api.isCardDue(card)).toBe(true);
  expect(api.isCardDifficult(card)).toBe(true);
  expect(api.isCardDifficult(card, 'spelling')).toBe(false);
  expect(api.buildVocabQueue()).toHaveLength(2);
  api.state.category = 'Сложные (FSRS)';
  expect(api.getFilteredCards()).toHaveLength(2);
  api.state.practiceAhead = true;
  expect(api.buildVocabQueue()).toEqual([]);
  expect(api.buildVocabTask(card, 'context')).toMatchObject({ maskedParts: [{ text: '______' }], exampleRu: 'книга', speechText: 'book' });
});

test('absent markers, unknown languages and missing variants have safe defaults', () => {
  expect(api.getVerbFormSpecs('unknown')).toEqual(api.getVerbFormSpecs('en'));
  expect(api.getVerbFormKeyFromTenseSlot('')).toBe('ott:ik');
  expect(api.variantIndex([])).toBe(0);
  expect(api.resolvePronounChoice([null, 'solo'], '', 'pl')).toEqual({ text: 'solo', index: 0 });
  for (const maskMode of ['verb', 'aux', 'auto']) {
    expect(api.buildMaskedPhraseAndAnswer('Plain text', { maskMode })).toMatchObject({ answerText: 'Plain text', maskedText: 'Plain text' });
  }
  expect(api.buildMaskedPhraseAndAnswer('((He|They)) [[is|are]] here', { number: 'pl' }).plainText).toBe('They are here');
  expect(api.buildMaskedPhraseAndAnswer('[[come|came]]').answerText).toBe('come');
});

test('empty past and present paradigms: infer from base forms, ignore broken entries', () => {
  api.state.irregularByLang.en = [{ forms: { v1: 'go', v2: 'went', v3: 'gone' }, examples: [
    { text: 'I went home', tense: 'imperfectum' }, { text: 'I go home', tense: 'presens' },
    { text: 'I have gone home', tense: 'perfectum' }, { text: '[[go]]', brokenExample: true }
  ] }];
  expect(api.collectIrregularContextTasks().map(t => t.formKey)).toEqual(['v2', 'v1', 'v3']);
});

test('voice fallback ignores missing locales and handles broken cancellation', () => {
  const speak = vi.fn();
  api.window.speechSynthesis = { speak, getVoices: () => [ {}, { lang: 'fr-FR' } ], cancel() { throw Error('busy'); } };
  expect(api.speakText('Hallo', 'nl').lang).toBe('nl-BE');
  expect(api.speakText('hello', 'unknown').lang).toBe('en-US');
  api.window.speechSynthesis.getVoices = () => null;
  expect(api.speakText('bonjour', 'fr').lang).toBe('fr-FR');
  expect(speak).toHaveBeenCalledTimes(3);
});
