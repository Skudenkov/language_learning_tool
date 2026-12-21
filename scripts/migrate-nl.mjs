// Offline only. Never write into an input file or upload an entire Firebase tree.
//   node scripts/migrate-nl.mjs prepare backup.json batch.json
// Fill in 'marked' on each field after reviewing 'actions' (including neutral fields).
//   node scripts/migrate-nl.mjs check backup.json batch.json latest.json out-dir [previous-report.json]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const browser = vm.createContext({ window: {} });
for (const name of ['nl-markup.js', 'sentence-grammar-nl.js']) {
  vm.runInContext(readFileSync(new URL('../js/shared/' + name, import.meta.url), 'utf8'), browser, { filename: name });
}
const { parse } = browser.window.NlMarkup;
const version = value => createHash('sha256').update(value).digest('hex');
const sources = ['Nl_vocab_trainer', 'Irregular_verbs_nl', 'Sentence_tasks_nl'];
const done = ['размечено', 'проверено без выделения'];

function owner(tree) {
  const keys = Object.keys(tree.users || {});
  if (keys.length !== 1) throw Error('Ожидается экспорт одного пользователя Firebase.');
  return keys[0];
}

// Only these paths are writable. A batch supplies strings, never database paths to follow.
function fields(user, original = false) {
  const result = [];
  const [words, verbs, lessons] = [user?.Nl_vocab_trainer?.words, user?.Irregular_verbs_nl?.verbs, user?.Sentence_tasks_nl];
  if (original && ![words, verbs, lessons].every(Array.isArray)) {
    throw Error('Для исходного экспорта нужны все три раздела NL: words, verbs и задания.');
  }
  function add(record, id, container, key, field, options = {}) {
    const value = container?.[key];
    result.push({ record, id, container, key, path: record + '/' + field, value, options });
  }
  // Firebase may encode deleted array entries as null. In the latest
  // snapshot these must appear as missing paths, not as new empty fields.
  const present = rows => Array.isArray(rows) ? rows : [];
  present(words).forEach((card, i) => {
    if (!card) return;
    const base = 'Nl_vocab_trainer/words/' + i;
    add(base, card.id, card, 'word', 'word');
    if (card.example != null) add(base, card.id, card, 'example', 'example', { vocab: true, word: card.word });
  });
  present(verbs).forEach((verb, i) => {
    if (!verb) return;
    const base = 'Irregular_verbs_nl/verbs/' + i;
    add(base, verb.id, verb, 'lemma', 'lemma');
    present(verb.examples).forEach((ex, j) => {
      if (!ex) return;
      const key = ex.text ? 'text' : 'nl';
      add(base, verb.id, ex, key, 'examples/' + j + '/' + key);
    });
  });
  present(lessons).forEach((lesson, i) => {
    if (!lesson) return;
    const { id, build } = lesson;
    const base = 'Sentence_tasks_nl/' + i;
    const prompt = typeof build?.prompt === 'string' ? build.prompt : '';
    const [phrase] = browser.getSentencePromptParts({ prompt, instruction: build?.instruction });
    add(base, id, build, 'prompt', 'build/prompt', { instruction: prompt.slice(phrase.length) });
    add(base, id, build?.answers, 0, 'build/answers/0');
  });
  return result;
}

// Slice the source, not decoded .options: escapes, spaces and punctuation are significant.
export function convert(value, options = {}) {
  if (options.instruction) {
    return convert(value.slice(0, -options.instruction.length)) + options.instruction;
  }
  const segments = parse(value, options);
  return segments.map((segment, i) => {
    const raw = value.slice(segment.start, segments[i + 1]?.start);
    return segment.type !== 'text' && ['[[', '{{', '(('].includes(raw.slice(0, 2))
      ? '[' + segment.type + ':' + raw.slice(2, -2) + ']' : raw;
  }).join('');
}

function removeAddedRoles(text, expected) {
  let result = '', offset = 0;
  // A backslash and the following literal are indivisible. Preserve roles already present.
  for (const match of text.matchAll(/\\[\s\S]|\{(?:Subject|RegularVerb|IrregularVerb):((?:\\[\s\S]|[^{}\\])*)\}/g)) {
    result += text.slice(offset, match.index);
    result += match[1] === undefined || expected.startsWith(match[0], result.length) ? match[0] : match[1];
    offset = match.index + match[0].length;
  }
  return result + text.slice(offset);
}

function exercise(segments, index) {
  let plain = '';
  const actions = [];
  for (const s of segments) {
    const answer = s.options[index] ?? s.options[0];
    if (s.type !== 'text') actions.push([s.type, plain.length, answer]);
    plain += answer;
  }
  // With no explicit target the old search is a function of plain text and word,
  // both independently checked. Repeated actions retain all positions in order.
  return JSON.stringify([plain, actions]);
}

export function verify(value, marked, options = {}) {
  // Legacy prompts embed a plain-text instruction. It can contain brackets
  // and must still be detected by the trainer after the example is marked.
  if (options.instruction) {
    const [phrase] = browser.getSentencePromptParts({ prompt: marked });
    if (marked.slice(phrase.length) !== options.instruction) throw Error('Изменена инструкция или её граница');
    return verify(value.slice(0, -options.instruction.length), phrase);
  }
  const after = parse(marked, options);
  const stage1 = convert(value, options);
  const bare = removeAddedRoles(marked, stage1);
  if (bare !== stage1) {
    let i = 0;
    while (bare[i] === stage1[i]) i++;
    throw Error('Позиция ' + (i + 1) + ': изменён текст или действие после снятия ролей');
  }
  const before = parse(value, options);
  const choices = Math.max(1, ...before.map(s => s.options.length));
  for (let i = 0; i < choices; i++) {
    if (exercise(before, i) !== exercise(after, i)) throw Error('Изменён текст, пропуск или ответ: вариант ' + (i + 1));
  }
  const roles = {};
  for (const segment of after) for (const variant of segment.variants) {
    for (const { role } of variant) if (role) roles[role] = (roles[role] || 0) + 1;
  }
  return { status: Object.keys(roles).length ? done[0] : done[1], choices, roles };
}

export function prepare(tree) {
  const uid = owner(tree);
  const batch = { ownerHash: version(uid), fields: {} };
  for (const { path, value, options, id } of fields(tree.users[uid], true)) {
    const row = { id };
    try {
      if (typeof value !== 'string') throw Error('Ожидалась строка');
      row.version = version(value);
      row.actions = convert(value, options);
    }
    catch (error) { row.error = error.message; }
    batch.fields[path] = row;
  }
  return batch;
}

export function migrate(original, batch, current, previous = {}) {
  const uid = owner(original);
  if (uid !== owner(current) || batch.ownerHash !== version(uid)) throw Error('Другой пользователь Firebase');
  const output = structuredClone(current);
  const latest = new Map(fields(output.users[uid]).map(f => [f.path, f]));
  const rows = {};
  const blocked = new Set();
  const updates = [];
  for (const { path, record, value, id, options } of fields(original.users[uid], true)) {
    const now = latest.get(path);
    latest.delete(path);
    const item = batch.fields[path];
    const row = rows[path] = {
      id, sourceVersion: typeof value === 'string' ? version(value) : null,
      currentVersion: typeof now?.value === 'string' ? version(now.value) : null
    };
    const stop = (status, reason) => {
      blocked.add(record);
      Object.assign(row, { status, reason });
    };
    if (!row.sourceVersion) {
      stop('ошибка', 'В исходном экспорте ожидалась строка');
    } else if (!row.currentVersion || now.id !== id || (item && (item.id !== id || item.version !== row.sourceVersion))) {
      stop('конфликт', 'Изменилась запись или версия исходника');
    } else if (item?.error) {
      stop('ошибка', item.error);
    } else if (item?.review) {
      stop('требует ручной проверки', item.review);
    } else if (typeof item?.marked !== 'string') {
      stop('не обработано', 'Отсутствует результат разметки');
    } else if (now.value !== value && now.value !== item.marked) {
      stop('конфликт', 'Поле изменено после экспорта');
    } else {
      const prior = previous.fields?.[path];
      if (previous.ownerHash === batch.ownerHash && done.includes(prior?.status) &&
          prior.id === id && prior.sourceVersion === row.sourceVersion &&
          prior.resultVersion === row.currentVersion && now.value === item.marked) {
        Object.assign(row, { status: prior.status, choices: prior.choices, roles: prior.roles, skipped: true });
      } else {
        try {
          Object.assign(row, verify(value, item.marked, options));
          if (item.marked !== now.value) updates.push({ now, row, marked: item.marked });
        } catch (error) { stop('ошибка', error.message); }
      }
    }
    row.resultVersion = row.currentVersion;
  }
  for (const [path, now] of latest) {
    blocked.add(now.record);
    rows[path] = { id: now.id, status: 'не обработано', reason: 'Новое поле после экспорта',
      currentVersion: typeof now.value === 'string' ? version(now.value) : null };
  }

  let changed = 0;
  for (const { now, row, marked } of updates) {
    if (blocked.has(now.record)) {
      Object.assign(row, { status: 'не обработано', reason: 'Отложено вместе с проблемной записью' });
      continue;
    }
    now.container[now.key] = marked;
    row.resultVersion = version(marked);
    changed++;
  }
  const summary = Object.fromEntries(sources.map(node => [node, {}]));
  for (const [path, { status }] of Object.entries(rows)) {
    const counts = summary[path.split('/')[0]];
    counts[status] = (counts[status] || 0) + 1;
  }
  const report = { ownerHash: batch.ownerHash, total: Object.keys(rows).length, changed, summary, fields: rows };
  return { output, report, ok: blocked.size === 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , mode, original, batch, current, dir, previous] = process.argv;
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (mode === 'prepare') {
    save(batch, prepare(read(original)));
  } else if (mode === 'check') {
    const { output, report, ok } = migrate(read(original), read(batch), read(current), previous && read(previous));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    save(join(dir, 'Проверка.json'), report);
    console.log(report.summary, { total: report.total, changed: report.changed });
    if (ok) {
      save(join(dir, 'Словарь с разметкой NL.json'), output);
      for (const name of sources) save(join(dir, name + '.json'), output.users[owner(output)][name]);
    } else process.exitCode = 1;
  } else throw Error('Укажите prepare или check (см. начало скрипта)');
}
