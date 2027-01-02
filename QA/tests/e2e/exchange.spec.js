import {readFile} from 'node:fs/promises';
import {test,expect,seed,openApp,inlineWork,installCoverage,collectCoverage} from './fixtures.js';
async function download(page,button){
  const pending=page.waitForEvent('download');
  await button.click();
  return JSON.parse(await readFile(await (await pending).path(),'utf8'));
}
async function upload(page,data){
  await page.locator('#import-status').evaluate(el=>el.textContent='');
  await page.setInputFiles('#file-import',{name:'reply.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await expect(page.locator('#import-status')).not.toBeEmpty();
  return page.locator('#import-status').innerText();
}
const words=[{id:'L1',word:'boek',ru:'книга',example:'Ik lees een [target:boek].',exampleRu:'Я читаю книгу.'},
  {id:'L2',word:'krant',ru:'газета',example:'Ik lees een [target:krant].',exampleRu:'Я читаю газету.'}];
test('remark: independent errors, no-op, retries and different replay',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',words);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const file=await download(page,page.locator('#btn-export-json'));
  expect(file.entries).toHaveLength(2);
  expect(file.promptType).toBe('remark.nl.2');
  expect(await upload(page,file)).toContain('Пропущено: 2');
  file.sentences[0].text='{Subject:Ik} lees een [target:boek].';
  file.sentences[1].text='Ik lees [target:een krant].';
  mockBackend.loseConfirmation=true;
  expect(await upload(page,file)).toContain('Обновлено: 1 · Пропущено: 0 · Ошибок: 1');
  file.sentences[1].text='{Subject:Ik} lees een [target:krant].';
  expect(await upload(page,file)).toContain('Обновлено: 1 · Пропущено: 1 · Ошибок: 0');
  expect(await upload(page,file)).toContain('Пропущено: 2');
  file.sentences[0].text='Ik lees een [target:boek].';
  expect(await upload(page,file)).toContain('другой результат');
  expect(Object.keys(mockBackend.dataset.languages.nl.catalog.changes)).toHaveLength(2);
});
test('review: only visible saved comments; publishing clears note and consumes batch atomically',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',words);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  await inlineWork(page,'review');
  const work=page.locator('#dictionary-main');
  await work.locator('#work-head').getByText('Каталог',{exact:true}).click();
  await work.locator('#work-head').getByPlaceholder('Поиск').fill('krant');
  const note=work.getByLabel('Комментарий к записи');
  await note.fill('Исправь пример');
  await note.blur();
  const file=await download(page,work.getByRole('button',{name:'Выгрузить на доработку (1)'}));
  expect(file.entries[0].comment).toBe('Исправь пример');
  file.sentences[0].text='{Subject:Ik} {IrregularVerb:lees} een [target:krant] {Time:vandaag}.';
  expect(await upload(page,file)).toContain('Обновлено: 1');
  expect(mockBackend.dataset.languages.nl.reviewNotes.catalog.lexemes.L2.text).toBe('');
  expect(await upload(page,file)).toContain('Пропущено: 1');
});

test('B.6 stale note leaves proposal untouched; refreshed export preserves original author and snapshot',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de fiets');
  await page.locator('#f-ru').fill('велосипед');
  await page.locator('#f-example').fill('Ik koop [target:de fiets].');
  await page.locator('#f-example-ru').fill('Я покупаю велосипед.');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const lang=mockBackend.dataset.languages.nl;
  const [entry]=Object.values(lang.submissions.learner);
  const old=structuredClone(entry.proposed);
  await openApp(page,url,'teacher');
  await page.locator('[data-tab=nl-ru]').click();
  await inlineWork(page,'review');
  const work=page.locator('#dictionary-main'),note=work.getByLabel('Комментарий к записи');
  const take=async text=>{
    await note.fill(text);
    await note.blur();
    const file=await download(page,work.getByRole('button',{name:'Выгрузить на доработку (1)'}));
    file.sentences[0].text='[target:{Subject:De fietsen}] {IrregularVerb:staan} buiten.';
    file.sentences[0].ru='Велосипеды стоят на улице.';
    return file;
  };
  const stale=await take('Дай множественное число');
  const current=await take('Дай пример с De fietsen');
  expect(await upload(page,stale)).toContain('Ошибок: 1');
  expect(entry.status).toBe('pending');
  expect(await upload(page,current)).toContain('Обновлено: 1');
  expect(entry.status).toBe('approved');
  expect(entry.proposed).toEqual(old);
  expect(lang.catalog.lexemes[entry.entityId].authorUid).toBe('learner');
  expect(await upload(page,current)).toContain('Пропущено: 1');
});

test('B.1 variants, homonyms, deduplication and two empty files',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',[{word:'de/het pad',ru:'тропа'},{word:'de lijst',ru:'список'},{word:'de lijst',ru:'рама'}]);
  await openApp(page,'/Dictionary%20app.html');
  const compare=words=>page.evaluate(async words=>{
    const {files}=await Exchange.compare({lang:'nl',words},'nl');
    return files.map(f=>JSON.parse(f.json));
  },words);
  const [missing,found]=await compare(['de pad','het pad','de lijst','huis','HUIS']);
  expect(missing.words).toEqual(['huis']);
  expect(found.entries).toHaveLength(3);
  expect(missing.batch).not.toBe(found.batch);
  expect(await compare([])).toMatchObject([{words:[]},{entries:[]}]);
});

test('B.3: one submission for two meanings, replay does not duplicate it',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=nl-ru]').click();
  const batch=await page.evaluate(async()=>JSON.parse((await Exchange.compare({lang:'nl',words:['de bank']},'nl')).files[0].json).batch);
  const reply={lang:'nl',batch,entries:[{kind:'vocab',markup:'NL-2',word:'de bank',senses:[
    {ru:'скамья',example:'Ik zit op [target:de bank].',exampleRu:'Я сижу на скамье.'},
    {ru:'банк',example:'Ik ga naar [target:de bank].',exampleRu:'Я иду в банк.'}
  ]}]};
  expect(await upload(page,reply)).toContain('Обновлено: 1');
  expect(await upload(page,reply)).toContain('Пропущено: 1');
  const entries=Object.values(mockBackend.dataset.languages.nl.submissions.learner);
  expect(entries).toHaveLength(1);
  expect(Object.keys(entries[0].proposed.lexemes[entries[0].entityId].senses)).toHaveLength(2);
});

test('B.7 complete adds a translation, but does not replace a complete sentence',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',[{...words[0],exampleRu:''}]);
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=nl-ru]').click();
  const file=await page.evaluate(async()=>JSON.parse((await Exchange.compare({lang:'nl',words:['boek']},'nl')).files[1].json));
  const sentence=file.sentences[0],original=sentence.text;
  sentence.text='Ik koop een [target:boek].';
  expect(await upload(page,file)).toContain('Ошибок: 1');
  sentence.text=original;sentence.ru='Я читаю книгу.';
  expect(await upload(page,file)).toContain('Обновлено: 1');
});

test('5.3 / 6: found → two independent submissions, linked build and plural second example',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',[{...words[0],word:'het boek',example:'Anna leest [target:het boek].'}]);
  seed(page,'Irregular_verbs_nl',[{id:'V1',lemma:'schrijven',ru:'писать',auxiliary:['hebben'],
    forms:{pastSg:'schreef',participle:'geschreven'},examples:[
      {text:'Gisteren [verb:schreef] ik.',ru:'Вчера я писал.',tense:'ovt',slot:'sg'},
      {text:'Wij [aux#2:hebben] [verb#1:geschreven].',ru:'Мы написали.',tense:'perfectum'}]}]);
  const lang=mockBackend.dataset.languages.nl,c=lang.catalog,lex=c.lexemes.L1;
  const senseId=Object.keys(lex.senses)[0];
  lex.senses.S2={ru:['книга учёта','гроссбух'],cue:'бухгалтерия',outsideCourse:true};
  lex.examples.X2={senseId,sentenceId:'N2',order:1};
  c.sentences.N2={markup:'NL-2',state:'active',version:1,authorUid:'teacher',text:'{Subject:De boeken} liggen op tafel.'};
  seed(page,'Sentence_tasks_nl',[{id:'T1',build:{prompt:'Анна читает книгу.',answers:['Anna leest het boek.'],links:[{lexemeId:'L1',senseId}]}}]);
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=nl-ru]').click();
  const file=await page.evaluate(async()=>JSON.parse((await Exchange.compare({lang:'nl',words:['het boek','schrijven']},'nl')).files[1].json));
  expect(file.entries.map(e=>e.kind).sort()).toEqual(['task','verbs','vocab']);
  const task=file.entries.find(e=>e.kind==='task');
  expect(file.entries.find(e=>e.kind==='vocab').taskRefs).toEqual([task.ref]);
  task.build.answers[0]='{Subject:Anna} {IrregularVerb:leest} het boek.';
  const plural=file.sentences.find(s=>s.text.includes('boeken'));
  plural.text='[target:{Subject:De boeken}] {IrregularVerb:liggen} op tafel.';
  plural.ru='Книги лежат на столе.';
  const past=file.sentences.find(s=>s.text.startsWith('Gisteren'));
  past.text=past.text.replace('Gisteren','{Time:Gisteren}');
  expect(await upload(page,file)).toContain('Обновлено: 2 · Пропущено: 0 · Ошибок: 0');
  const pending=Object.values(lang.submissions.learner);
  expect(pending).toHaveLength(2);
  const a=pending.find(s=>s.entityId==='L1').proposed;
  expect(a.tasks.T1.stages.build.answers).toEqual(task.build.answers);
  expect(a.lexemes.L1.senses.S2).toEqual(lex.senses.S2);
  expect(a.sentences.N2.ru).toBe(plural.ru);
  expect(c.sentences.N2.ru).toBeUndefined();
  await openApp(page,'/trainer.html');
  const result=await page.evaluate(()=>{
    state.lang='nl';state.mode='context';state.category='Все слова';
    const card=getActiveVocab().find(v=>v.entityId==='L1' && v.contextExamples.length===2);
    const ex=card.contextExamples[1];
    const exercise=buildVocabTask({...card,example:ex.text,exampleRu:ex.ru},'context');
    return [exercise.correctText,exercise.maskedParts.map(p=>p.text).join(''),getFilteredCards().length];
  });
  expect(result).toEqual(['De boeken','______ liggen op tafel.',1]);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  const work=page.locator('#dictionary-main');
  const field=work.locator('.wb-table>tbody>tr').filter({hasText:'het boek'}).getByLabel('Комментарий к записи');
  await field.fill('Проверить сборку');
  await field.blur();
  await work.getByRole('button',{name:'Опубликовать без замечаний (1)'}).click();
  await expect(page.locator('#inbox-count')).toHaveText('1');
  expect(pending.find(s=>s.entityId==='V1').status).toBe('approved');
  expect(c.tasks.T1.version).toBe(1);
});

test('5.3 / 12: 101 words → 50 + 50 + 1 and both links per portion',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await inlineWork(page);
  const work=page.locator('#dictionary-main');
  const words=Array.from({length:101},(_,i)=>'nieuw'+i);
  await work.getByLabel('Сверить список').setInputFiles({name:'words.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({lang:'nl',words}))});
  await expect(work.locator('a[download]')).toHaveCount(6);
  const files=await work.locator('a[download]').evaluateAll(nodes=>Promise.all(nodes.map(async n=>(await fetch(n.href)).json())));
  expect(files.map(f=>f.words?.length ?? f.entries.length)).toEqual([50,0,50,0,1,0]);
  expect(new Set(files.map(f=>f.batch)).size).toBe(6);
});

test('5.3 / 3, 5: repair a missing role delimiter, reject changed prompt and ambiguous repairs',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',words);
  const c=mockBackend.dataset.languages.nl.catalog;
  const [a,b]=Object.values(c.sentences).filter(s=>s.text.startsWith('Ik lees'));
  a.text='Ik lees een [target:{Subject:boek].';
  b.text='Ik lees een [target:krant.';
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const file=await download(page,page.locator('#btn-export-json'));
  expect(file.diagnostics).toHaveLength(2);
  expect(await upload(page,file)).toContain('Ошибок: 2');
  file.sentences[0].text='Ik lees een [target:boek].';
  file.sentences[1].text='Ik lees een [target:krant].';
  expect(await upload(page,file)).toContain('Обновлено: 1 · Пропущено: 0 · Ошибок: 1');
  const error=await page.evaluate(async()=>{
    const packet=Exchange.encode(Account.repo.catalog.nl,'nl','remark',[]);
    packet.file.prompt=ExchangePrompts['generate.nl.2'];
    try{await Exchange.issue(packet,'remark','wrong.json');}catch(e){return e.message;}
  });
  expect(error).toContain('Шаблон изменён');
});

test('5.3 / 2: flagged export survives clean device, student proposes; moderator cannot change translation',async({page,mockBackend,browser})=>{
  seed(page,'Nl_vocab_trainer',[...words.map(v=>({...v,flagged:true})),{id:'L3',word:'apen',ru:'обезьяны'}]);
  const lang=mockBackend.dataset.languages.nl,original=structuredClone(lang.catalog);
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#filter-flag').click();
  const file=await download(page,page.locator('#btn-export-json'));
  expect(file.entries).toHaveLength(2);
  expect(JSON.stringify(file.entries)).not.toMatch(/flagged|fsrs|progress|authorUid/);
  await page.locator('#filter-flag').click();
  expect((await download(page,page.locator('#btn-export-json'))).entries).toHaveLength(3);
  for(const s of file.sentences)s.text=s.text.replace('Ik','{Subject:Ik}');
  const device=await browser.newContext({baseURL:'http://127.0.0.1:4173'});
  await installCoverage(device);
  const second=await device.newPage();
  await mockBackend.attach(second);
  await openApp(second,url);
  await second.locator('[data-tab=nl-ru]').click();
  expect(await upload(second,file)).toContain('Обновлено: 2');
  expect(Object.values(lang.submissions.learner).map(e=>e.entityId).sort()).toEqual(['L1','L2']);
  expect(lang.catalog).toEqual(original);
  await collectCoverage(second);
  await device.close();
  await openApp(page,url,'teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const own=await download(page,page.locator('#btn-export-json'));
  own.sentences[0].text=file.sentences[0].text;
  own.entries[1].senses[0].ru=['замена'];
  expect(await upload(page,own)).toContain('Обновлено: 1 · Пропущено: 1 · Ошибок: 1');
  expect(lang.catalog.lexemes.L2).toEqual(original.lexemes.L2);
  expect(lang.catalog.lexemes.L3).toEqual(original.lexemes.L3);
  expect(Object.keys(mockBackend.dataset.users.learner.flags.nl)).toEqual(['L1','L2']);
});

test('5.3 / 9: five rows, stale task, issue, lost form, duplicate and a lost acknowledgement',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',Array.from({length:5},(_,i)=>({id:'W'+i,word:'woord'+i,ru:'слово'+i,example:'Ik zie [target:woord'+i+'].'})));
  const c=mockBackend.dataset.languages.nl.catalog;
  const sid=Object.keys(c.lexemes.W1.senses)[0];
  const w=c.lexemes.W3;
  w.grammar.slots={plural:['F3']};
  w.forms.F3={text:'woorden',senseId:Object.keys(w.senses)[0]};
  seed(page,'Sentence_tasks_nl',[{id:'T1',build:{prompt:'Мы',answers:['Wij.'],links:[{lexemeId:'W1',senseId:sid}]}}]);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const file=await download(page,page.locator('#btn-export-json'));
  c.tasks.T1.version++;c.head.rev++;
  file.issues=[{ref:file.entries.find(e=>e.word==='woord2').ref,reason:'Неясное значение'}];
  file.entries=file.entries.filter(e=>e.word!=='woord2');
  delete file.entries.find(e=>e.word==='woord3').forms;
  file.entries.push(file.entries.find(e=>e.word==='woord4'));
  for(const s of file.sentences)s.text=s.text.replace('Ik','{Subject:Ik}');
  mockBackend.loseConfirmation=true;
  expect(await upload(page,file)).toContain('Обновлено: 1 · Пропущено: 0 · Ошибок: 4');
  expect(await upload(page,file)).toContain('Обновлено: 0 · Пропущено: 1 · Ошибок: 4');
  expect(c.lexemes.W0.version).toBe(2);
  expect(Object.keys(c.changes)).toHaveLength(1);
});

test('5.3 / 12: shared phrase and task exported once, no update beyond selection',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',words);
  const c=mockBackend.dataset.languages.nl.catalog;
  const a=Object.values(c.lexemes.L1.examples)[0],b=Object.values(c.lexemes.L2.examples)[0];
  b.sentenceId=a.sentenceId;
  const links=[{lexemeId:'L1',senseId:a.senseId},{lexemeId:'L2',senseId:b.senseId}];
  const phrase=c.sentences[a.sentenceId];
  phrase.targets={1:links[0],2:links[1]};
  phrase.text='Ik lees een [target#1:boek] en een [target#2:krant].';
  seed(page,'Sentence_tasks_nl',[{id:'T1',build:{prompt:'Составьте',answers:['Ik lees.'],links}}]);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const full=await download(page,page.locator('#btn-export-json'));
  expect(full.sentences).toHaveLength(1);
  expect(full.entries.filter(e=>e.kind==='task')).toHaveLength(1);
  await page.locator('#search-input').fill('книга');
  const filtered=await download(page,page.locator('#btn-export-json'));
  filtered.sentences[0].text=phrase.text.replace('Ik','{Subject:Ik}');
  expect(await upload(page,filtered)).toContain('вне выборки');
  expect(await upload(page,{...full,lang:'fr'})).toContain('Ошибка импорта');
  expect(phrase.version).toBe(1);
});

test('5.3 / 16: task tab, one lesson, no-op then valid changes on the same batch',async({page,mockBackend})=>{
  seed(page,'Sentence_tasks_nl',[1,2].map(n=>({id:'T'+n,source:n+' Mond (2.1)',build:{prompt:'Мы читаем.',answers:['Wij lezen.']}})));
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=sentences-nl]').click();
  const all=await download(page,page.locator('#btn-export-json'));
  expect(all.entries.map(e=>e.kind)).toEqual(['task','task']);
  await page.locator('#filter-select').selectOption({label:'1 Mond (2.1)'});
  const file=await download(page,page.locator('#btn-export-json'));
  expect(file.entries).toHaveLength(1);
  expect(file.entries[0].build.prompt).toBe('Мы читаем.');
  expect(await upload(page,file)).toContain('Пропущено: 1');
  const wrong=structuredClone(file);
  delete wrong.entries[0].markup;
  expect(await upload(page,wrong)).toContain('Ошибок: 1');
  file.entries[0].build.answers[0]='{Subject:Wij} {IrregularVerb:lezen}.';
  expect(await upload(page,file)).toContain('Обновлено: 1');
  const c=mockBackend.dataset.languages.nl.catalog;
  expect(c.tasks.T1.version).toBe(2);
  expect(c.tasks.T2.version).toBe(1);
  expect(JSON.stringify(c.tasks)).not.toMatch(/promptType|diagnostics/);
});

test('5.3 / 1: vocabulary pipeline, visibility and idempotent review on two accounts',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  seed(page,'Nl_vocab_trainer',[{...words[0],word:'het boek'}]);
  seed(page,'Irregular_verbs_nl',[{id:'V1',lemma:'{IrregularVerb:schrijven}',ru:'писать',
    forms:{pastSg:'schreef',participle:'geschreven'},auxiliary:['hebben'],
    examples:[{text:'Ik [verb:schreef].',ru:'Я писал.',tense:'ovt',slot:'sg'}]}]);
  const lang=mockBackend.dataset.languages.nl;
  await openApp(page,url);
  await page.locator('[data-tab=nl-ru]').click();
  const compare=()=>page.evaluate(async()=> (await Exchange.compare({lang:'nl',
    words:['het boek','schrijven','de fiets','de brug','de fiets']},'nl')).files.map(f=>JSON.parse(f.json)));
  const [missing,found]=await compare();
  expect(missing.words).toEqual(['de fiets','de brug']);
  expect(found.entries.map(r=>r.kind)).toEqual(['vocab','verbs']);
  expect(found.entries[1].forms.pastSg).toBe('schreef');
  expect(lang.submissions).toBeUndefined();
  const answer={lang:'nl',batch:missing.batch,entries:missing.words.map((word,i)=>({
    kind:'vocab',markup:'NL-2',word,ru:['велосипед','мост'][i],
    example:'{Subject:Ik} {IrregularVerb:zie} [target:'+word+'].',exampleRu:['Я вижу велосипед.','Я вижу мост.'][i]
  }))};
  expect(await upload(page,answer)).toContain('Обновлено: 2');
  const outside=()=>page.evaluate(()=>Account.repo.view('nl').vocab.filter(c=>c.outsideCourse).map(c=>c.word).sort());
  expect(await outside()).toEqual(['de brug','de fiets']);
  await openApp(page,url,'other');
  expect(await outside()).toEqual([]);
  await openApp(page,url,'teacher');
  await page.locator('[data-tab=nl-ru]').click();
  await inlineWork(page,'review');
  await expect(page.locator('#inbox-count')).toHaveText('2');
  const work=page.locator('#dictionary-main');
  const note=work.locator('.wb-table>tbody>tr').filter({hasText:'de fiets'}).getByLabel('Комментарий к записи');
  await note.fill('Дай пример во множественном числе');
  await note.blur();
  await work.getByRole('button',{name:'Опубликовать без замечаний (1)'}).click();
  await expect(page.locator('#inbox-count')).toHaveText('1');
  const reply=await download(page,work.getByRole('button',{name:'Выгрузить на доработку (1)'}));
  expect(reply.entries.map(e=>e.word)).toEqual(['de fiets']);
  Object.assign(reply.sentences[0],{text:'[target:{Subject:De fietsen}] {IrregularVerb:staan} buiten.',ru:'Велосипеды стоят на улице.',
    form:{base:'de fiets',text:'fietsen',slot:'plural'}});
  expect(await upload(page,reply)).toContain('Обновлено: 1');
  expect(await upload(page,reply)).toContain('Обновлено: 0 · Пропущено: 1 · Ошибок: 0');
  await expect(page.locator('#inbox-count')).toHaveText('0');
  const [again,all]=await compare();
  expect(again.words).toEqual([]);
  expect(all.entries).toHaveLength(4);
  for(const uid of ['learner','other']){
    await openApp(page,'/trainer.html',uid);
    expect(await outside()).toEqual(['de brug','de fiets']);
    expect(await page.evaluate(()=>{
      state.lang='nl';
      const card=getActiveVocab().find(v=>v.word==='de fiets');
      const task=buildVocabTask(card,'context');
      return [task.correctText,task.maskedParts.map(p=>p.text).join('')];
    })).toEqual(['De fietsen','______ staan buiten.']);
  }
});

test('5.3 / 13: retry the returned proposal, not a more recent rejected version',async({page,mockBackend})=>{
  const lang=mockBackend.dataset.languages.en,lex=lang.catalog.lexemes.w1;
  const sid=Object.keys(lex.senses)[0];
  const make=(status,value,createdAt)=>{
    const {state,updatedAt,authorUid,version,...entry}=structuredClone(lex);
    entry.senses[sid].ru=[value];
    return {authorUid:'learner',entityId:'w1',kind:'lexemes',createdAt,decision:{status,comment:value},
      status,origin:'editor',draftVersion:0,baseVersions:{lexemes:{w1:1}},proposed:{lexemes:{w1:entry}}};
  };
  lang.submissions={learner:{Q1:make('changes','первая',1),Q2:make('rejected','вторая',2)}};
  const original=structuredClone(lang.submissions.learner);
  await openApp(page,'/Dictionary%20app.html');
  await expect(page.locator('#mine-count')).toHaveText('1');
  await inlineWork(page,'mine','История');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#my-items summary').filter({hasText:'первая'}).click();
  await page.getByText('Исправить',{exact:true}).click();
  await expect(page.locator('#f-ru')).toHaveValue('первая');
  await page.locator('#f-ru').fill('яблоко, плод');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#mine-count')).toHaveText('0');
  expect(lang.submissions.learner).toMatchObject(original);
  expect(Object.values(lang.submissions.learner).filter(e=>e.status==='pending')).toMatchObject([{previousId:'Q1'}]);
});

test('5.3 / 14: a missing lesson is not null, explicit null affects only the designated sense',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',[words[0]]);
  const c=mockBackend.dataset.languages.nl.catalog;
  const lex=c.lexemes.L1,sid=Object.keys(lex.senses)[0];
  lex.senses.S2={ru:['учёт'],lessonId:'M21_01',cue:'счета'};
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=nl-ru]').click();
  await inlineWork(page,'review');
  const work=page.locator('#dictionary-main');
  await work.locator('#work-head').getByText('Каталог',{exact:true}).click();
  await work.locator('#work-head').getByPlaceholder('Поиск').fill('boek');
  const note=work.getByLabel('Комментарий к записи');
  await note.fill('Сними урок у значения S1');
  await note.blur();
  const file=await download(page,work.getByRole('button',{name:'Выгрузить на доработку (1)'}));
  const sense=file.entries[0].senses[0];
  delete sense.lesson;
  expect(await upload(page,file)).toContain('Ошибок: 1');
  sense.lesson=null;
  expect(await upload(page,file)).toContain('Обновлено: 1');
  expect(c.lexemes.L1.senses[sid].outsideCourse).toBe(true);
  expect(c.lexemes.L1.senses[sid].lessonId).toBeUndefined();
  expect(c.lexemes.L1.senses.S2).toEqual(lex.senses.S2);
});

test('5.3 / 15: EN actual inflection, FR whole-word gap and no fabricated answer',async({page,mockBackend})=>{
  seed(page,'En_vocab_trainer',[{word:'go',ru:'идти',example:'{Subject:She} [target:{IrregularVerb:went}] home {Time:yesterday}.'}]);
  seed(page,'Fr_vocab_trainer',[{word:'livre',ru:'книга',example:'Elle lit un livre.'},{word:'lit',ru:'кровать',example:'Elle litige.'}]);
  await openApp(page,'/trainer.html');
  const tasks=await page.evaluate(()=>['en','fr'].map(lang=>{
    state.lang=lang;state.mode='context';
    const cards=getFilteredCards(),task=buildVocabTask(cards[0],'context');
    return [cards.length,task.correctText,task.maskedParts.map(p=>p.text).join(''),task.speechText];
  }));
  expect(tasks).toEqual([[1,'went','She ______ home yesterday.','She went home yesterday.'],[1,'livre','Elle lit un ______.','Elle lit un livre.']]);
});

test('5.3 / 8: second moderator cannot approve over a newer note; clearing blocks both commands',async({page,mockBackend,browser})=>{
  const url='/Dictionary%20app.html';
  mockBackend.tree.members.other.role='moderator';
  await openApp(page,url);
  await expect(page.locator('#mine-count')).toHaveText('0');
  await expect(page.locator('#inbox')).toBeHidden();
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de krant');
  await page.locator('#f-ru').fill('газета');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#mine-count')).toHaveText('1');
  await page.locator('#btn-work-drafts').click();
  await page.locator('#table-body tr').filter({hasText:'de krant'}).locator('[data-action=edit]').click();
  await page.locator('#f-example').fill('Ik lees [target:de krant].');
  await page.locator('#f-example-ru').fill('Я читаю газету.');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#mine-count')).toHaveText('0');
  const device=await browser.newContext({baseURL:'http://127.0.0.1:4173'});
  await installCoverage(device);
  const other=await device.newPage();
  await mockBackend.attach(other);
  await openApp(other,url,'other');
  await inlineWork(other,'review');
  const stale=other.locator('#dictionary-main');
  await expect(stale.getByText('Опубликовать без замечаний (1)')).toBeEnabled();
  await openApp(page,url,'teacher');
  await inlineWork(page,'review');
  const work=page.locator('#dictionary-main');
  await work.locator('#work-head').getByPlaceholder('Поиск').fill('krant');
  await work.locator('#work-head').getByRole('combobox',{name:'Урок',exact:true}).selectOption('Без урока');
  const note=work.getByLabel('Комментарий к записи');
  await note.fill('Поменять пример');
  await note.blur();
  await expect(work.getByText('На доработке',{exact:true})).toBeVisible();
  await work.locator('#btn-work-published').click();
  await inlineWork(page,'review');
  await expect(work.locator('#work-head').getByPlaceholder('Поиск')).toHaveValue('krant');
  await expect(work.locator('#work-head').getByRole('combobox',{name:'Урок',exact:true})).toHaveValue('Без урока');
  await expect(note).toHaveValue('Поменять пример');
  await stale.getByText('Опубликовать без замечаний (1)').click();
  await expect(stale.locator('#work-status')).toContainText('Запись изменена');
  const [entry]=Object.values(mockBackend.dataset.languages.nl.submissions.learner);
  expect(entry.status).toBe('pending');
  await note.fill('');
  await expect(work.getByRole('button',{name:/Опубликовать без замечаний/})).toBeDisabled();
  await expect(work.getByRole('button',{name:/Выгрузить на доработку/})).toBeDisabled();
  await expect(work.getByText('Опубликовать без замечаний (1)')).toBeEnabled();
  await collectCoverage(other);
  await device.close();
});

test('5.3 / 7: exact, slash variants, diacritics, chained redirects and offline failure',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',['het voorbeeld / de voorbeelden','de/het pad','één','een','vroeger','eerder','nu','weg'].map((word,i)=>({id:'W'+i,word,ru:'перевод'})));
  const c=mockBackend.dataset.languages.nl.catalog;
  for(const key of ['W4','W5','W7'])c.lexemes[key].state='archived';
  c.aliases={lexemes:{W4:{toId:'W5'},W5:{toId:'W6'}}};
  await openApp(page,'/Dictionary%20app.html');
  const check=async(lang,words)=>page.evaluate(async({lang,words})=>(await Exchange.compare({lang,words},lang)).files.map(f=>JSON.parse(f.json)),{lang,words});
  const [missing,found]=await check('nl',[' HET  VOORBEELD ','het voorbeeld/de voorbeelden','de pad','het pad','de','één','een','vroeger','nu','weg']);
  expect(missing.words).toEqual(['de','weg']);
  expect(found.entries.map(e=>e.word)).toEqual(['het voorbeeld / de voorbeelden','de/het pad','één','een','nu']);
  const [en,verbs]=await check('en',['to go','go','to the left']);
  expect(verbs.entries.map(v=>v.lemma)).toEqual(['go']);
  expect(en.words).toEqual(['to the left']);
  mockBackend.offline=true;
  await expect(check('nl',['onbekend'])).rejects.toThrow();
});

test('5.3 / 12: an oversized connected group is not divided and does not block the rest',async({page,mockBackend})=>{
  seed(page,'Nl_vocab_trainer',Array.from({length:102},(_,i)=>({id:'K'+i,word:'woord'+i,ru:'перевод',example:'Ik lees.'})));
  const c=mockBackend.dataset.languages.nl.catalog;
  const shared=Object.values(c.lexemes.K0.examples)[0].sentenceId;
  for(let i=1;i<=100;i++)Object.values(c.lexemes['K'+i].examples)[0].sentenceId=shared;
  await openApp(page,'/Dictionary%20app.html');
  const result=await page.evaluate(async()=>{
    const {files,errors}=await Exchange.compare({lang:'nl',words:Array.from({length:102},(_,i)=>'woord'+i)},'nl');
    return {errors,found:JSON.parse(files[1].json).entries.map(v=>v.word)};
  });
  expect(result.found).toEqual(['woord101']);
  expect(result.errors[0]).toContain('вручную');
});
