// NL fields stay as source strings in storage. Segments exist only while reading
// a field; each action owns one or more variants made of plain/role fragments.
(function (global) {
  'use strict';
  const roles = ['Subject', 'RegularVerb', 'IrregularVerb'];
  // These are display categories, not new requirements for stored strings.
  const labels = {
    Subject: 'Подлежащее', RegularVerb: 'Правильный глагол',
    IrregularVerb: 'Неправильный глагол', HebbenZijn: 'hebben / zijn', Time: 'Время'
  };
  const hebbenZijn = /^(?:hebben|heb|hebt|heeft|had|hadden|gehad|zijn|ben|bent|is|was|waren|geweest|wees|weest|zijt)$/iu;
  const timeWords = [
    'vroeger', 'eerst', 'toen', 'tijdens', 'terwijl', 'daarna', 'ondertussen', 'vervolgens', 'later', '^dan',
    'straks', 'nu', 'vandaag', 'gisteren', 'eergisteren', 'morgen', 'overmorgen', 'vanmorgen',
    'vanochtend', 'vanmiddag', 'vanavond', 'vannacht', 'binnenkort', 'onlangs', 'toentertijd',
    'gister(?:en)?(?:ochtend|middag|avond|nacht)', 'morgen(?:ochtend|middag|avond|nacht)',
    "['’]s\\s+(?:morgens|ochtends|middags|avonds|nachts)", 'ten\\s+slotte',
    '(?:vorig|volgend|dit|elk)\\s+(?:jaar|weekend)', '(?:vorige|volgende|deze)\\s+(?:week|maand)',
    '(?:elke\\s+)?(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)',
    'elke\\s+(?:dag|week|maand|ochtend|middag|avond|nacht)', 'om\\s+\\d{1,2}(?::\\d\\d)?\\s+uur'
  ];
  const boundary = '[\\p{L}\\p{M}\\p{N}_-]';
  const timePattern = new RegExp('(?<!' + boundary + ')(?:' + timeWords.join('|') + ')(?!' + boundary + ')', 'giu');
  const actions = ['verb', 'aux', 'pronoun', 'target'];
  const legacy = { '[[': ['verb', ']]'], '{{': ['aux', '}}'], '((': ['pronoun', '))'] };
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

  function parse(value, { vocab = false, word } = {}, recoverRoles = false) {
    const source = String(value ?? '');
    const segments = [];
    let pos = 0;
    let damagedRole = false;

    function nameAtStart() {
      const start = pos++;
      const name = /^[^:{}\[\]|\\\s]+:/.exec(source.slice(pos));
      if (!name) fail(start, 'ожидается имя маркера и двоеточие');
      pos += name[0].length;
      return name[0].slice(0, -1);
    }

    function readText(close) {
      let text = '';
      while (pos < source.length && !source.startsWith('((', pos) &&
             !(close === '))' && source.startsWith(close, pos))) {
        const c = source[pos];
        if (c === '\\') {
          if (!literal.includes(source[pos + 1])) fail(pos, 'неверное экранирование');
          pos++;
        } else if (literal.includes(c)) break;
        text += source[pos++];
      }
      return text;
    }

    function roleFragment(close) {
      const start = pos;
      const role = nameAtStart();
      if (!roles.includes(role)) {
        if (!recoverRoles) fail(start, 'неизвестная роль ' + role);
        damagedRole = true;
      }
      let text = readText(close);
      // Nested roles are invalid, but their text is still unambiguous. Never
      // cross an action boundary to recover them, or infer a missing action.
      if (recoverRoles && source[pos] === '{') {
        damagedRole = true;
        let depth = 0;
        while (true) {
          if (source[pos] === '{' && !source.startsWith('{{', pos)) {
            nameAtStart();
            depth++;
          } else if (depth && source[pos] === '}') {
            pos++;
            depth--;
          } else break;
          text += readText(close);
        }
      }
      if (source[pos] === '}') pos++;
      else if (recoverRoles && (pos === source.length || (close && (source.startsWith(close, pos) || source[pos] === '|')))) damagedRole = true;
      else fail(pos, 'ожидается «}» для ' + role + '; внутри роли допустим только текст');
      if (!text.trim()) {
        if (!recoverRoles) fail(start, 'пустая роль ' + role);
        damagedRole = true;
      }
      return { text, role };
    }

    function fragment(close) {
      if (source[pos] === '{' && !source.startsWith('{{', pos)) return roleFragment(close);
      const text = readText(close);
      if (!text) fail(pos, 'неверная вложенность или неожиданный символ «' + source[pos] + '»');
      return { text, role: null };
    }

    function actionVariants(type, close, start) {
      const variants = [];
      while (true) {
        const offset = pos;
        const variant = [];
        while (pos < source.length && !source.startsWith(close, pos) && source[pos] !== '|') {
          variant.push(fragment(close));
        }
        if (pos === source.length) fail(start, 'не закрыт маркер ' + type + ' (ожидается «' + close + '»)');
        if (!join(variant).trim()) fail(offset, 'пустое значение или вариант ' + type);
        // The original ((...)), [[...]] and {{...}} reader trimmed options.
        if (close.length === 2) {
          variant[0].text = variant[0].text.trimStart();
          variant.at(-1).text = variant.at(-1).text.trimEnd();
        }
        variants.push(variant);
        if (source.startsWith(close, pos)) {
          pos += close.length;
          return variants;
        }
        if (type === 'target') fail(pos, 'у target не может быть альтернатив');
        pos++;
      }
    }

    let target, linked;
    while (pos < source.length) {
      const start = pos;
      const old = legacy[source.slice(pos, pos + 2)];
      let type = 'text', variants;
      if (old || source[pos] === '[') {
        if (old) {
          type = vocab && old[0] === 'verb' ? 'target' : old[0];
          pos += 2;
        } else {
          type = nameAtStart();
          if (!actions.includes(type)) fail(start, 'неизвестное действие ' + type);
        }
        variants = actionVariants(type, old ? old[1] : ']', start);
      } else {
        variants = [[fragment()]];
      }
      const options = variants.map(join);
      const segment = { type, start, value: options[0], options, variants };
      if (type === 'target') {
        if (target) fail(start, 'допустим только один target');
        target = segment;
      }
      if (options.length > 1) {
        if (linked && linked.options.length !== options.length) {
          fail(start, 'разное число вариантов: ' + linked.type + ' — ' + linked.options.length +
            ', ' + type + ' — ' + options.length);
        }
        linked = segment;
      }
      segments.push(segment);
    }
    if (target && word !== undefined && normalizeAnswer(target.value) !== normalizeAnswer(clean(word))) {
      fail(target.start, 'текст target не совпадает с word');
    }
    if (damagedRole) {
      for (const segment of segments) {
        for (const variant of segment.variants) for (const part of variant) {
          part.role = null;
          part.noHighlight = true;
        }
      }
    }
    return segments;
  }

  // Never guess a damaged action or select from inconsistent option lists.
  function read(value, options) {
    try { return parse(value, options, true); }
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
  function displayParts(fragments, { lemma = '', forms = [] } = {}) {
    const result = [];
    for (const part of fragments) {
      const { text, role } = part;
      if (part.noHighlight) {
        result.push(part);
      } else if ((role === 'IrregularVerb' || role === 'RegularVerb') && hebbenZijn.test(text)) {
        const washing = /^was$/i.test(text) && (/wassen$/i.test(lemma) ||
          forms.some(form => /wassen\s*→\s*was\b/i.test(form)));
        result.push(washing ? part : { text, role: 'HebbenZijn' });
      } else if (role) {
        result.push(part);
      } else {
        let last = 0;
        for (const match of text.matchAll(timePattern)) {
          if (match.index > last) result.push({ text: text.slice(last, match.index) });
          result.push({ text: match[0], role: 'Time' });
          last = match.index + match[0].length;
        }
        if (last < text.length) result.push({ text: text.slice(last) });
      }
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
        return { text, role: verbRole || 'IrregularVerb' };
      });
      return html(displayParts(words, { lemma }));
    };
  }

  function legendHtml() {
    return html(Object.entries(labels).map(([role, text]) => ({ role, text })));
  }

  global.NlMarkup = Object.freeze({ parse, read, clean, parts, displayParts, html, verbFormatter, legendHtml, normalizeAnswer });
})(window);
