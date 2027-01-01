import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {test, expect} from 'vitest';

const scope=vm.createContext({crypto:{randomUUID},structuredClone});
scope.window=scope;
for(const name of ['shared','nl-markup','fsrs','catalog','learning']) {
  vm.runInContext(readFileSync(new URL('../../js/shared/'+name+'.js',import.meta.url),'utf8'),scope);
}
const {CourseCatalog:C,Learning:A}=scope;
test('Статистика разделяет языки и режимы и считает все формы одного ответа за одну попытку',()=>{
  const right={correct:true},wrong={correct:false};
  const answer={lang:'en',mode:'irregular',effects:{past:right,participle:right}};
  const stats=A.countAnswers({},[answer,{...answer,lang:'nl'},{...answer,mode:'spelling'}]);
  const queue={stats,events:[{...answer,effects:{past:right,participle:wrong}}]};
  expect(A.score(queue,'en','irregular')).toEqual({correct:1,total:2});
  expect(A.score(queue,'en','spelling')).toEqual({correct:1,total:1});
  expect(A.score(queue,'nl','irregular')).toEqual({correct:1,total:1});
  expect(A.score(queue,'fr','irregular')).toEqual({correct:0,total:0});
  expect(stats['en/irregular']).toEqual({correct:1,total:1});
});
const bank=()=>({lessons:C.lessons(),lexemes:{L_bank:{markup:'NL-2',grammar:{pos:'noun'},lemmaFormId:'F_bank',forms:{F_bank:{text:'de bank'}},
  senses:{S_seat:{ru:['скамья','скамейка'],lessonId:'M21_03',cue:'парк'},S_money:{ru:['банк'],lessonId:'S21_05',cue:'деньги'}}}}});
test('MU-04: independent levels, shared spelling, independent recognition',()=>{
  const catalog=bank(),positions={Mond:{lessonId:'M21_03'},Schrif:{lessonId:'S21_02'}};
  const progress={'form:F_bank:spelling':{reps:9},'sense:S_seat:recognition':{reps:5}};
  const words=()=>C.views(catalog,'nl',{positions,progress}).vocab;
  expect(words().map(v=>v.ru)).toEqual(['скамья / скамейка']);
  catalog.lessons.M22_01={track:'Mond',levelOrder:2,number:1,level:'2.2'};
  positions.Mond.lessonId='M22_01';positions.Schrif.lessonId='S21_05';
  expect(words().map(v=>v.fsrs.spelling.reps)).toEqual([9,9]);
  expect(words().map(v=>v.fsrs.recognition?.reps)).toEqual([5,undefined]);
  positions.Mond.lessonId='M21_01';
  expect(words().map(v=>v.ru)).toEqual(['банк']);
  expect(progress['sense:S_seat:recognition'].reps).toBe(5);
});
test('MU-05: fifteen additions are new; future private draft stays hidden',()=>{
  const catalog={lessons:C.lessons(),lexemes:{}},positions={Mond:{lessonId:'M21_07'}};
  const make=(i,lessonId)=>C.proposal({word:'woord '+i,ru:'слово '+i,lessonId},'vocab','nl',catalog);
  for(let i=0;i<15;i++)Object.assign(catalog.lexemes,make(i,'M21_01').lexemes);
  const own=C.overlay(catalog,{draft:{entityId:'L_draft',proposed:make(16,'M21_08')}});
  const words=C.views(own,'nl',{positions}).vocab;
  expect(words).toHaveLength(15);
  expect(words.every(v=>!v.fsrs.recognition)).toBe(true);
  positions.Mond.lessonId='M21_08';
  expect(C.views(own,'nl',{positions}).vocab).toHaveLength(16);
  expect(C.views(catalog,'nl',{positions}).vocab).toHaveLength(15);
});
test('NL: без урока — только редактор; назначение урока сохраняет формы, примеры и цели прогресса',()=>{
  const catalog=bank(),row={entityId:'L_later',lemma:'gaan',ru:'идти',forms:{pastSg:'ging'},examples:[{nl:'Ik [verb:ging].'}]};
  expect(()=>C.proposal(row,'verbs','nl',catalog)).toThrow(/урок/);
  const proposed=C.proposal({...row,lessonPending:true},'verbs','nl',catalog);
  const own=C.overlay(catalog,{L_later:{entityId:'L_later',proposed}});
  expect(()=>C.validate(own,'nl')).toThrow(/урок/);
  const targets=C.validate(own,'nl',{privateDrafts:true});
  const positions={Mond:{lessonId:'M21_12'},Schrif:{lessonId:'S21_12'}};
  expect(C.views(own,'nl',{positions}).verbs).toHaveLength(0);
  const [v]=C.views(own,'nl',{editor:true}).verbs;
  expect(v.lessonPending).toBe(true);
  const edited=C.proposal({...v,lesson:'1 Mond (2.1)'},'verbs','nl',own);
  const next=C.overlay(catalog,{L_later:{entityId:'L_later',proposed:edited}});
  expect([...C.validate(next,'nl')]).toEqual([...targets]);
  const [visible]=C.views(next,'nl',{positions}).verbs;
  expect(visible.lessonPending).toBeUndefined();
  expect(visible.forms).toEqual(v.forms);
  expect(visible.examples).toEqual(v.examples);
  expect(visible.targets).toEqual(v.targets);
});
test('MU-08: explicit references but not vocabulary constrain a task',()=>{
  const catalog=bank();
  Object.assign(catalog,C.proposal({entityId:'T_task',lessonId:'M21_04',build:{prompt:'Мы',answers:['Wij zoeken een onbekend woord.']},
    write:{prompt:'Он',answers:['Hij gaat.','Hij komt.']}},'sentences','nl',catalog));
  expect(C.validate(catalog,'nl').has('task:T_task:write')).toBe(true);
  const view=C.views(catalog,'nl',{lessonId:'M21_04'});
  expect(view.vocab).toHaveLength(0);
  expect(view.sentences[0].write.answers).toHaveLength(2);
  catalog.tasks.T_task.stages.write.links=[{formId:'F_missing'}];
  expect(()=>C.validate(catalog,'nl')).toThrow(/ссылка/);
});
test('MU-09: immutable decision supersedes old draft, not later edits',()=>{
  const catalog=bank(),entry={entityId:'L_bank',draftVersion:1,createdAt:1,proposed:C.proposal({entityId:'L_bank',senseId:'S_money',
    lessonId:'S21_05',word:'de bank',ru:'новое'},'vocab','nl',catalog)};
  const read=(status,version)=>C.overlay(catalog,{d:{...entry,version}},{q:{...entry,status}}).lexemes.L_bank.senses.S_money.ru[0];
  for(const s of ['pending','changes','rejected'])expect(read(s,1)).toBe('новое');
  for(const s of ['duplicate','approved'])expect(read(s,1)).toBe('банк');
  expect(read('approved',2)).toBe('новое');
  expect(Object.keys(entry.proposed.lexemes.L_bank.senses)).toHaveLength(2);
});
test('MU-10/13: transitive alias, lower grade once, deterministic ties and retention',()=>{
  const aliases={a:{toId:'b'},b:{toId:'c'}};
  const event=(eventId,effects,requestRetention)=>({eventId,effects,occurredAt:1800000000000,requestRetention,schedulerVersion:1});
  const first=event('A',{a:{rating:1},c:{rating:4}},0.88),second=event('B',{b:{rating:3}},0.96);
  const expected=A.project({},[event('A',{c:{rating:1}},0.88),event('B',{c:{rating:3}},0.96)]);
  const actual=A.project({},[second,first,second],aliases);
  expect(actual).toEqual({c:{...expected.c,lastSourceId:'b'}});
  expect(actual.c.reps).toBe(2);
  expect(()=>A.resolve({...aliases,c:'a'},'a')).toThrow(/Цикл/);
  const seed={lastReview:10,reps:3,due:100};
  expect(()=>A.seed([seed,seed,{...seed,due:20}])).toThrow(/выбор/);
  expect(A.seed([seed,{...seed,lastReview:11,reps:1}]).reps).toBe(1);
});
test('MU-11: shared data never include personal profiles, nested flags or credentials',()=>{
  expect(C.content({fsrs:{reps:4},examples:[{text:'Zin',flagged:true,settings:{},idToken:'demo'}]})).toEqual({examples:[{text:'Zin'}]});
  expect(C.target('sense','x:y','recognition')).not.toBe(C.target('sense','x%3Ay','recognition'));
  for(const k of ['0','a/b','a.b','__proto__','a#'])expect(C.valid(k)).toBe(false);
});

test('Full duplicates ignore local IDs but keep markup and example boundaries',()=>{
  const catalog={lessons:C.lessons(),lexemes:{},sentences:{}};
  const make=example=>C.proposal({word:'de bank',ru:'банк',example,exampleRu:'Я вижу банк.',lessonId:'M21_01'},'vocab','nl',catalog);
  const a=make('Ik zie [target:de bank].');
  const [id,lex]=Object.entries(a.lexemes)[0];
  catalog.lexemes[id]={...lex,state:'active',version:7,authorUid:'author'};
  catalog.sentences=a.sentences;
  const match=other=>C.matches(catalog,'lexemes',Object.keys(other.lexemes)[0],Object.values(other.lexemes)[0],other);
  expect(match(a)).toBe('Нет совпадений');
  expect(match(make('Ik zie [target:de bank].'))).toBe('Полные дубли');
  expect(match(make('{Subject:Ik} zie [target:de bank].'))).toBe('Кандидаты');
});

test('Frozen initial review includes only pending submissions at transition',async()=>{
  const {initialReview}=await import('../../scripts/initial-review.mjs');
  const languages={en:{},fr:{},nl:{submissions:{u:{one:{status:'pending'},two:{status:'changes'}}}}};
  const tree={control:{mode:'maintenance',activeDatasetId:'ds',schemaVersion:2},datasets:{ds:{meta:{state:'ready'},languages}}};
  const snapshot=initialReview(tree)['datasets/ds/languages/nl/initialReview'];
  languages.nl.submissions.u.three={status:'pending'};
  expect(snapshot.u).toEqual({one:true});
  languages.nl.initialReview=snapshot;
  expect(()=>initialReview(tree)).toThrow(/уже создан/);
});

test('Exchange exports the graph once, verifies templates, and partitions by size',()=>{
  for(const name of ['exchange-prompts','exchange'])vm.runInContext(readFileSync('js/shared/'+name+'.js','utf8'),scope);
  scope.TextEncoder=TextEncoder;
  const E=scope.Exchange;
  const catalog={lessons:C.lessons(),lexemes:{},sentences:{}};
  const selection=[];
  for(let i=0;i<101;i++){
    const proposed=C.proposal({word:'woord '+i,ru:'слово',example:'{Subject:Ik} zie [target:woord '+i+'].',lessonId:'M21_01'},'vocab','nl',catalog);
    Object.assign(catalog.lexemes,proposed.lexemes);Object.assign(catalog.sentences,proposed.sentences);
    selection.push({id:Object.keys(proposed.lexemes)[0],kind:'lexemes'});
  }
  const packets=E.split(catalog,'nl','remark',E.components(catalog,selection));
  expect(packets.map(p=>p.file.entries.length)).toEqual([50,50,1]);
  expect(packets[0].file.prompt).toBe(scope.ExchangePrompts['remark.nl.2']);
  expect(packets[0].file.sentences).toHaveLength(50);
  expect(JSON.stringify(packets[0].file)).not.toContain(selection[0].id);
  expect(()=>E.prompt('bad','nl')).toThrow();
});
