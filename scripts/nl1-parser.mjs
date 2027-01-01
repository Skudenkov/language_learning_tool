// Frozen syntax for the offline NL-1 migration only.
const roles = ['Subject', 'RegularVerb', 'IrregularVerb'];
const actions = ['verb', 'aux', 'pronoun', 'target'];
const legacy = { '[[': ['verb', ']]'], '{{': ['aux', '}}'], '((': ['pronoun', '))'] };
const literal = '{}[]|\\';
const join = fragments => fragments.map(part => part.text).join('');
function normalizeAnswer(value) {
  return String(value ?? '').toLowerCase().replace(/[.,!?;:()«»"']/g, ' ').replace(/\s+/g, ' ').trim();
}

function fail(start, reason) {
  const error = new SyntaxError('Позиция ' + (start + 1) + ': ' + reason);
  error.position = start + 1;
  throw error;
}

export function parse(value, { vocab = false, word } = {}) {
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
      fail(start, 'неизвестная роль ' + role);
    }
    let text = readText(close);
    if (source[pos] === '}') pos++;
    else fail(pos, 'ожидается «}» для ' + role + '; внутри роли допустим только текст');
    if (!text.trim()) {
      fail(start, 'пустая роль ' + role);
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
  if (target && word !== undefined && normalizeAnswer(target.value) !== normalizeAnswer(parse(word).map(s => s.value).join(''))) {
    fail(target.start, 'текст target не совпадает с word');
  }
  return segments;
}
