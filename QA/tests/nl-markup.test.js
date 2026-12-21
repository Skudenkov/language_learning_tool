import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const warn = vi.fn();
const context = vm.createContext({ window: {}, console: { warn } });
for (const file of ['shared.js', 'nl-markup.js']) {
  vm.runInContext(fs.readFileSync(new URL('../../js/shared/' + file, import.meta.url), 'utf8'), context);
}
const { clean, parse, parts, read, html } = context.window.NlMarkup;

describe('NL: действия и роли независимы', () => {
  it.each([
    ['heb', 'text', null],
    ['{IrregularVerb:heb}', 'text', 'IrregularVerb'],
    ['[aux:heb]', 'aux', null],
    ['[aux:{IrregularVerb:heb}]', 'aux', 'IrregularVerb']
  ])('%s', (source, type, role) => {
    const segments = parse(source);
    expect(segments[0].type).toBe(type);
    expect(parts(segments)).toEqual([{ text: 'heb', role }]);
    expect(clean(source)).toBe('heb');
  });

  it('сохраняет пробелы, пунктуацию, двоеточия и экранированные символы', () => {
    expect(clean('Toen {Subject:Marie} jong {IrregularVerb:was}, {RegularVerb:studeerde} {Subject:ze} hard.'))
      .toBe('Toen Marie jong was, studeerde ze hard.');
    const source = '  {Subject:Onze  leraar}\n[target:10:30] \\{\\}\\[\\]\\|\\\\';
    expect(clean(source)).toBe('  Onze  leraar\n10:30 {}[]|\\');
    expect(parse(source).find(s => s.type === 'target').value).toBe('10:30');
    expect(parse('[verb:a\\|b|c]').at(0).options).toEqual(['a|b', 'c']);
    expect(html(parts(parse('{Subject:<em>Ik</em>} & jij'))))
      .toBe('<span class="nl-Subject">&lt;em&gt;Ik&lt;/em&gt;</span> &amp; jij');
  });

  it('в одной цели могут быть несколько ролей и простой текст', () => {
    const source = '[target:{Subject:Wij} en {Subject:zij}]';
    expect(parts(parse(source, { word: '{Subject:wij en zij}!' })).map(p => p.role))
      .toEqual(['Subject', null, 'Subject']);
    expect(parse('[[kom]]', { vocab: true })[0].type).toBe('target');
    expect(parse('[[kom]]')[0].type).toBe('verb');
    expect(clean('(( Jij | U )) [[ hebt | heeft ]] tijd.')).toBe('Jij hebt tijd.');
  });

  it('общая форма применяется к каждому варианту независимо от порядка слов', () => {
    for (const source of ['[verb:Kom] [pronoun:{Subject:jij}|{Subject:je}]?', '[[Kom]] ((jij|je))?']) {
      const phrase = parse(source);
      expect(parts(phrase, 1).map(p => p.text).join('')).toBe('Kom je?');
    }
    const source = '[verb:Heb|Heeft] [pronoun:jij|u] tijd?';
    expect(parts(parse(source), 1).map(p => p.text).join('')).toBe('Heeft u tijd?');
  });
});

describe('NL: диагностика', () => {
  it.each(['[Verb:werk]', '{subject:Ik}', '[aux:]', '[verb:kom|]', '[pronoun:|ik]',
    '{Subject: }', '[aux:heb', '{RegularVerb:werk', '{RegularVerb:[verb:gewerkt]}',
    '[verb:[verb:werk]]', '[target:ik|jij]', '[target:a] [target:b]', '{Subject:{Subject:Ik}}',
    '[aux:{IrregularVerb:heb]}', 'x}', 'a\\b'])('редактор отклоняет %s', source => {
    expect(() => parse(source)).toThrow(/Позиция \d+:/);
  });

  it('локализует несогласованные списки и цель', () => {
    expect(() => parse('[pronoun:Jij|U] [verb:a|b|c]')).toThrow(/Позиция 17:.*pronoun.*2.*verb.*3/);
    expect(() => parse('Ik [target:loop].', { word: 'werk' })).toThrow(/Позиция 4:.*target.*word/);
  });

  it('повреждённая роль отключает цвет поля, не уничтожая действие', () => {
    const phrase = read('{Subject:Ik} [aux:{Unknown:heb}].');
    expect(html(parts(phrase))).toBe('Ik heb.');
    expect(phrase[2].type).toBe('aux');
    expect(clean('[aux:{IrregularVerb:heb]')).toBe('heb');
    expect(clean('{Subject:Onze {Subject:leraar}}')).toBe('Onze leraar');
    expect(read('[pronoun:Jij|U] [verb:a|b|c]')).toBeNull();
    expect(read('[verb:werk')).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});

it('allows consecutive literal closing parentheses outside a legacy pronoun', () => {
  expect(clean('Ik (met Tom (en Ben)) kom.')).toBe('Ik (met Tom (en Ben)) kom.');
  expect(clean('((Jij|U)) [[gaat]] (met hen (en mij)).')).toBe('Jij gaat (met hen (en mij)).');
  expect(clean('[pronoun:{Subject:Jij|{Subject:U}] [verb:hebt|heeft].')).toBe('Jij hebt.');
});

describe('NL: палитра не меняет исходный текст и структуру упражнений', () => {
  const { displayParts, verbFormatter } = context.window.NlMarkup;
  const display = source => displayParts(parts(parse(source)));

  it('выделяет отдельные маркеры времени без учёта регистра, но не части слов', () => {
    const source = 'Vroeger, EERST! Toen, tijdens, TerWIjl — toenemen en eersteklas. ’s Avonds om 9 uur.';
    const output = display(source);
    expect(output.map(p => p.text).join('')).toBe(source);
    expect(output.filter(p => p.role === 'Time').map(p => p.text)).toEqual([
      'Vroeger', 'EERST', 'Toen', 'tijdens', 'TerWIjl', '’s Avonds', 'om 9 uur'
    ]);
    expect(display('{Subject:Zijn eerste les}')[0].role).toBe('Subject');
    expect(html(displayParts(parts(read('{Typo:Ik} werk vandaag.'))))).toBe('Ik werk vandaag.');
  });

  it('распознаёт hebben и zijn только в глагольной роли', () => {
    for (const word of 'heb hebben hebt heeft had hadden gehad ben bent is zijn Was waren geweest wees'.split(' ')) {
      expect(display('{IrregularVerb:' + word + '}')[0].role).toBe('HebbenZijn');
    }
    expect(html(display('zijn huis en zijn hond'))).toBe('zijn huis en zijn hond');
    expect(verbFormatter('{IrregularVerb:afwassen}')('was af')).not.toContain('nl-HebbenZijn');
    expect(verbFormatter('coach {IrregularVerb:worden}')('hij is coach geworden')).toBe(
      '<span class="nl-Subject">hij</span> <span class="nl-HebbenZijn">is</span> coach <span class="nl-IrregularVerb">geworden</span>');
    expect(verbFormatter('{RegularVerb:werken}')('heeft gewerkt')).toBe(
      '<span class="nl-HebbenZijn">heeft</span> <span class="nl-RegularVerb">gewerkt</span>');
  });
});
