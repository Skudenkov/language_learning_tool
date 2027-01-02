import { test, expect, openApp } from './fixtures.js';

async function dictionary(page) {
  await openApp(page,'/Dictionary%20app.html');
  await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
}

test('legacy imports preserve complete FSRS pairs, alternate examples, cues and source titles', async ({page,mockBackend})=>{
  await dictionary(page);
  const result=await page.evaluate(()=>{
    const pair={recognition:{reps:1},spelling:{reps:2}};
    const fsrs={...pair,forms:Object.fromEntries(verbFormKeys({},'nl').map(k=>[k,pair]))};
    const verb=normalizeVerbItem({lemma:'gaan',auxiliary:' Zijn / HEBBEN, ',fsrs,distractors:['ging']},'nl');
    const card=normalizeVocabCard({word:'de bank',cue:'park',exampleTargets:{one:'bank'},exampleForm:{number:'sg'}},'nl');
    const merged=mergeVerbFormsFsrs({}, {fsrs:{recognition:{lastReview:80},spelling:{lastReview:90},forms:{v1:{lastReview:100}}}});
    const example={tense:'perfectum',text:'[verb:gelopen]'};
    const list={examples:[example,{tense:'other',nl:'extra'}]};
    return {
      aux:verb.auxiliary,defaultAux:normalizeAuxiliaryList(''),kept:verb.fsrs===fsrs,
      distractors:verb.distractors,card,merged,
      legacy:normalizeVerbItem({lemma:'go',examples:[{}]}).forms,
      missing:normalizeSentenceSource(null),empty:normalizeSentenceSource({flagged:1}),
      alias:normalizeSentenceSource({source:'Mond4'}),same:normalizeSentenceSource({source:'A'}),
      issues:validateNlVerbExamples(list),extra:mapNlExamplesToSlots(list).at(-1),
      parsed:parseExamplesLines('hello\n| перевод'), emptyLines:parseExamplesLines(),
      metrics:formatContourCompact({reps:1,stability:1,retrievability:0.72}),
      fallback:[createFsrsContour(),createFsrsContour(null)].map(v=>v.reps)
    };
  });
  expect(result).toMatchObject({aux:['zijn','hebben'],defaultAux:['hebben'],kept:true,distractors:['ging'],
    card:{cue:'park',exampleTargets:{one:'bank'},exampleForm:{number:'sg'}},legacy:{v1:'go'},
    merged:{forms:{v1:{lastReview:100}}},
    missing:null,empty:{flagged:false},alias:{source:'6 Mond (2.1)'},same:{source:'A'},
    extra:{nl:'extra'},parsed:[{nl:'hello',ru:''},{nl:'',ru:'перевод'}],emptyLines:[],fallback:[0,0]});
  expect(result.metrics).toContain('R:72%');
  expect(result.issues).toContain('Perfectum без вспомогательного глагола');
});

test('mixed dictionary respects lesson, category, flags and sparse FSRS ordering across record types',async({page,mockBackend})=>{
  await dictionary(page);
  const result=await page.evaluate(()=>{
    Object.assign(state,{activeTab:'all',dirtyTabs:{'nl-ru':true}});
    Object.assign(state.data,{
      'en-ru':[{word:'cat',ru:'кот',category:'animals',fsrs:{recognition:{difficulty:9}}}],
      'fr-ru':[], 'irr-fr':[],
      'nl-ru':[{word:'kat',ru:'кошка',category:'animals',lesson:'A'}, {word:'hond',ru:'пёс',outsideCourse:true},
        {word:'vis',ru:'рыба',lessonPending:true}],
      'irr-en':[{lemma:'go',ru:'идти',fsrs:{forms:{}}}],
      'irr-nl':[{lemma:'gaan',ru:'идти',flagged:true,outsideCourse:true,examples:[{text:'[broken'},{nl:'Ik ga.'}],fsrs:{forms:{ik:{}}}},
        {lemma:'doen',ru:'делать',lesson:'A'}, {lemma:'zien',ru:'видеть',lessonPending:true}],
      'sentences-nl':[null,{flagged:true,personalStatus:'unknown'}, {source:'A',topic:'order',build:{answers:['Ik ga.','Wij gaan.']}},
        {source:'B',build:{prompt:'Werk',answers:['Ik werk.']}}]
    });
    const rows=opts=>{
      Object.assign(state,{filter:'all',lessonFilter:'',search:'',sort:'default'},opts);
      return getFilteredAndSortedRows().map(({item})=>item.word || item.lemma || item.topic || 'task');
    };
    renderAll();
    const counts=document.getElementById('badge-all').textContent;
    const unassigned=rows({filter:'lesson:'}), category=rows({filter:'animals'}),lesson=rows({lessonFilter:'A'});
    const basic=rows({lessonFilter:LessonCatalog.basic}),hard=rows({sort:'difficulty-desc'}),weak=rows({sort:'stability-asc'});
    const alpha=rows({sort:'alpha-asc'}), found=rows({search:'wij gaan'});
    rows({search:'no match'});renderTable();
    const empty=document.getElementById('table-body').textContent;
    rows({});
    state.activeTab='sentences-nl';
    document.getElementById('sort-select').value=state.sort='difficulty-desc';
    renderAll();
    const reset=state.sort;
    const flagged=document.getElementById('table-body').textContent;
    for(const tab of ['irr-nl','irr-en']){state.activeTab=tab;renderAll();}
    const complete={lemma:'komen',examples:NL_EXAMPLE_SLOTS.map(({tense})=>({tense,text:tense==='perfectum'?'[aux#2:ben] [verb#1:gekomen]':'[verb:kom]'}))};
    state.data['irr-nl'].push(complete);
    state.filter='needs-markup';
    return {unassigned,category,lesson,basic,hard,weak,alpha,found,counts,empty,reset,flagged,
      needs:filterRowsForTab('irr-nl').map(r=>r.item.lemma)};
  });
  expect(result.unassigned).toEqual(['hond','vis','gaan','zien','task']);
  expect(result.category).toEqual(['cat','kat']);
  expect(result.lesson).toEqual(['kat','doen','order']);
  expect(result.basic).toEqual(['task']);
  expect(result.hard[0]).toBe('cat');
  expect(result.weak.slice(-3)).toEqual(['task','order','task']);
  expect(result.alpha[0]).toBe('task');
  expect(result.found).toEqual(['order']);
  expect(result.needs).toEqual(['gaan','doen','zien']);
  expect(result.counts).toContain('*');
  expect(result.empty).toContain('Записей не найдено');
  expect(result.reset).toBe('default');
  expect(result.flagged).toContain('🚩');
});

test('lesson changes update the mixed list and a new sense has separate translation and examples',async({page,mockBackend})=>{
  await dictionary(page);
  await page.locator('[data-tab=all]').click();
  await page.locator('#lesson-filter').selectOption({index:3});
  await expect(page.locator('#table-body')).not.toContainText('apple');
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#table-body [data-action=edit]').first().click();
  const word=await page.locator('#f-word').inputValue();
  await page.getByText('Добавить значение этой лексеме',{exact:true}).click();
  await expect(page.locator('#f-word')).toHaveValue(word);
  await expect(page.locator('#f-word')).toHaveJSProperty('readOnly',true);
  await expect(page.locator('#f-ru')).toHaveValue('');
  await expect(page.locator('#f-example')).toHaveValue('');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeVisible();
  await page.locator('#f-ru').fill('другое значение');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#table-body')).toContainText('другое значение');
});

test('rejects invalid markup, reports stale editor references, validates new sentence stages',async({page,mockBackend})=>{
  await dictionary(page);
  const result=await page.evaluate(()=>{
    const errors=[];
    const attempt=fn=>{try{fn();}catch(e){errors.push(e.message);}};
    const meta=TAB_META['sentences-nl'];
    attempt(()=>validateNlMarkup({},meta,1));
    attempt(()=>validateNlMarkup({markup:'NL-2',word:'[bad'},TAB_META['nl-ru'],2));
    validateNlMarkup({markup:'NL-2'},meta,3);
    const labels=[{catalogEdit:true},{retry:true}].map(entry=>resolveModalSource(meta,null,{entry:{...entry,kind:'tasks',entityId:'gone'}}).label);
    labels.push(resolveModalSource(meta,{personalStatus:'unknown'}).label,resolveModalSource(meta,{}).label);
    editReviewEntry('nl','sentences','gone');
    const missing=document.querySelector('#conn-status').textContent;
    for(const [kind,item] of [['tasks',{stages:{}}],['lexemes',{grammar:{irregular:true}}]])
      openSubmissionEditor('nl',{catalogEdit:true,kind,entityId:'gone',proposed:{[kind]:{gone:item}}});
    const archived=document.querySelector('#conn-status').textContent;
    state.activeTab='sentences-nl';
    openEditModal();
    const field=id=>document.getElementById('f-'+id);
    document.querySelector('#btn-edit-meta-names').click();
    const label=document.getElementById('meta-source-label').textContent;
    document.querySelector('#btn-close-meta-modal').click();
    attempt(()=>readSentenceEditor());
    field('write-enabled').checked=false;
    field('build-prompt').value='Соберите';
    field('build-answers').value='Ik ga.';
    field('build-hint').value='Подсказка';
    const lesson=readSentenceEditor();
    closeEditModal();
    return {errors,labels,missing,archived,lesson,label};
  });
  expect(result.errors).toEqual([expect.stringContaining('NL-2'),expect.stringContaining('Запись 3'),expect.stringContaining('хотя бы один ответ')]);
  expect(result.labels).toEqual(['Общая БД','Заявка · на исправлении','Заявка','Общая БД']);
  expect(result.missing).toContain('недоступна');
  expect(result.archived).toContain('архивную');
  expect(result.lesson.build).toMatchObject({answers:['Ik ga.'],hint:'Подсказка'});
  expect(result.label).toContain('этого задания');
});

test('manual save distinguishes failed notes, pending writes, partial submissions and failed reload',async({page,mockBackend})=>{
  await dictionary(page);
  const messages=await page.evaluate(async()=>{
    const r=Account.repo, btn=document.querySelector('#btn-upload-db'), msg=document.querySelector('#conn-status');
    const result=[];
    btn.disabled=true;
    await pushAllToFirebase();
    btn.disabled=false;
    r.retryWrites=r.flush=async()=>{};
    ReviewNotes.flush=async()=>({attempted:2,failed:1});
    r.writeError='не записано';
    await pushAllToFirebase();result.push(msg.textContent);
    r.writeError='';
    ReviewNotes.flush=async()=>({attempted:2,failed:0});
    CourseEditor.pendingDrafts=()=>({ready:Array.from({length:7},(_,i)=>({cells:{record:'item'+i}})),blocked:[]});
    CourseEditor.sendDrafts=async()=>({sent:6,errors:['conflict']});
    window.confirm=text=>{result.push(text);return true;};
    await pushAllToFirebase();result.push(msg.textContent);
    r.refresh=async()=>{throw Error('offline');};
    await pushAllToFirebase();result.push(msg.textContent,btn.disabled);
    return result;
  });
  expect(messages[0]).toContain('Ошибок заметок: 1');
  expect(messages[0]).toContain('не записано');
  expect(messages[1]).toContain('…и ещё 2');
  expect(messages[2]).toContain('Заметки сохранены: 2');
  expect(messages[2]).toContain('Ошибок: 1 (conflict)');
  expect(messages.slice(-2)).toEqual(['offline',false]);
});

test('partial dictionary shell tolerates missing optional panels and cancelled file selections',async({page,mockBackend})=>{
  await dictionary(page);
  const result=await page.evaluate(async()=>{
    const byId=id=>document.getElementById(id);
    const remove=(...ids)=>ids.forEach(id=>byId(id)?.remove());
    await handleFileImport({target:{files:[]}});
    await byId('legacy-owner-file').onchange({target:{files:[]}});
    const body=byId('table-body');
    body.click();
    for(const [action,idx] of [['edit','bad'],['unknown','0'],['speak-ex','999']]){
      const button=document.createElement('button');
      Object.assign(button.dataset,{action,idx});
      body.append(button);button.click();
    }
    const tab=document.querySelector('#tabs-bar button[data-tab]');
    tab.dataset.tab='unknown';tab.click();
    const active=state.activeTab;
    state.activeTab='all';
    openEditModal();await exportCurrentTabJson();
    remove('badge-irr-en','badge-all','dirty-indicator','btn-add-row','total-count','visible-count');
    delete state.data['fr-ru'];
    renderAll();
    state.activeTab='fr-ru';renderAll();
    remove('modal-source-note','modal-source-badge');
    state.activeTab='irr-fr';openEditModal();
    const title=byId('modal-title').textContent;
    closeEditModal();
    remove('edit-modal','filter-select','table-body','conn-status');
    openEditModal();closeEditModal();renderAll();setStatus('no status');
    setImportStatus('ready');
    speakText('');speakText('Hallo');
    return [active,title,byId('import-status').textContent,formatMarkedSentenceHtml(null,TAB_META['fr-ru'])];
  });
  expect(result).toEqual(['nl-ru',expect.stringContaining('Новая запись'),'ready','']);
});

test('legacy verb table tolerates flat forms, incomplete history and failed preference writes',async({page,mockBackend})=>{
  await openApp(page,'/Irreguliere%20verba.html');
  const result=await page.evaluate(async()=>{
    state.verbs=[{v1:'gaan',translation:'идти',presIk:'ga'}, {forms:null}, {forms:{v1:'zien'},fsrs:{forms:{'ott:ik':{spelling:{status:'review'}}}}}];
    renderFilters();render();
    const rows=document.querySelector('#rows').textContent;
    const errors=[];
    Account.repo.setting=async key=>{throw Error(key);};
    Account.status=message=>errors.push(message);
    const chip=document.querySelector('[data-column-index]');
    chip.ondragstart();chip.ondrop({preventDefault(){}});
    document.querySelector('[data-column-visible]').onchange();
    document.querySelector('#nlGrammarHighlight').onchange();
    await Promise.resolve();
    return {rows,errors,due:state.verbs.filter(isDue).length,hard:state.verbs.filter(isHard).length};
  });
  expect(result.rows).toContain('идти');
  expect(result.rows).toContain('gaan');
  expect(result).toMatchObject({errors:['columns','palette'],due:1,hard:0});
});

test('sentence trainer handles an empty stage, rejected save and exam completion',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  const result=await page.evaluate(async()=>{
    state.lang='nl';state.mode='sentences';
    const el=id=>document.getElementById('sentence-'+id);
    const status=()=>el('status').textContent;
    state.sentences=null;
    await loadSentenceLessons();
    await el('flag').onclick();
    await el('action').onclick();
    const empty=status();
    state.sentences=[{id:'one',source:'A',write:{prompt:'Иду',answers:['Ik ga.']}}];
    el('mode').value='rule';
    await loadSentenceLessons();
    const mode=el('mode').value;
    el('input').onkeydown({key:'Tab'});
    await el('action').onclick();
    const events=Account.repo.queue.events.length;
    state.exam={correct:0,total:0};
    el('input').value='Ik ga';
    Account.repo.record=async()=>false;
    await el('action').onclick();
    const rejected=el('action').textContent;
    Account.repo.record=async()=>true;
    await el('action').onclick();
    await el('action').onclick();
    const score=document.querySelector('#exam-score').textContent;
    document.querySelector('#exam-result').close();
    state.sentences=[];await loadSentenceLessons();
    const finished=document.querySelector('#exam-result').open;
    state.exam=null;
    state.sentences=[null];await loadSentenceLessons();
    return {empty,mode,events,rejected,score,finished,error:status()};
  });
  expect(result).toMatchObject({empty:expect.stringContaining('пока нет'),mode:'guided',events:0,rejected:'Проверить',
    score:'Верно: 1 из 1',finished:true,error:expect.stringContaining('Не удалось')});
});
