// NL fields stay as source strings in storage. Segments exist only while reading
// a field; each action owns one or more variants made of plain/role fragments.
(function (global) {
  'use strict';
  const roles = ['Subject', 'RegularVerb', 'IrregularVerb', 'Time'];
  // These are display categories, not new requirements for stored strings.
  const labels = {
    Subject: 'Подлежащее', RegularVerb: 'Правильный глагол',
    IrregularVerb: 'Неправильный глагол', HebbenZijn: 'hebben / zijn', Time: 'Время'
  };
  const hebbenZijn = /^(?:hebben|heb|hebt|heeft|had|hadden|gehad|zijn|ben|bent|is|was|waren|geweest|wees|weest|zijt)$/iu;
  const isGoal = s => ['verb', 'aux', 'target'].includes(s.type);
  const literal = '{}[]|\\';
  const join = fragments => fragments.map(part => part.text).join('');
  const parts = (segments, index = 0) => segments.flatMap(s => s.variants[index] || s.variants[0]);

  function normalizeAnswer(value) {
    return String(value ?? '').toLowerCase().replace(/[.,!?;:()«»"']/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function fail(start, reason) {
    const error = new SyntaxError('Позиция ' + (start + 1) + ': ' + reason);
    error.position = start + 1;
    throw error;
  }

  // The parser handles individual fields. Check the version on the owning record.
  function parse(value, { rolesOnly = false } = {}) {
    const source = String(value ?? '');
    const segments = [];
    let pos = 0;

    function nameAtStart() {
      const start = pos++;
      const name = /^[^:{}\[\]|\\\s]+:/.exec(source.slice(pos));
      if (!name) fail(start, 'ожидается имя маркера и двоеточие');
      pos += name[0].length;
      return name[0].slice(0, -1);
    }

    function readText() {
      let text = '';
      while (pos < source.length && !source.startsWith('((', pos)) {
        const c = source[pos];
        if (c === '\\') {
          if (!literal.includes(source[pos + 1])) fail(pos, 'неверное экранирование');
          pos++;
        } else if (literal.includes(c)) break;
        text += source[pos++];
      }
      return text;
    }

    function roleFragment() {
      const start = pos;
      const role = nameAtStart();
      if (!roles.includes(role)) fail(start, 'неизвестная роль ' + role);
      const text = readText();
      if (source[pos] !== '}') fail(pos, 'ожидается «}» для ' + role + '; внутри роли допустим только текст');
      pos++;
      if (!text.trim()) fail(start, 'пустая роль ' + role);
      return { text, role };
    }

    function fragment() {
      if (source[pos] === '{' && !source.startsWith('{{', pos)) return roleFragment();
      const text = readText();
      if (!text) fail(pos, 'неверная вложенность или неожиданный символ «' + source[pos] + '»');
      return { text, role: null };
    }

    function actionVariants(type, close, start) {
      const variants = [];
      while (true) {
        const offset = pos;
        const variant = [];
        while (pos < source.length && !source.startsWith(close, pos) && source[pos] !== '|') {
          variant.push(fragment());
        }
        if (pos === source.length) fail(start, 'не закрыт маркер ' + type + ' (ожидается «' + close + '»)');
        if (!join(variant).trim()) fail(offset, 'пустое значение или вариант ' + type);
        variants.push(variant);
        if (source.startsWith(close, pos)) {
          pos += close.length;
          return variants;
        }
        if (type === 'target') fail(pos, 'у target не может быть альтернатив');
        pos++;
      }
    }

    let linked;
    while (pos < source.length) {
      const start = pos;
      let type = 'text', variants, group;
      if (source[pos] === '[') {
        if (rolesOnly) fail(start, 'в этом поле допустимы только роли');
        const name = nameAtStart();
        const match = /^(verb|aux|target|pronoun)(?:#([1-9][0-9]*))?$/.exec(name);
        if (!match) fail(start, 'неизвестное действие или неверный номер: ' + name);
        type = match[1];
        if (match[2]) {
          group = Number(match[2]);
          if (type === 'pronoun' || !Number.isSafeInteger(group)) fail(start, 'недопустимый номер ' + name);
        }
        variants = actionVariants(type, ']', start);
      } else {
        variants = [[fragment()]];
      }
      const options = variants.map(join);
      const segment = { type, start, value: options[0], options, variants };
      if (group) segment.group = group;
      if (options.length > 1) {
        if (linked && linked.options.length !== options.length) {
          fail(start, 'разное число вариантов: ' + linked.type + ' — ' + linked.options.length +
            ', ' + type + ' — ' + options.length);
        }
        linked = segment;
      }
      segments.push(segment);
    }
    const goals = segments.filter(isGoal);
    const types = new Map();
    for (const goal of goals) {
      if ((goals.length > 1) !== !!goal.group) fail(goal.start, goals.length > 1
        ? 'нужен номер каждой цели' : 'одиночная цель без номера');
      goal.group ??= 1;
      if (types.has(goal.group) && types.get(goal.group) !== goal.type)
        fail(goal.start, 'разные действия в группе ' + goal.group);
      types.set(goal.group, goal.type);
    }
    for (const goal of goals) {
      if (goal.group > types.size) fail(goal.start, 'номера групп должны идти без пропусков от 1');
    }
    if (types.get(1) === 'aux' && types.get(2) === 'verb' && types.size === 2)
      fail(goals[0].start, 'используйте verb#1 и aux#2');
    return segments;
  }

  // Resolve all linked alternatives before grouping discontiguous fragments.
  function exercise(segments, index = 0, hidden = []) {
    const count = segments.find(s => s.options.length > 1)?.options.length || 1;
    if (!Number.isInteger(index) || index < 0 || index >= count) fail(0, 'нет такого варианта');
    const groups = new Map(), masked = [];
    for (const s of segments) {
      const variant = s.variants[index] || s.variants[0];
      if (isGoal(s)) {
        if (!groups.has(s.group)) groups.set(s.group, { type: s.type, fragments: [] });
        const goal = groups.get(s.group);
        goal.fragments.push(join(variant));
        goal.answer = goal.fragments.join(' … ');
        if (hidden.includes(s.group)) {
          masked.push({ text: '______', group: s.group });
          continue;
        }
      }
      masked.push(...variant);
    }
    for (const group of hidden) if (!groups.has(group)) fail(0, 'нет цели ' + group);
    return { groups, masked, maskedText: join(masked), plainText: join(parts(segments, index)) };
  }

  function parseRecord(record, field = 'text', options = {}) {
    if (record?.markup !== 'NL-2') fail(0, 'ожидается markup: NL-2');
    const segments = parse(record[field], options);
    const lexical = new Set(segments.filter(s => isGoal(s) && s.type !== 'aux').map(s => s.group));
    const links = record.targets;
    if (links != null || lexical.size > 1) {
      if (!Array.isArray(links)) fail(0, 'нужны targets для словарных целей');
      for (const link of links) {
        if (!lexical.delete(link?.group)) fail(0, 'лишняя или повторная связь targets');
        const { entryRef, senseRef } = link;
        if (!entryRef || !senseRef || (options.hasSense && !options.hasSense(entryRef, senseRef, link.form)))
          fail(0, 'неверная связь entryRef / senseRef для группы ' + link.group);
      }
      if (lexical.size) fail(0, 'нет связи для группы ' + [...lexical][0]);
    }
    return segments;
  }

  function read(value, options) {
    try { return parse(value, options); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      console.warn('Пропущено поле NL:', error.message, value);
      return null;
    }
  }

  function clean(value, options) {
    const source = String(value ?? '');
    if (!/[{}\[\]|\\]|\(\(|\)\)/.test(source)) return source;
    return (read(source, options) || []).map(s => s.value).join('');
  }

  // Decorate before splitting or shuffling. Never classify possessive "zijn"
  // as a verb, or "was" from (af)wassen as a past tense of zijn.
  function displayParts(fragments, { lemma = '', forms = [], sentence = fragments } = {}) {
    const result = [];
    for (const part of fragments) {
      const { text, role } = part;
      if (role === 'IrregularVerb' && hebbenZijn.test(text)) {
        const washing = /^was$/i.test(text) && (/wassen$/i.test(lemma) ||
          sentence.slice(sentence.indexOf(part) + 1).find(p => /Verb$/.test(p.role))?.text.toLowerCase() === 'af' ||
          forms.some(form => /wassen\s*→\s*was\b/i.test(form)));
        result.push(washing ? part : { text, role: 'HebbenZijn' });
      } else result.push(part);
    }
    return result;
  }

  function html(fragments) {
    return fragments.map(({ text, role }) => {
      const escaped = global.escapeHtml(text);
      return Object.hasOwn(labels, role) ? '<span class="nl-' + role + '">' + escaped + '</span>' : escaped;
    }).join('');
  }

  // The forms table stores conjugations as plain strings, sometimes with a
  // pronoun, multiple auxiliaries and a fixed complement (e.g. "coach worden").
  function verbFormatter(rawLemma) {
    const marked = parts(read(rawLemma) || []);
    const lemma = join(marked);
    const verbRole = marked.find(p => p.role === 'RegularVerb' || p.role === 'IrregularVerb')?.role;
    const fixed = new Set(marked.filter(p => !p.role).flatMap(p => p.text.trim().split(/\s+/)));
    return value => {
      if (!value || value === '—') return global.escapeHtml(value);
      const words = String(value).split(/([\s/]+)/).map((text, index) => {
        if (!text || /[\s/]/.test(text) || (verbRole && fixed.has(text))) return { text };
        if (index === 0 && /^(ik|jij|je|u|hij|zij|ze|het|wij|we|jullie)$/i.test(text)) return { text, role: 'Subject' };
        return { text, role: hebbenZijn.test(text) ? 'IrregularVerb' : verbRole || 'IrregularVerb' };
      });
      return html(displayParts(words, { lemma }));
    };
  }

  function preview(segments, context = {}) {
    const all = parts(segments);
    return segments.map(segment => segment.variants.map(variant => {
      const decorated = displayParts(variant, { ...context, sentence: all });
      const value = html(decorated);
      return isGoal(segment) ? '<u class="nl-goal" data-group="' + segment.group + '">' + value + '</u>' : value;
    }).join(' / ')).join('');
  }

  function legendHtml() {
    return html(Object.entries(labels).map(([role, text]) => ({ role, text })));
  }

  global.NlMarkup = Object.freeze({ parse, parseRecord, exercise, read, clean, parts, displayParts, html, preview, verbFormatter, legendHtml, normalizeAnswer });
})(window);
