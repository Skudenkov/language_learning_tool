import { expect, it } from 'vitest';
import { audit, inspect, plan } from '../../scripts/migrate-multi-user.mjs';

const review = { status: 'review', due: 80, lastReview: 50, reps: 3, lapses: 1, stability: 4, difficulty: 5 };
const word = { word: 'cat', ru: ['кот', 'кошка'], example: 'A cat.', exampleRu: 'Кот.' };
const publish = src => ({
  sourceKey: src.sourceKey, sourceHash: src.sourceHash, ownerUid: src.ownerUid || 'alice',
  action: 'publish', moderatorConfirmed: true, reason: 'checked'
});

it('inventories sparse wrappers, duplicate IDs and repeated anonymous rows without losing provenance', () => {
  const tree = {
    En_vocab_trainer: { cards: { cat: word, meta: {}, updatedAt: 1, deleted: null } },
    Fr_vocab_trainer: { words: null }, Irregular_verbs_en: [],
    users: { bob: { En_vocab_trainer: [{ ...word, id: 'cat' }, null, word, word] } }
  };
  const { inventory, sources } = inspect(tree);
  expect(inventory.En_vocab_trainer).toEqual({ state: 'present', count: 1, holes: 1 });
  expect(inventory.Fr_vocab_trainer.state).toBe('empty');
  expect(inventory.Irregular_verbs_en.state).toBe('empty');
  expect(inventory.Nl_vocab_trainer.state).toBe('missing');
  expect(sources[0]).toMatchObject({ entityId: 'cat', path: 'En_vocab_trainer/cards/cat', ownerUid: null });
  expect(sources.slice(1).map(s => s.order)).toEqual([0, 1, 2]);
  expect(new Set(sources.map(s => s.entityId)).size).toBe(4);
  expect(new Set(sources.map(s => s.sourceKey)).size).toBe(4);
  expect(sources[2].sourceHash).toBe(sources[3].sourceHash);
  expect(() => inspect({ En_vocab_trainer: 'broken' })).toThrow('Неизвестный формат: En_vocab_trainer');
  expect(() => inspect({ En_vocab_trainer: [false] })).toThrow('Неизвестная запись: En_vocab_trainer/0');
});

function merged() {
  const tree = { En_vocab_trainer: [
    { ...word, id: 'cat', flagged: true, fsrs: { recognition: review } },
    { ...word, flagged: false, fsrs: { recognition: { ...review, lastReview: 60, reps: 1 }, spelling: review } },
    { word: 'hold', legacyNote: 'check' }
  ] };
  const manifest = inspect(tree);
  const choices = manifest.sources.map(publish);
  Object.assign(choices[1], { action: 'merge', entityId: 'cat', targets: {} });
  choices[2].action = 'hold';
  return { tree, manifest, choices, ...plan(tree, manifest, choices) };
}

it('merges identical records deterministically, keeping the newest review and either positive flag', () => {
  const { tree, manifest, choices, dataset, mapping, conflicts, report } = merged();
  expect(conflicts).toEqual([]);
  expect(report.counts['en/vocab/root/alice']).toEqual({ input: 3, publish: 1, merge: 1, hold: 1, draft: 0 });
  expect(mapping[2].archivedFields).toEqual(['legacyNote']);
  expect(mapping[1].senses).toEqual(mapping[0].senses);
  expect(mapping[1].targets.recognition).toBe('sense:' + mapping[0].senses[0] + ':recognition');
  expect(mapping[1].targets.spelling).toBe('form:' + mapping[0].forms[0] + ':spelling');
  expect(Object.keys(dataset.languages.en.catalog.lexemes)).toEqual(['cat']);
  const user = dataset.users.alice;
  expect(user.flags.en.cat.value).toBe(true);
  expect(user.learning.progress.en[mapping[0].targets.recognition]).toMatchObject({
    lastReview: 60, reps: 1, legacySnapshot: true, rev: 0, aliasRev: 0
  });
  expect(audit(tree, dataset, mapping)['alice/en']).toEqual({ flags: 1, seeds: 2, skills: { recognition: 1, spelling: 1 } });
  expect(plan(tree, manifest, choices.reverse()).dataset).toEqual(dataset);
});

it.each([
  ['Изменён источник', ({ tree }) => tree.En_vocab_trainer[2].word = 'changed'],
  ['Личные поля', ({ dataset }) => dataset.languages.en.catalog.lexemes.cat.flagged = true],
  ['Перевод', ({ dataset, mapping }) => dataset.languages.en.catalog.lexemes.cat.senses[mapping[0].senses[0]].ru = ['пёс']],
  ['Пример', ({ dataset, mapping }) => dataset.languages.en.catalog.sentences[mapping[0].sentences[0]].ru = 'Пёс.'],
  ['Неизвестная цель', ({ mapping }) => mapping[0].targets.recognition = 'missing'],
  ['Сверка FSRS', ({ dataset, mapping }) => dataset.users.alice.learning.progress.en[mapping[0].targets.recognition].reps++],
  ['Лишняя проекция', ({ dataset }) => dataset.users.alice.learning.progress.en.extra = review],
  ['Сверка флагов', ({ dataset }) => dataset.users.alice.flags.en.cat.value = false],
  ['Потеря личных данных', ({ dataset }) => delete dataset.users.alice.flags]
])('audit detects corruption: %s', (message, corrupt) => {
  const result = merged();
  corrupt(result);
  expect(() => audit(result.tree, result.dataset, result.mapping)).toThrow(message);
});

it('keeps unassigned NL verbs private, maps grouped forms and preserves sentence stages', () => {
  const tree = { users: { bob: {
    Irregular_verbs_nl: { verbs: [{ id: 'go', lemma: 'gaan', translation: 'идти',
      forms: { pastSg: 'ging', pastPl: ['gingen'] }, examples: [null, { text: '' }, { nl: 'Ik ging.', ru: 'Я шёл.' }],
      fsrs: { recognition: review, forms: { 'ovt:sg': { spelling: review } } } }] },
    Sentence_tasks_nl: [{ build: { prompt: 'Мы идём', answers: ['Wij gaan.'] }, write: { prompt: 'Я иду', answers: ['Ik ga.'] } }]
  } } };
  const manifest = inspect(tree);
  const choices = manifest.sources.map(publish);
  choices[0].lessonPending = true;
  expect(plan(tree, manifest, choices).conflicts[0].reason).toContain('личный черновик');
  choices[0].action = 'draft';
  const { conflicts, dataset, mapping } = plan(tree, manifest, choices);
  expect(conflicts).toEqual([]);
  expect(dataset.languages.nl.catalog.lexemes).toBeUndefined();
  const lex = dataset.users.bob.drafts.nl.go.proposed.lexemes.go;
  expect(lex.senses[mapping[0].senses[0]].lessonPending).toBe(true);
  expect(mapping[0].targets).toEqual({
    recognition: 'lex:go:recognition', 'ovt:sg/spelling': 'form:' + lex.grammar.slots.pastSg[0] + ':spelling'
  });
  expect(audit(tree, dataset, mapping)['bob/nl'].seeds).toBe(2);
  dataset.languages.nl.catalog.tasks[mapping[1].entityId].stages.write.answers = ['Anders.'];
  expect(() => audit(tree, dataset, mapping)).toThrow('Потеря поля');
});

it.each([
  [{ reason: ' ' }, 'актуальное решение'],
  [{ sourceHash: 'old' }, 'актуальное решение'],
  [{ action: 'skip' }, 'Выберите действие'],
  [{ ownerUid: null }, 'Неизвестный владелец'],
  [{ moderatorConfirmed: false }, 'Не подтверждено'],
  [{ entityId: 'a/b' }, 'Некорректный ID'],
  [{ action: 'merge', entityId: 'cat', targets: {} }, 'идентичная запись']
])('reports invalid decisions against their source: %s', (change, message) => {
  const tree = { En_vocab_trainer: [word] };
  const manifest = inspect(tree);
  const decision = { ...publish(manifest.sources[0]), ...change };
  expect(plan(tree, manifest, [decision]).conflicts).toEqual([
    { path: 'En_vocab_trainer/0', reason: expect.stringContaining(message) }
  ]);
});

it('requires explicit targets for flat progress and validates the whole FSRS snapshot', () => {
  const tree = { Fr_vocab_trainer: [{ id: 'chat', word: 'chat', ru: 'кот', ...review }] };
  const manifest = inspect(tree);
  const decisions = manifest.sources.map(publish);
  expect(() => plan(tree, manifest, [])).toThrow('Повтор решения');
  expect(plan(tree, manifest, decisions).conflicts[0].reason).toContain('сопоставление навыка flat');
  decisions[0].targets = { flat: 'lex:chat:recognition' };
  const { dataset, mapping } = plan(tree, manifest, decisions);
  expect(audit(tree, dataset, mapping)['alice/fr'].seeds).toBe(1);
  tree.Fr_vocab_trainer[0].difficulty = 11;
  const changed = inspect(tree);
  expect(plan(tree, changed, [{ ...publish(changed.sources[0]), targets: decisions[0].targets }]).conflicts[0].reason)
    .toContain('Неполное состояние FSRS');
});

it('requires a separate decision for homonyms and refuses to merge different translations', () => {
  const tree = { En_vocab_trainer: { bank1: { word: 'bank', ru: 'банк' }, bank2: { word: 'Bank', ru: 'берег' } } };
  const manifest = inspect(tree);
  const choices = manifest.sources.map(publish);
  expect(plan(tree, manifest, choices).conflicts[0].reason).toContain('Совпадение леммы');
  const merge = { ...choices[1], action: 'merge', entityId: 'bank1', targets: {} };
  expect(plan(tree, manifest, [choices[0], merge]).conflicts[0].reason).toContain('идентичная запись');
  choices[1].distinct = true;
  const { dataset, conflicts, mapping } = plan(tree, manifest, choices);
  expect(conflicts).toEqual([]);
  expect(Object.keys(dataset.languages.en.catalog.lexemes)).toEqual(['bank1', 'bank2']);
  expect(audit(tree, dataset, mapping)['alice/en'].seeds).toBe(0);
});

it('keeps reviews and flags of different owners separate after merging a shared word', () => {
  const tree = { users: {
    alice: { En_vocab_trainer: { cat: { ...word, flagged: true, fsrs: { recognition: review } } } },
    bob: { En_vocab_trainer: { cat: { ...word, flagged: false, fsrs: { recognition: { ...review, reps: 8 } } } } }
  } };
  const manifest = inspect(tree);
  const choices = manifest.sources.map(publish);
  Object.assign(choices[1], { action: 'merge', entityId: 'cat', targets: {} });
  const { dataset, mapping, conflicts } = plan(tree, manifest, choices);
  expect(conflicts).toEqual([]);
  const target = mapping[0].targets.recognition;
  expect(mapping[1].targets.recognition).toBe(target);
  const totals = audit(tree, dataset, mapping);
  for (const [uid, reps, flagged] of [['alice', 3, true], ['bob', 8, false]]) {
    expect(dataset.users[uid].learning.seeds.en[target].reps).toBe(reps);
    expect(dataset.users[uid].flags.en.cat.value).toBe(flagged);
    expect(totals[uid + '/en']).toMatchObject({ flags: 1, seeds: 1 });
  }
});

it('rejects conflicting snapshots tied on review time and repetitions instead of silently choosing one', () => {
  const tree = { En_vocab_trainer: [
    { ...word, id: 'cat', fsrs: { recognition: review } },
    { ...word, fsrs: { recognition: { ...review, due: review.due + 1 } } }
  ] };
  const manifest = inspect(tree);
  const choices = manifest.sources.map(publish);
  Object.assign(choices[1], { action: 'merge', entityId: 'cat', targets: {} });
  expect(plan(tree, manifest, choices).conflicts).toEqual([
    { path: 'En_vocab_trainer/1', reason: 'Нужен выбор начального состояния FSRS' }
  ]);
});

it('preserves new cards without lastReview but rejects missing dates for reviewed cards', () => {
  const fresh = { status: 'new', reps: 0, lapses: 0, due: 0, stability: 0, difficulty: 5 };
  const tree = { En_vocab_trainer: { cat: { ...word, fsrs: fresh } } };
  const build = () => {
    const manifest = inspect(tree);
    return plan(tree, manifest, [{ ...publish(manifest.sources[0]), targets: { fsrs: 'lex:cat:spelling' } }]);
  };
  const { dataset, mapping } = build();
  expect(dataset.users.alice.learning.seeds.en['lex:cat:spelling']).toEqual({ ...fresh, legacySnapshot: true });
  expect(audit(tree, dataset, mapping)['alice/en'].skills).toEqual({ spelling: 1 });
  fresh.status = 'review';
  expect(build().conflicts[0].reason).toBe('Неполное состояние FSRS');
});
