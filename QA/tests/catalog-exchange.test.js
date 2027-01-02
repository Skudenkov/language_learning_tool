import { expect, it, vi } from 'vitest';
import { classic } from './classic.js';

const lessonId='M21_01';
function setup() {
  const catalog={}, results={}, importGroup=vi.fn();
  let manifest;
  const repo={user:'users/u',drafts:{en:{}},mine:{en:{}},readCatalog:async()=>catalog,
    request:vi.fn(async path=>path.includes('/exports/')?manifest:results)};
  const app=classic(['shared/shared','shared/nl-markup','shared/catalog','shared/sentence-grammar-nl',
    'shared/exchange-prompts','shared/exchange','shared/exchange-import'],
    {Account:{repo},CourseEditor:{importGroup,moderator:()=>true},downloadFile:vi.fn()});
  const C=app.CourseCatalog,E=app.Exchange;
  catalog.lessons=C.lessons();
  function publish(row,kind='vocab',lang='nl') {
    const proposal=C.proposal(row,kind,lang,catalog);
    for(const [type,items] of Object.entries(proposal))for(const [id,value] of Object.entries(items))
      (catalog[type] ||= {})[id]={...value,state:'active',version:1};
    const type=proposal.lexemes?'lexemes':'tasks';
    return catalog[type][Object.keys(proposal[type])[0]];
  }
  function packet(lang,mode,id,kind='lexemes') {
    const objects=E.components(catalog,[{kind,id}]).flat();
    const {file,items}=E.encode(catalog,lang,mode,objects);
    manifest={lang,mode,promptType:file.promptType,items};
    return file;
  }
  function generate(lang,words) {
    manifest={lang,mode:'generate',promptType:'generate.'+lang+'.2',
      items:Object.fromEntries(words.map((word,i)=>['W'+i,{kind:'word',word}]))};
    return {lang,batch:'B',sentences:[],entries:[]};
  }
  return {C,E,catalog,repo,importGroup,publish,packet,generate,results,run:file=>app.ExchangeImport.run(file,file.lang)};
}

function linked() {
  const a=setup();
  const lex=a.publish({id:'cat',word:'de kat',lessonId,ru:'кот',example:'Ik zie [target:de kat].',exampleRu:'Я вижу кота.'});
  const {sentenceId,senseId}=Object.values(lex.examples)[0];
  const sentence=a.catalog.sentences[sentenceId],link={lexemeId:'cat',senseId};
  sentence.targets={1:{...link,form:{formId:lex.lemmaFormId,text:'de kat'}}};
  const task=a.publish({id:'T',lessonId,build:{prompt:'Ik zie.',answers:['Ik zie de kat.'],sentenceId,targets:[1]},
    write:{prompt:'Schrijf',answers:['kat'],links:[link,{lexemeId:'cat'}]}},'sentences');
  delete task.stages.build.answers;
  a.catalog.tasks.archived={state:'archived'};
  return {...a,lex,task,sentence,sentenceId,senseId};
}

it('links the visible Dutch target to its form, then to its sense, and hides broken references',()=>{
  const {C,catalog,lex,sentence,senseId,task}=linked();
  const view=()=>C.views(catalog,'nl',{lessonId});
  expect(C.validate(catalog,'nl').has('task:T:write')).toBe(true);
  expect(view().sentences[0].build.joint.skills[1]).toBe('form:'+lex.lemmaFormId+':recognition');
  delete sentence.targets[1].form;
  expect(view().sentences[0].build.joint.skills[1]).toBe('sense:'+senseId+':recognition');
  sentence.targets[1].form={formId:'missing'};
  expect(()=>C.validate(catalog,'nl')).toThrow('entryRef');
  expect(view().sentences[0].build).toBeUndefined();
  sentence.state='archived';
  expect(view().vocab[0].contextExamples).toEqual([]);
  expect(()=>C.validate(catalog,'nl')).toThrow('Неизвестная фраза');
  delete task.markup;
  delete lex.markup;
  expect(view()).toEqual({sentences:[],verbs:[],vocab:[]});
});

it('preserves stable references for legacy verbs without explicit groups or complete examples',()=>{
  const {C,publish,catalog}=setup();
  const nl=publish({id:'V',lessonId,lemma:'gaan',ru:'идти',auxiliary:'hebben / zijn',presIk:'ga',hasPerfectum:false},'verbs');
  delete nl.groups;
  const [verb]=C.views(catalog,'nl',{lessonId}).verbs;
  expect(verb.auxiliary).toEqual(['hebben','zijn']);
  expect(verb.targets['ott:ik'].spelling).toBe('form:'+nl.grammar.slots.presIk[0]+':spelling');
  expect(verb.targets['perfectum:perfectum']).toBeUndefined();
  const en=C.proposal({v1:'go',v2:'',translation:'идти',examples:[null,{}, {en:'I go.'},{text:'Go!',nl:'Ga!'}]},'verbs','en',{});
  const v=Object.values(en.lexemes)[0];
  delete v.groups;
  expect(C.views(en,'en').verbs[0].examples).toMatchObject([{nl:'I go.'},{text:'Go!',nl:'Ga!'}]);
  expect(C.groupTarget(v,'v1','spelling')).toBe('form:'+v.lemmaFormId+':spelling');
  expect(()=>C.proposal({word:'chat',ru:'кот',example:'[target:chat]'},'vocab','fr',{})).toThrow('обычный текст');
  expect(Object.keys(C.proposal({build:{prompt:'Ga',answers:['Ga!']}},'sentences','nl',{}).tasks)[0]).toMatch(/^T_/);
  expect(C.normalize()).toBe('');
});

it('compares copies by owned IDs, never revives archived or redirected objects from a local edit',()=>{
  const {C,catalog,lex,task}=linked();
  expect(C.matches(catalog,'tasks','copy',task)).toBe('Полные дубли');
  expect(C.matches({},'tasks','copy',{topic:'Topic'})).toBe('Нет совпадений');
  const draft={kind:'lexemes',entityId:'cat',proposed:{lexemes:{cat:lex}}};
  expect(C.alreadyPublished(catalog,draft)).toBe(true);
  expect(C.alreadyPublished(catalog,{...draft,privatePractice:true})).toBe(true);
  catalog.lexemes.cat.state='archived';
  catalog.aliases={tasks:{T:{toId:'other'}}};
  const sources=new Map();
  C.overlay(catalog,{draft:{...draft,proposed:{lexemes:{cat:lex},tasks:{T:task}}}},null,sources);
  expect(sources.size).toBe(0);
});

it('reviews several verb forms, translation and a new example atomically without mutating the source',async()=>{
  const {publish,packet,run,importGroup,catalog}=setup();
  publish({id:'V',lemma:'gaan',lessonId,ru:'идти',forms:{pastSg:['ging','ginge'],pastPl:'gingen'}},'verbs');
  const file=packet('nl','review','V'),row=file.entries[0];
  row.lemma='{IrregularVerb:gaan}';
  row.forms.pastSg=['ging','ging ook'];
  row.forms.pastPl='gingen ook';
  const example={text:'Ik [verb:ging].',ru:'Я шёл.'};
  Object.assign(row.senses[0],{ru:['ходить','идти'],lesson:null,newExample:example});
  expect(await run(file)).toEqual({updated:1,skipped:0,errors:[]});
  const proposal=importGroup.mock.calls[0][3],v=proposal.lexemes.V;
  expect(v.forms[v.grammar.slots.pastSg[1]].text).toBe('ging ook');
  expect(v.forms[v.lemmaFormId].text).toBe(row.lemma);
  expect(Object.values(v.senses)[0]).toMatchObject({ru:row.senses[0].ru,outsideCourse:true});
  expect(proposal.sentences[Object.values(v.examples)[0].sentenceId]).toMatchObject(example);
  expect(catalog.lexemes.V.examples).toBeUndefined();
  for(const [patch,reason] of [
    [{forms:{pastSg:'ging'}},'Потеряны формы'],[{senses:[]},'Потеряно значение'],
    [{senses:[{...row.senses[0],ru:[' ']}]},'Пустой перевод'],
    [{senses:[{...row.senses[0],newExample:{...example,ownerUid:'x'}}]},'Некорректный новый пример']
  ])expect((await run({...file,entries:[{...row,...patch}]})).errors[0]).toContain(reason);
  expect(importGroup).toHaveBeenCalledTimes(1);
});

it('keeps task, linked phrase and word in a single import and checks external dependency versions',async()=>{
  const {packet,run,importGroup,sentenceId,lex}=linked();
  const file=packet('nl','remark','cat');
  const [word,task]=file.entries;
  expect(word.taskRefs).toEqual([task.ref]);
  expect(task.build.sentenceRef).toBe(file.sentences[0].ref);
  task.build.prompt='{Subject:Ik} zie.';
  file.sentences[0].text='{Subject:Ik} zie [target:de kat].';
  expect(await run(file)).toMatchObject({updated:1,errors:[]});
  expect(importGroup.mock.calls[0][3].sentences[sentenceId].text).toBe(file.sentences[0].text);
  const external=packet('nl','remark','T','tasks');
  external.entries[0].build.prompt=task.build.prompt;
  lex.version++;
  expect((await run(external)).errors[0]).toContain('Связанная лексема');
  expect(importGroup).toHaveBeenCalledTimes(1);
});

it('allows markup on inline task answers but forbids changing the instruction or moving text',async()=>{
  const {publish,packet,run,importGroup}=setup();
  publish({id:'T',build:{prompt:'Ik ga.',instruction:'Начни с Ik',answers:['Ik ga.']}},'sentences');
  const file=packet('nl','remark','T','tasks'),part=file.entries[0].build;
  part.answers[0]='{Subject:Ik} ga.';
  expect(await run(file)).toMatchObject({updated:1,errors:[]});
  expect(importGroup.mock.calls[0][3].tasks.T.stages.build.answers).toEqual(part.answers);
  part.prompt='Ik loop.';
  expect((await run(file)).errors[0]).toContain('Изменён текст');
  part.instruction='Другая';
  expect((await run(file)).errors[0]).toContain('Изменена инструкция');
});

it('validates plain French examples, opaque labels, issues and repeated imports',async()=>{
  const {publish,packet,run,results,E}=setup();
  publish({id:'F',word:'chat',ru:'кот',example:'chat'},'vocab','fr');
  const file=packet('fr','complete','F'),phrase=file.sentences[0];
  Object.assign(phrase,{text:'Le chat dort.',ru:'Кот спит.',form:{base:'chat',text:'chat'}});
  expect(await run(file)).toMatchObject({updated:1,errors:[]});
  phrase.text='Le [target:chat] dort.';
  expect((await run(file)).errors[0]).toContain('обычный текст FR');
  const review=packet('fr','review','F'),ref=review.entries[0].ref;
  expect((await run({...review,entries:[],issues:[{ref},{ref:'unknown'}]})).errors.join(' ')).toMatch(/Чужая метка.*Не указана причина/);
  expect((await run({...review,entries:[...review.entries,...review.entries]})).errors[0]).toContain('Повтор метки');
  expect((await run({...review,entries:[],sentences:[...review.entries,...review.sentences]})).errors[0]).toContain('Неверный тип');
  for(const row of [...review.entries,...review.sentences])results[row.ref]={result:E.canonical(row)};
  expect((await run(review)).skipped).toBe(1);
  review.sentences[0].text='autre';
  expect((await run(review)).errors[0]).toContain('Уже применён');
});

it('generates only complete, unambiguous rows and preserves the explanation of a French plural',async()=>{
  const {generate,run,results,importGroup,E}=setup();
  const file=generate('fr',['chat','chien','absent','double','vide']);
  const cat={word:'chat',kind:'vocab',ru:'кот',form:{text:'chats',number:'pl'},example:'Deux chats.',exampleRu:'Два кота.'};
  file.entries=[cat,{...cat,word:'chien',form:{text:'chien',slot:1}},{word:'double'},{word:'double'},{word:'vide',kind:'vocab',ru:' '}, {word:'inconnu'}];
  const report=await run(file);
  expect(report.updated).toBe(1);
  for(const error of ['Нет ответа','Повтор слова','пояснение формы','Неизвестное слово','Нужен перевод'])
    expect(report.errors.join(' ')).toContain(error);
  expect(Object.values(importGroup.mock.calls[0][3].sentences)[0].form).toEqual(cat.form);
  results.W0={result:E.canonical(cat)};
  expect((await run(file)).skipped).toBe(1);
  cat.ru='кошка';
  expect((await run(file)).errors.join(' ')).toContain('Уже применён');
});

it('normalizes alternatives, separates personal matches and respects the byte limit on generated lists',async()=>{
  const {publish,repo,E,catalog}=setup();
  publish({id:'A',word:'run',ru:'бежать'},'vocab','en');
  const other=publish({id:'B',word:'jog',ru:'бегать'},'vocab','en');
  catalog.lexemes.B.state='archived';
  catalog.aliases={lexemes:{B:{toId:'A'}}};
  repo.mine.en={pending:{status:'changes',proposed:{lexemes:{B:other}}},rejected:{status:'rejected'}};
  expect(E.keys('1/2','en')).toEqual(['1/2']);
  expect(E.keys('https://example.test/a','en')).toHaveLength(1);
  const {files,matches}=await E.compare({lang:'en',words:['jog','to run','run','a'.repeat(36000),'b'.repeat(36000)]},'en');
  expect(matches).toEqual(['jog']);
  expect(files.map(f=>f.filename)).toEqual(['missing-1.json','found-1.json','missing-2.json','found-2.json']);
  expect(JSON.parse(files[1].json).entries.map(x=>x.word)).toEqual(['run']);
  catalog.aliases.lexemes.A={toId:'B'};
  await expect(E.compare({lang:'en',words:['run']},'en')).rejects.toThrow('Цикл');
});

it('rejects a second example for the same sense and preserves fallback NL sentence text on a review',async()=>{
  const {publish,catalog,packet,run,importGroup}=setup();
  const lex=publish({id:'V',lessonId,word:'kat',ru:'кошка',example:'De kat.',exampleRu:'Кошка.'});
  const ex=Object.values(lex.examples)[0];
  const phrase=catalog.sentences[ex.sentenceId];
  phrase.nl=phrase.text;
  delete phrase.text;
  const file=packet('nl','review','V'),sense=file.entries[0].senses[0];
  sense.newExample={text:'Een kat.',ru:'Кот.'};
  expect((await run(file)).errors[0]).toContain('Некорректный новый пример');
  delete sense.newExample;
  file.sentences[0].text='De [target:kat].';
  expect(await run(file)).toMatchObject({updated:1,errors:[]});
  const saved=importGroup.mock.calls[0][3].sentences[ex.sentenceId];
  expect(saved).toMatchObject({text:'De [target:kat].',context:{sourceField:'nl'}});
  expect(saved.nl).toBeUndefined();
});
