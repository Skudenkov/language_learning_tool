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
  });

  it('общая форма применяется к каждому варианту независимо от порядка слов', () => {
    for (const source of ['[verb:Kom] [pronoun:{Subject:jij}|{Subject:je}]?']) {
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
    expect(() => parse('[target:ik]', { rolesOnly: true })).toThrow(/только роли/);
  });

  it.each(['[[kom]]', '{{heb}}', '((Ik))', '{HebbenZijn:heb}', '[target#1:a]', '[verb#0:x]',
    '[verb#01:a] [verb#1:b]', '[verb#1:a] [verb#3:b]', '[verb:a] [aux#2:b]',
    '[pronoun#1:Ik]', '[verb#1:a] [aux#1:b]', '[aux#1:a] [verb#2:b]',
    '[verb#1:a|b] [aux#2:x|y|z]', '[target#1:a|b] [target#2:c]'])('NL-2 отклоняет %s', source => {
    expect(() => parse(source)).toThrow(/Позиция/);
    expect(read(source)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('проверяет версию, принадлежность значений и полноту описи', () => {
    const { parseRecord } = context.window.NlMarkup;
    const record = { text: '[target#1:boek] [target#2:broer]' };
    expect(() => parseRecord(record)).toThrow(/NL-2/);
    record.markup = 'NL-2';
    expect(() => parseRecord(record)).toThrow(/targets/);
    record.targets = [1,2].map(group => ({group, entryRef:'L'+group, senseRef:'S'+group}));
    const check = () => parseRecord(record, 'text', {hasSense:(l,s) => l[1] === s[1]});
    expect(check()).toHaveLength(3);
    record.targets[1].senseRef = 'S1';
    expect(check).toThrow(/senseRef/);
  });
});

it('собирает разрывную и независимую цели без изменения исходного текста', () => {
  const segments = parse('[verb#1:{IrregularVerb:Doe}] {Subject:jij} [target#2:het licht] in de keuken [verb#1:{IrregularVerb:aan}]?');
  const mask = (...groups) => context.window.NlMarkup.exercise(segments, 0, groups);
  expect(mask(1).maskedText).toBe('______ jij het licht in de keuken ______?');
  expect(mask(2).maskedText).toBe('Doe jij ______ in de keuken aan?');
  expect(mask(1,2).maskedText).toBe('______ jij ______ in de keuken ______?');
  expect(mask().groups.get(1).answer).toBe('Doe … aan');
  expect(mask().groups.get(2).fragments).toEqual(['het licht']);
  expect(() => mask(3)).toThrow(/нет цели/);
});

it('выбирает общий индекс до сборки групп', () => {
  const segments = parse('[pronoun:{Subject:Ik}|{Subject:Wij}] [aux#2:{IrregularVerb:heb}|{IrregularVerb:hebben}] een brief [verb#1:{IrregularVerb:geschreven}].');
  for (const [i,text] of ['Ik heb','Wij hebben'].entries()) {
    const view = context.window.NlMarkup.exercise(segments,i,[2]);
    expect(view.plainText).toBe(text+' een brief geschreven.');
    expect(view.maskedText).toBe(text.split(' ')[0]+' ______ een brief geschreven.');
    expect(view.groups.get(1).answer).toBe('geschreven');
  }
});

describe('NL: палитра не меняет исходный текст и структуру упражнений', () => {
  const { displayParts, verbFormatter } = context.window.NlMarkup;
  const display = source => displayParts(parts(parse(source)));

  it('выделяет только явное время и учитывает контекст was', () => {
    expect(html(display('morgen {Time:in de toekomst}'))).toBe('morgen <span class="nl-Time">in de toekomst</span>');
    expect(display('{Subject:Zijn ouders} {IrregularVerb:zijn} thuis.').map(p=>p.role))
      .toEqual(['Subject',null,'HebbenZijn',null]);
    expect(display('{IrregularVerb:was} de pannen {IrregularVerb:af}')[0].role).toBe('IrregularVerb');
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
