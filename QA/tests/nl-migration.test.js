import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from '../../scripts/nl1-parser.mjs';
import { convert, migrate, prepare, verify } from '../../scripts/migrate-nl.mjs';

const original = { users: { demo: {
  Nl_vocab_trainer: { words: [{ id: 'w', word: 'werk', example: 'Ik [[werk]].' }] },
  Irregular_verbs_nl: { verbs: [{ id: 'v', lemma: 'werken', examples: [
    { text: '((Ik)) {{heb}} [[gewerkt]].' }
  ] }] },
  Sentence_tasks_nl: [{ build: { prompt: 'Я работаю. Начни с Ik.', answers: ['Ik werk.', 'Werk ik.'] } }]
} } };
const example = 'Irregular_verbs_nl/verbs/0/examples/0/text';
function reviewed() {
  const batch = prepare(original);
  for (const row of Object.values(batch.fields)) row.marked = row.actions;
  batch.fields[example].marked = '[pronoun:{Subject:Ik}] [aux:{IrregularVerb:heb}] [verb:{RegularVerb:gewerkt}].';
  batch.fields['Irregular_verbs_nl/verbs/0/lemma'].marked = '{RegularVerb:werken}';
  return batch;
}

it('converts only the old delimiters and compares every variant without losing escapes', () => {
  const raw = '[[Heb|Heeft]] ((jij|u)) tijd om 10:30? \\[\\[x\\]\\]';
  expect(convert(raw)).toBe('[verb:Heb|Heeft] [pronoun:jij|u] tijd om 10:30? \\[\\[x\\]\\]');
  expect(verify(raw, convert(raw).replace('Heb|Heeft', '{IrregularVerb:Heb}|{IrregularVerb:Heeft}')).choices).toBe(2);
  expect(convert('Ik [[werk]].', { vocab: true, word: 'werk' })).toBe('Ik [target:werk].');
  expect(() => verify('[[ a ]]', '[verb: a ]')).toThrow('пропуск или ответ');
  expect(verify('{Subject:Ik} werk.', '{Subject:Ik} {RegularVerb:werk}.').status).toBe('размечено');
});

it.each([
  ['{RegularVerb:[verb:gewerkt]}', 'внутри роли'],
  ['\n[verb:{RegularVerb:gewerkt}]', 'изменён текст'],
  ['[aux:{RegularVerb:gewerkt}]', 'изменён текст']
])('rejects invalid changes to an entire record, before saving: %s', (suffix, reason) => {
  const batch = reviewed();
  batch.fields[example].marked = '[pronoun:Ik] [aux:heb] ' + suffix + '.';
  const { ok, output, report } = migrate(original, batch, original);
  expect(ok).toBe(false);
  expect(report.fields[example]).toMatchObject({ status: 'ошибка', reason: expect.stringContaining(reason) });
  expect(output.users.demo.Irregular_verbs_nl).toEqual(original.users.demo.Irregular_verbs_nl);
});

it('does not allow annotating an embedded instruction', () => {
  const batch = reviewed();
  const key = 'Sentence_tasks_nl/0/build/prompt';
  batch.fields[key].marked = 'Я работаю. Начни с {Subject:Ik}.';
  expect(migrate(original, batch, original).report.fields[key].status).toBe('ошибка');
});

it('keeps current edits, detects conflicts and skips unchanged reviewed fields on rerun', () => {
  const current = structuredClone(original);
  const batch = reviewed();
  current.users.demo.Irregular_verbs_nl.verbs[0].examples[0].text = 'Ik [[werk]] thuis.';
  const conflict = migrate(original, batch, current);
  expect(conflict.report.fields[example].status).toBe('конфликт');
  expect(conflict.output.users.demo.Irregular_verbs_nl).toEqual(current.users.demo.Irregular_verbs_nl);
  const latest = structuredClone(original);
  latest.users.demo.Nl_vocab_trainer.words[0].fsrs = { reps: 17 };
  latest.users.demo.Sentence_tasks_nl[0].build.answers[1] = 'Andere volgorde.';
  const first = migrate(original, batch, latest);
  expect(first.ok).toBe(true);
  expect(first.output.users.demo.Nl_vocab_trainer.words[0].fsrs.reps).toBe(17);
  expect(first.output.users.demo.Sentence_tasks_nl).toEqual(latest.users.demo.Sentence_tasks_nl);
  const next = migrate(original, batch, first.output, first.report);
  expect(next.output).toEqual(first.output);
  expect(next.report.changed).toBe(0);
  expect(Object.values(next.report.fields).every(row => row.skipped)).toBe(true);
});

it('protects the boundary of plain legacy instructions, including literal punctuation', () => {
  const prompt = 'Werk ik? Начни с [Ik].';
  const options = { instruction: ' Начни с [Ik].' };
  expect(convert(prompt, options)).toBe(prompt);
  expect(verify(prompt, 'Werk {Subject:ik}? Начни с [Ik].', options).status).toBe('размечено');
  expect(() => verify(prompt, 'Werk {Subject:ik?} Начни с [Ik].', options)).toThrow('инструкция');
});

it('reports deletions in the latest snapshot without aborting the audit', () => {
  const current = structuredClone(original);
  delete current.users.demo.Nl_vocab_trainer.words[0].word;
  current.users.demo.Irregular_verbs_nl.verbs[0].examples[0] = null;
  current.users.demo.Sentence_tasks_nl[0].build.answers = [];
  const result = migrate(original, reviewed(), current);
  expect(result.ok).toBe(false);
  expect(result.report.total).toBe(Object.keys(reviewed().fields).length);
  expect(result.output).toEqual(current);
  for (const key of ['Nl_vocab_trainer/words/0/word', example, 'Sentence_tasks_nl/0/build/answers/0']) {
    expect(result.report.fields[key].status).toBe('конфликт');
  }
});

it('rejects incomplete source exports and never mixes user trees', () => {
  const incomplete = structuredClone(original);
  delete incomplete.users.demo.Irregular_verbs_nl;
  expect(() => prepare(incomplete)).toThrow('все три раздела');
  expect(() => migrate(original, reviewed(), { users: { other: original.users.demo } })).toThrow('Другой пользователь');
});

it.each([
  [{ review: 'check tense' }, 'требует ручной проверки'],
  [{ error: 'invalid' }, 'ошибка'],
  [{ marked: undefined }, 'не обработано'],
  [{ version: 'outdated' }, 'конфликт']
])('blocks the whole verb on incomplete review: %j', (change, status) => {
  const batch = reviewed();
  Object.assign(batch.fields[example], change);
  const { ok, output, report } = migrate(original, batch, original);
  expect(ok).toBe(false);
  expect(report.fields[example].status).toBe(status);
  expect(output.users.demo.Irregular_verbs_nl).toEqual(original.users.demo.Irregular_verbs_nl);
});

it('new fields in the current export block changes to the record and preserve user edits', () => {
  const current = structuredClone(original);
  current.users.demo.Irregular_verbs_nl.verbs[0].examples.push({ nl: 'Ik werk.' });
  const result = migrate(original, reviewed(), current);
  expect(result.ok).toBe(false);
  expect(result.report.fields['Irregular_verbs_nl/verbs/0/examples/1/nl'].reason).toContain('Новое поле');
  expect(result.output.users.demo.Irregular_verbs_nl).toEqual(current.users.demo.Irregular_verbs_nl);
});

it('non-string source fields are reported, not silently coerced', () => {
  const invalid = structuredClone(original);
  invalid.users.demo.Nl_vocab_trainer.words[0].word = 42;
  const batch = prepare(invalid);
  const path = 'Nl_vocab_trainer/words/0/word';
  expect(batch.fields[path].error).toContain('строка');
  expect(migrate(invalid, batch, invalid).report.fields[path].status).toBe('ошибка');
});

it('CLI writes reviewed copies only, refuses overwrites and withholds conflicted exports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nl-migration-'));
  const input = join(dir, 'input.json');
  const batch = join(dir, 'batch.json');
  const output = join(dir, 'checked');
  const failed = join(dir, 'blocked');
  const flags = process.env.QA_COVERAGE_DIR ? ['--import', './QA/coverage-cli.mjs'] : [];
  const run = (...args) => spawnSync(process.execPath, [...flags, 'scripts/migrate-nl.mjs', ...args], { encoding: 'utf8' });
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  try {
    writeFileSync(input, JSON.stringify(original));
    expect(run('unknown').stderr).toContain('Укажите prepare или check');
    expect(run('prepare', input, batch).status).toBe(0);
    expect(read(batch)).toEqual(prepare(original));
    expect(run('prepare', input, batch).stderr).toContain('EEXIST');
    expect(run('check', input, batch, input, failed).status).toBe(1);
    expect(existsSync(join(failed, 'Проверка.json'))).toBe(true);
    expect(existsSync(join(failed, 'Словарь с разметкой NL.json'))).toBe(false);
    writeFileSync(batch, JSON.stringify(reviewed()));
    const result = run('check', input, batch, input, output);
    expect(result.status, result.stderr).toBe(0);
    const tree = read(join(output, 'Словарь с разметкой NL.json'));
    for (const [node, data] of Object.entries(tree.users.demo)) expect(read(join(output, node + '.json'))).toEqual(data);
    expect(tree.users.demo.Irregular_verbs_nl.verbs[0].lemma).toBe('{RegularVerb:werken}');
    expect(read(input)).toEqual(original);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('frozen NL-1 parser diagnostics', () => {
  it.each([
    ['{Ik}', 1, 'имя маркера'],
    ['x \\q', 3, 'экранирование'],
    ['{Time:nu}', 1, 'неизвестная роль'],
    ['{Subject: }', 1, 'пустая роль'],
    ['x ]', 3, 'неверная вложенность'],
    ['[verb:ga', 1, 'не закрыт'],
    ['[[ga|]]', 6, 'пустое значение'],
    ['[target:a|b]', 10, 'альтернатив'],
    ['[unknown:a]', 1, 'неизвестное действие'],
    ['[target:a] [target:b]', 12, 'только один target'],
    ['((Ik|Wij)) [[ga|gaan|gaat]]', 12, 'разное число вариантов'],
    ['Ik [[ga]].', 4, 'не совпадает с word', { vocab: true, word: 'gaan' }]
  ])('%s reports the original one-based position', (text, position, reason, options) => {
    expect(() => parse(text, options)).toThrow(new RegExp('^Позиция ' + position + ': .*' + reason));
  });
});

it('rejects ambiguous ownership and retains physical indexes across deleted Firebase rows', () => {
  expect(() => prepare({})).toThrow('одного пользователя');
  expect(() => prepare({ users: { ...original.users, second: {} } })).toThrow('одного пользователя');
  const sparse = structuredClone(original);
  const user = sparse.users.demo;
  user.Nl_vocab_trainer.words.unshift(null);
  user.Irregular_verbs_nl.verbs.unshift(null);
  user.Sentence_tasks_nl.unshift(null);
  const batch = prepare(sparse);
  expect(Object.keys(batch.fields).sort()).toEqual(Object.keys(reviewed().fields).map(k => k.replace('/0/', '/1/')).sort());
  for (const field of Object.values(batch.fields)) field.marked = field.actions;
  const { ok, output } = migrate(sparse, batch, sparse);
  expect(ok).toBe(true);
  expect(output.users.demo.Nl_vocab_trainer.words[0]).toBeNull();
  expect(output.users.demo.Nl_vocab_trainer.words[1].example).toBe('Ik [target:werk].');
});
