/* Per-object drafts and immutable submissions; no DOM-derived paths. */
(function(g) {
  'use strict';
  const C=CourseCatalog,{check,id}=C;
  const {add,card,title}=DictionaryReview;
  const repo=()=>Account.repo;
  const el=k=>document.getElementById(k);
  const own=(lang,key)=>Object.entries(repo().mine[lang]).filter(([,s])=>s.entityId===key)
    .sort((a,b)=>b[1].createdAt-a[1].createdAt)[0];
  const moderator=()=>repo().member.role==='moderator';
  const describe=(key,v)=>[key,v.forms?.[v.lemmaFormId]?.text || v.topic, v.grammar?.pos,
    ...Object.values(v.senses || {}).map(s=>s.ru.join(' / ')+' '+(s.lessonId || ''))].filter(Boolean).join(' · ');
  function candidates(catalog,text,except,withId=false) {
    return Object.entries(catalog.lexemes || {}).filter(([k,v])=>k!==except && v.state!=='archived' &&
      C.normalize(v.forms[v.lemmaFormId].text)===C.normalize(text)).map(([k,v])=>withId?describe(k,v):title(v));
  }
  function working(lang,sources) {
    const r=repo();
    const drafts=Object.fromEntries(Object.entries(r.drafts[lang] || {}).filter(([,d])=>
      !C.alreadyPublished(r.catalog[lang],d)));
    return C.overlay(r.catalog[lang],drafts,r.mine[lang],sources);
  }
  // Publication requirements are stricter than the structure of an editable draft.
  function ready(lang, proposed, catalog) {
    for(const [key,lex] of Object.entries(proposed.lexemes || {})) {
      const examples=Object.values(lex.examples || {});
      const sentence=ex=>proposed.sentences?.[ex.sentenceId] || catalog.sentences?.[ex.sentenceId];
      const slots=lex.grammar.slots || {};
      const filled=slot=>slots[slot]?.length && slots[slot].every(fid=>lex.forms[fid]?.text?.trim());
      if(lang!=='nl') {
        if(lex.grammar.irregular)check(['v1','v2','v3'].every(filled),'Заполните три основные формы глагола');
        continue;
      }
      for(const [sid,sense] of Object.entries(lex.senses)) {
        check(!sense.lessonPending && (!!sense.lessonId !== !!sense.outsideCourse),'Выберите урок или «Вне курса»');
        if(!lex.grammar.irregular && !catalog.lexemes?.[key]?.senses?.[sid]) {
          check(examples.some(ex=>ex.senseId===sid && sentence(ex)?.text?.trim() && sentence(ex).ru?.trim()),
            'Для нового значения нужны пример и его перевод. Можно сохранить черновик.');
        }
      }
      if(!lex.grammar.irregular)continue;
      check(examples.some(ex=>{
        const s=sentence(ex);
        return s?.ru?.trim() && NlMarkup.parse(s.text).some(segment=>segment.type==='verb');
      }),'Нужен пример глагола с действием verb и переводом');
      if(lex.grammar.hasPerfectum!==false)check(lex.grammar.auxiliary?.some(v=>v.trim()) && filled('participle'),
        'Для Perfectum нужны вспомогательный глагол и причастие');
    }
    for(const task of Object.values(proposed.tasks || {}))
      check(Number.isSafeInteger(task.order) && task.order>=0,'Укажите порядок задания');
  }
  async function draft(meta,row,existing,origin='editor',applyEdits,review,editCatalog) {
    const submit=origin==='editor';
    const {lang,kind}=meta,r=repo(),catalog=review?.catalog || editCatalog || working(lang);
    const type=kind==='sentences'?'tasks':'lexemes';
    const key=existing?.entityId || id(type==='tasks'?'T':'L');
    const previous=own(lang,key);
    const resubmission=review?.entry.retry ? review.entry.submissionId :
      previous?.[1].status==='changes' ? previous[0] : null;
    const input={...row,entityId:key,senseId:row.addSense?id("S"):existing?.senseId,order:existing?.order ?? Object.keys(catalog.tasks || {}).length};
    if(!row.addSense && existing && existing.ru===row.ru && existing.senseId)input.ru=catalog.lexemes[key].senses[existing.senseId].ru;
    if(type==='lexemes' && !review) {
      const match=candidates(catalog,row.word || row.lemma,key);
      if(match.length) {
        const reason=prompt('Возможные дубли:\n'+match.join('\n')+'\nУкажите отличие новой записи или отмените и исправьте существующую.');
        check(reason?.trim(),'Сохранение отменено');
        origin+=': '+reason;
      }
    }
    let proposed=C.proposal(input,kind,lang,catalog);
    applyEdits?.(proposed,row);
    proposed=C.compact(proposed);
    if(review?.entry.catalogEdit) {
      const base={};
      for(const [collection,items] of Object.entries(proposed))for(const id of Object.keys(items))
        (base[collection] ||= {})[id]=review.catalog[collection]?.[id]?.version || 0;
      await publish(lang,'directPublish',proposed,base,null,{},review.noteVersion);
      return key;
    }
    if(review?.entry.retry){
      const original=r.mine[lang]?.[resubmission];
      check(original?.status==='changes' && original.entityId===key,'Нельзя повторить эту заявку');
      for(const [collection,records] of Object.entries(original.proposed))
        proposed[collection]={...records,...proposed[collection]};
    } else if(review) {
      const entry=review.entry;
      const result=structuredClone(entry.proposed);
      for(const [collection,items] of Object.entries(proposed))for(const [id,value] of Object.entries(items)) {
        check(Object.hasOwn(result[collection] || {},id),'Изменение вне состава заявки. Исправьте связанную запись отдельно.');
        result[collection][id]=value;
      }
      await publish(lang,'publish',result,entry.baseVersions,entry,{},review.noteVersion);
      return key;
    }
    C.validate(C.overlay(catalog,{[key]:{entityId:key,proposed}},{}),lang,{privateDrafts:true,changes:proposed});
    const baseVersions={};
    for(const [collection,items] of Object.entries(proposed)) for(const k of Object.keys(items))
      (baseVersions[collection] ||= {})[k]=r.catalog[lang][collection]?.[k]?.version || 0;
    if(submit)ready(lang,proposed,r.catalog[lang]);
    const map=r.drafts[lang] ||= {};
    const fields={entityId:key,kind:type,origin,baseVersions,proposed,...resubmission && {previousId:resubmission}};
    if(moderator() && submit) {
      // Keep the saved draft in sync if the moderator edited it before publishing.
      if(existing?.personalStatus==='draft' && map[key])
        map[key]=await r.save('drafts/'+lang+'/'+key,fields,map[key]);
      await publish(lang,'directPublish',proposed,baseVersions);
      return key;
    }
    map[key]=await r.save('drafts/'+lang+'/'+key,fields,map[key]);
    if(submit)await send(lang,map[key]);
    return key;
  }
  const needsLesson=d=>Object.values(d.proposed.lexemes || {}).some(lex=>Object.values(lex.senses).some(s=>s.lessonPending));
  async function send(lang,d) {
    check(!needsLesson(d),'Сначала укажите урок в словаре');
    const r=repo(),{version,updatedAt,privatePractice,...fields}=d;
    ready(lang,fields.proposed,r.catalog[lang]);
    if(moderator())return publish(lang,'directPublish',fields.proposed,fields.baseVersions);
    const authorName=r.member.displayName;
    const entry={...fields,draftVersion:version,authorUid:r.uid,...authorName && {authorName},createdAt:Date.now(),status:'pending'};
    const key='Q_'+d.entityId+'_'+version;
    const path=r.lang(lang)+'/submissions/'+r.uid+'/'+key;
    try { await r.request(path,{method:'PUT',body:entry}); }
    catch(error) {
      const saved=await r.request(path);
      if(!saved || saved.entityId!==d.entityId || saved.draftVersion!==version)throw error;
      r.mine[lang][key]=saved;
      return;
    }
    r.mine[lang][key]=entry;
  }
  function versions(catalog,base) {
    for(const [kind,ids] of Object.entries(base)) for(const [k,n] of Object.entries(ids))
      check((catalog[kind]?.[k]?.version || 0)===n,'Конфликт версий: сравните с текущей публикацией');
  }
  async function publish(lang,action,proposed,base,submission,aliases={},noteVersion,bulk=false,receipt) {
    check(moderator(),'Публиковать может только модератор');
    const r=repo(),catalog=await r.readCatalog(lang);
    versions(catalog,base);
    if(['publish','directPublish'].includes(action))ready(lang,proposed,catalog);
    if(submission) {
      const actual=await r.request(r.lang(lang)+'/submissions/'+submission.authorUid+'/'+submission.submissionId);
      check(actual?.status==='pending','По этой заявке уже принято решение. Обновите список.');
    }
    const operationId=id('O'),rev=catalog.head.rev+1,now=Date.now();
    const log={rev,action,paths:{},resultVersions:{},origin:receipt?'import':submission?.origin || 'editor',
      authorUid:submission?.authorUid || r.uid,moderatorUid:r.uid,updatedAt:now},body={'catalog/head':{operationId,rev,updatedAt:now}};
    if(submission || action==='directPublish'){
      const kind=proposed.lexemes?'lexemes':'tasks';
      const target=submission || receipt?.primary || {kind,entityId:Object.keys(proposed[kind])[0]};
      await ReviewNotes.clearPatch(lang,target,body,noteVersion);
      if(!submission)for(const [collection,records] of Object.entries(proposed))for(const id of Object.keys(records)){
        if(collection===target.kind && id===target.entityId)continue;
        // A separate nonempty note needs its own review, not incidental clearance.
        const path='reviewNotes/catalog/'+collection+'/'+id;
        const note=await r.request(r.lang(lang)+'/'+path);
        if(!note)continue;
        check(!note.text.trim(),'У связанной записи есть отдельное замечание');
        body[path]={version:note.version+1,text:'',moderatorUid:r.uid,updatedAt:now};
      }
    }
    if(submission) {
      const {authorUid,submissionId}=submission;
      Object.assign(log,{authorUid,submissionId});
      const path='submissions/'+authorUid+'/'+submissionId;
      body[path+'/status']='approved';
      body[path+'/decision']={status:'approved',moderatorUid:r.uid,operationId,decidedAt:now};
    }
    for(const [kind,items] of Object.entries(proposed)) for(const [key,value] of Object.entries(items)) {
      check(['tasks','lexemes','sentences'].includes(kind) && C.valid(key) && Object.hasOwn(base[kind] || {},key),'Неверная ссылка');
      const old=catalog[kind]?.[key];
      if(kind==='lexemes' && action==='publish') {
        check(C.matches(catalog,kind,key,value,proposed)!=='Полные дубли','Полное совпадение. Используйте решение «Дубль».');
        const matches=candidates(catalog,value.forms[value.lemmaFormId].text,key);
        check(!matches.length || !bulk && confirm('Отдельная лексема? Проверьте совпадения:\n'+matches.join('\n')),'Публикация отменена');
        for(const ex of Object.values(value.examples || {})) check(proposed.sentences?.[ex.sentenceId] ||
          catalog.sentences?.[ex.sentenceId]?.state==='active','Пример не опубликован');
      }
      if(submission)check(Object.hasOwn(submission.proposed[kind] || {},key),'Запись не входит в заявку');
      (log.paths[kind] ||= {})[key]=true;
      (log.resultVersions[kind] ||= {})[key]=(old?.version || 0)+1;
      body['catalog/'+kind+'/'+key]={...C.content(value),version:(old?.version || 0)+1,authorUid:old?.authorUid || log.authorUid,
        updatedAt:now,state:action==='archive' || action==='merge' && aliases[kind]?.[key]?'archived':'active'};
    }
    for(const [kind,ids] of Object.entries(aliases)) for(const [key,toId] of Object.entries(ids)) {
      check(C.valid(key) && C.valid(toId) && key!==toId,'Неверная ссылка');
      (log.paths.aliases ||= {})[kind]=true;
      body['catalog/aliases/'+kind+'/'+key]={kind,toId,rev};
    }
    const updated=structuredClone(catalog);
    for(const [path,value] of Object.entries(body)) {
      const [,kind,k]=path.split('/');
      if(['lexemes','tasks','sentences'].includes(kind))(updated[kind] ||= {})[k]=value;
    }
    C.validate(updated,lang,{changes:proposed});
    body['catalog/changes/'+operationId]=log;
    try {
      if(receipt)await commitImport(lang,body,receipt,operationId,log.resultVersions);
      else await r.request(r.lang(lang),{method:'PATCH',body});
    }
    catch(e) {
      const committed=await r.request(r.lang(lang)+'/catalog/changes/'+operationId);
      if(!committed) {
        await r.refresh();
        throw Error('Публикация не подтверждена. Сравните версии. '+e.message);
      }
    }
    r.catalog[lang]=await r.readCatalog(lang);
  }
  async function commitImport(lang,body,receipt,operationId,resultVersions){
    const r=repo(),patch={};
    for(const [path,value] of Object.entries(body))patch['languages/'+lang+'/'+path]=value;
    for(const [key,result] of Object.entries(receipt.rows)){
      check(C.valid(key) && C.valid(receipt.batch),'Недопустимая метка');
      patch['users/'+r.uid+'/importResults/'+receipt.batch+'/'+key]={operationId,appliedAt:Date.now(),result,resultVersions};
    }
    try{await r.request(r.root,{method:'PATCH',body:patch});}
    catch(error){
      const saved=await r.request(r.user+'/importResults/'+receipt.batch+'/'+Object.keys(receipt.rows)[0]);
      if(saved?.operationId!==operationId)throw error;
    }
  }
  async function importGroup(lang,kind,entityId,proposed,baseVersions,receipt,submission,noteVersion){
    const r=repo(),catalog=await r.readCatalog(lang);
    versions(catalog,baseVersions);
    ready(lang,proposed,catalog);
    receipt.primary={kind,entityId};
    if(moderator())return publish(lang,submission?'publish':'directPublish',proposed,baseVersions,submission,{},noteVersion,false,receipt);
    check(!submission,'Требуются права модератора');
    const entry={entityId,kind,proposed,baseVersions,origin:'import',status:'pending',authorUid:r.uid,
      ...r.member.displayName && {authorName:r.member.displayName},draftVersion:0,createdAt:Date.now()};
    C.validate(C.overlay(catalog,{entry},{}),lang,{changes:entry.proposed});
    const key=id('Q');
    await commitImport(lang,{['submissions/'+r.uid+'/'+key]:entry},receipt,key,{submissions:{[key]:1}});
  }
  const targetFields=[['senses','sense',['recognition']],['forms','form',['spelling','recognition']],['groups','group',['spelling','recognition']]];
  async function merge(lang,key) {
    const catalog=repo().catalog[lang],from=catalog.lexemes[key];
    check(from?.state==='active','Объединять можно только публикации');
    const chosen=await chooseDuplicate(catalog,{kind:'lexemes',entityId:key,proposed:{lexemes:{[key]:from}}},true);
    if(!chosen)return false;
    const {main,targets}=chosen;
    const to=structuredClone(catalog.lexemes[main]);
    check(main!==key && to?.state==='active','Выберите другую активную запись');
    const ids={[key]:main};
    for(const [k,v] of Object.entries(targets))ids[decodeURIComponent(k.split(':')[1])]=decodeURIComponent(v.split(':')[1]);
    for(const field of ['senses','forms','groups','examples']) for(const [k,v] of Object.entries(from[field] || {}))
      if(!ids[k])(to[field] ||= {})[k]={...v,...v.senseId && {senseId:ids[v.senseId] || v.senseId}};
    for(const [slot,forms] of Object.entries(from.grammar.slots || {})) {
      const slots=to.grammar.slots ||= {};
      slots[slot]=[...new Set([...(slots[slot] || []),...forms.map(k=>ids[k] || k)])];
    }
    const proposed={lexemes:{[main]:to,[key]:from}},base={lexemes:{[main]:to.version,[key]:from.version}};
    const replace=(v,field)=>Array.isArray(v)?v.map(i=>replace(i,field)):v && typeof v==='object'
      ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,replace(x,k)]))
      : /Id(s)?$/.test(field) && Object.hasOwn(ids,v)?ids[v]:v;
    for(const kind of ['sentences','tasks','lexemes']) for(const [k,v] of Object.entries(catalog[kind] || {})) {
      if(kind==='lexemes' && (k===key || k===main))continue;
      const updated=replace(v,'');
      if(JSON.stringify(updated)!==JSON.stringify(v)) {
        (proposed[kind] ||= {})[k]=updated;(base[kind] ||= {})[k]=v.version;
      }
    }
    await publish(lang,'merge',proposed,base,null,{lexemes:{[key]:main},targets});
  }
  function chooseDuplicate(catalog,s,merging=false) {
    const from=s.proposed[s.kind][s.entityId];
    const records=Object.entries(catalog[s.kind] || {}).filter(([key,v])=>key!==s.entityId && v.state==='active' && !!v.grammar?.irregular===!!from.grammar?.irregular);
    check(records.length,'Нет других опубликованных записей для сравнения.');
    const dialog=add(Workbench.doc.body,'dialog','','review-dialog card-surface');
    const form=add(dialog,'form');
    form.method='dialog';
    add(form,'strong',(merging?'Объединение: ':'Дубль: ')+title(from));
    const search=add(add(form,'label','Найти в словаре'),'input');
    search.type='search';
    const select=add(add(form,'label','Основная запись'),'select');
    select.required=true;
    const mapping=add(form,'div');
    const submit=add(form,'button',merging?'Объединить':'Отметить дублем','tab-btn is-active');
    const cancel=add(form,'button','Отмена','tab-btn');
    cancel.type='button';
    cancel.onclick=()=>dialog.close();
    const names=records.map(([,v])=>title(v));
    const matches=[];
    select.onchange=()=>{
      mapping.replaceChildren();
      matches.length=0;
      const to=records[select.value]?.[1];
      if(!to || s.kind==='tasks')return;
      add(mapping,'p','Проверьте соответствие значений и форм для переноса прогресса.','review-note');
      for(const [field,type,skills] of targetFields) {
        const label=x=>NlMarkup.clean(x.text) || x.ru?.join(' / ') || FORM_KEY_LABELS[x.code] || x.code;
        const choices=Object.entries(to[field] || {});
        for(const [key,value] of Object.entries(from[field] || {})) {
          const picker=add(add(mapping,'label',label(value)+' →'),'select');
          picker.required=true;
          add(picker,'option','Выберите соответствие').value='';
          if(merging)add(picker,'option','Перенести отдельно').value='+';
          for(const [id,v] of choices)add(picker,'option',label(v)).value=id;
          const same=choices.filter(([,v])=>label(v)===label(value));
          if(same.length===1)picker.value=same[0][0];
          matches.push({type,skills,key,picker});
        }
      }
    };
    search.oninput=()=>{
      select.replaceChildren();
      add(select,'option','Выберите запись').value='';
      names.forEach((name,i)=>{
        if(name.toLowerCase().includes(search.value.trim().toLowerCase()))add(select,'option',name).value=i;
      });
      select.onchange();
    };
    search.oninput();
    submit.value='confirm';
    dialog.showModal();
    return new Promise(resolve=>{
      dialog.onclose=()=>{
        dialog.remove();
        if(dialog.returnValue!=='confirm')return resolve(null);
        const targets={};
        for(const {type,skills,key,picker} of matches)if(picker.value!=='+')for(const skill of skills)
          targets[C.target(type,key,skill)]=C.target(type,picker.value,skill);
        resolve({main:records[select.value][0],targets});
      };
    });
  }
  async function decide(lang,s,status) {
    const r=repo();
    if(status==='approved')return publish(lang,'publish',s.proposed,s.baseVersions,s);
    const decision={operationId:id('O'),decidedAt:Date.now(),moderatorUid:r.uid,status};
    if(status==='duplicate') {
      const selection=await chooseDuplicate(r.catalog[lang],s);
      if(!selection)return false;
      const {main}=selection;
      const to=r.catalog[lang][s.kind]?.[main];
      check(to?.state==='active' && s.entityId!==main,'Нужна активная запись');
      if(s.kind==='tasks')check(Object.keys(s.proposed.tasks[s.entityId].stages).every(k=>to.stages[k]),'Нет соответствия этапов');
      const targets=s.kind==='lexemes'?selection.targets:
        Object.fromEntries(Object.keys(to.stages).map(k=>[C.target('task',s.entityId,k),C.target('task',main,k)]));
      decision.mapping={toId:main,targets};
    } else {
      decision.comment=prompt('Комментарий автору');
      if(decision.comment===null)return false;
      check(decision.comment?.trim(),'Нужен комментарий');
    }
    const path='submissions/'+s.authorUid+'/'+s.submissionId;
    const body={[path+'/status']:status,[path+'/decision']:decision};
    await ReviewNotes.clearPatch(lang,s,body);
    check((await r.request(r.lang(lang)+'/'+path+'/status'))==='pending','По заявке уже принято решение');
    await r.request(r.lang(lang),{method:'PATCH',body});
  }
  function button(node,text,run,primary=false) {
    const b=add(node,'button',text,'tab-btn'+(primary?' is-active':''));
    b.type='button';
    b.onclick=async()=>{
      const buttons=node.querySelectorAll('button');
      buttons.forEach(btn=>btn.disabled=true);
      try {if(await run()!==false)await pullAllFromFirebase();}
      catch(e) {setStatus(e.message,true);}
      finally {buttons.forEach(btn=>btn.disabled=false);}
    };
    return b;
  }
  function editButtons(box,lang,d,label) {
    const item=d.proposed[d.kind][d.entityId];
    const kind=item.stages?'sentences':item.grammar.irregular?'verbs':'vocab';
    const senses=kind==='vocab'?Object.entries(item.senses):[[null,null]];
    for(const [id,sense] of senses) {
      const text=senses.length>1?label+': '+sense.ru.join(' / '):label;
      const edit=add(box,'button',text,'tab-btn');
      edit.type='button';
      edit.onclick=()=>Workbench.edit(()=>editReviewEntry(lang,kind,d.entityId,id));
    }
  }
  let inboxRevision=0;
  // Profiles are private. Keep aliases consistent while the moderator works.
  const authors=new Map();
  function eligible(row) {
    if(row.entry.status!=='pending' || row.match!=='Нет совпадений')return false;
    try {
      const {entry,lang}=row,catalog=repo().catalog[lang];
      versions(catalog,entry.baseVersions);
      ready(lang,entry.proposed,catalog);
      C.validate(C.overlay(catalog,{candidate:entry},{}),lang,{changes:entry.proposed});
      return true;
    } catch {return false;}
  }
  function pendingDrafts() {
    const r=repo(),readyList=[],blocked=[];
    for(const lang of C.languages) {
      const catalog=r.catalog[lang];
      for(const d of Object.values(r.drafts[lang] || {})) {
        if(C.alreadyPublished(catalog,d))continue;
        const prev=own(lang,d.entityId)?.[1];
        if(prev && prev.draftVersion>=d.version)continue;
        const item=d.proposed[d.kind][d.entityId];
        const label=title(item);
        if(needsLesson(d)){blocked.push({lang,entry:d,label,reason:'Сначала укажите урок в словаре'});continue;}
        try {
          ready(lang,d.proposed,catalog);
          readyList.push({lang,entry:d,cells:{record:label}});
        } catch(e) {
          blocked.push({lang,entry:d,label,reason:e.message});
        }
      }
    }
    return {ready:readyList,blocked};
  }
  async function sendDrafts(selection) {
    const errors=[];
    for(const row of selection){
      try{await send(row.lang,row.entry);}
      catch(e){errors.push(row.cells.record+': '+e.message);}
    }
    return {sent:selection.length-errors.length,errors};
  }
  async function bulkSend(selection) {
    const {sent,errors}=await sendDrafts(selection);
    await pullAllFromFirebase();
    const verb=moderator()?'Опубликовано: ':'Отправлено на ревью: ';
    Workbench.status(verb+sent+' · Ошибок: '+errors.length+(errors.length?' · '+errors.join('; '):''));
  }
  async function bulkPublish(selection) {
    const errors=[];
    for(const {row,version} of selection){
      const {lang,entry}=row;
      try{
        const s=row.noteState;
        check(!s.dirty && !s.busy && !s.error && s.saved.version===version && !s.saved.text.trim(),'Заметка изменилась');
        await publish(lang,'publish',entry.proposed,entry.baseVersions,entry,{},version,true);
      }catch(e){errors.push(row.cells.record+': '+e.message);}
    }
    await pullAllFromFirebase();
    Workbench.status('Опубликовано: '+(selection.length-errors.length)+'. '+errors.join('; '));
  }
  async function refreshInbox() {
    const r=repo(),revision=++inboxRevision;
    const pending=[],notes={},decisions=[];
    const inbox=document.createElement('div'),rows=[];
    inbox.replaceChildren();
    add(inbox,'p','Загружаем заявки…','review-note');
    try {
      for(const lang of C.languages) {
        const [all,initial,comments]=await Promise.all(['submissions','initialReview','reviewNotes'].map(name=>r.request(r.lang(lang)+'/'+name)));
        notes[lang]=comments;
        if(revision!==inboxRevision || repo()!==r)return;
        for(const [uid,entries] of Object.entries(all || {})) for(const [submissionId,s] of Object.entries(entries)) {
          if(s.status!=='pending'){
            const entry={...s,submissionId};
            const box=card(inbox,lang,entry,r.catalog[lang]);
            decisions.push(Workbench.model(lang,entry,box,s.authorName || 'Участник'));
            continue;
          }
          if(uid!==r.uid && !authors.has(uid))authors.set(uid,'Участник №'+(authors.size+1));
          pending.push({lang,author:uid===r.uid?'Вы':s.authorName || authors.get(uid),entry:{...s,submissionId,authorUid:uid,initial:!!initial?.[uid]?.[submissionId]}});
        }
      }
    } catch(error) {
      if(revision===inboxRevision)el('inbox-count').textContent='Ошибка';
      throw error;
    }
    inbox.replaceChildren();
    for(const {lang,author,entry} of pending.sort((a,b)=>a.entry.createdAt-b.entry.createdAt)) {
      const box=card(inbox,lang,entry,r.catalog[lang],author);
      const edit=add(box,'button','✎ Исправить и опубликовать','tab-btn');
      edit.type='button';
      edit.onclick=()=>Workbench.edit(()=>openSubmissionEditor(lang,entry));
      const row=Workbench.model(lang,entry,box,author);
      row.match=C.matches(r.catalog[lang],entry.kind,entry.entityId,row.item,entry.proposed);
      ReviewNotes.attach(row,notes[lang]);
      rows.push(row);
      for(const [status,label] of Object.entries({approved:'Одобрить',changes:'На исправление',rejected:'Отклонить',duplicate:'Дубль'}))
        button(box,label,()=>decide(lang,entry,status),status==='approved');
    }
    el('inbox-count').textContent=pending.length;
    return {rows,notes,decisions};
  }
  async function panel() {
    const r=repo(),mine=document.createElement('div'),rows=[];
    mine.replaceChildren();
    el('inbox').hidden=!moderator();
    const history=[],archiveItems=[];
    for(const lang of C.languages) {
      const catalog=r.catalog[lang];
      for(const d of Object.values(r.drafts[lang] || {})) {
        if(C.alreadyPublished(catalog,d))continue;
        const prev=own(lang,d.entityId)?.[1];
        if(prev && prev.draftVersion>=d.version)continue;
        const box=card(mine,lang,d,catalog);
        let canSend=false;
        if(needsLesson(d))add(box,'p','Укажите урок, чтобы отправить черновик на проверку.','review-comment');
        else {
          try {
            ready(lang,d.proposed,catalog);
            button(box,moderator()?'Опубликовать':'Отправить на ревью',()=>send(lang,d),true);
            canSend=true;
          } catch(e) { add(box,'p',e.message,'review-comment'); }
        }
        editButtons(box,lang,d,'Изменить');
        const row=Workbench.model(lang,d,box);
        row.canSend=canSend;
        row.needsAttention=!!box.querySelector('.review-comment');
        rows.push(row);
      }
      for(const [submissionId,entry] of Object.entries(r.mine[lang]))history.push({lang,entry,submissionId});
      if(!moderator())continue;
      for(const kind of ['lexemes','tasks']) for(const [key,v] of Object.entries(catalog[kind] || {})) {
        if(catalog.aliases?.[kind]?.[key])continue;
        const archived=v.state==='archived';
        const entry={kind,entityId:key,status:archived?'archive':'approved',updatedAt:v.updatedAt,
          proposed:{[kind]:{[key]:v}}};
        const box=card(mine,lang,entry,catalog);
        if(!archived){
          const edit=add(box,'button','✎ Изменить','tab-btn');
          edit.type='button';
          edit.onclick=()=>Workbench.edit(()=>openSubmissionEditor(lang,{...entry,catalogEdit:true}));
          if(kind==='lexemes')button(box,'Объединить',()=>merge(lang,key));
        }
        button(box,archived?'Восстановить':'В архив',()=>archive(lang,kind,key,archived));
        const row=Workbench.model(lang,entry,box);
        row.archived=archived;
        archiveItems.push(row);
      }
    }
    for(const {lang,entry,submissionId} of history.sort((a,b)=>b.entry.createdAt-a.entry.createdAt)) {
      const box=card(mine,lang,entry,r.catalog[lang]);
      const row=Workbench.model(lang,{...entry,submissionId},box);
      row.needsAttention=entry.status==='changes' &&
        !Object.values(r.mine[lang]).some(later=>later.previousId===submissionId);
      rows.push(row);
      if(row.needsAttention){
        const retry=add(box,'button','Исправить','tab-btn');
        retry.type='button';
        retry.onclick=()=>Workbench.edit(()=>openSubmissionEditor(lang,{...entry,submissionId,retry:true}));
      }
    }
    const pending=moderator()?await refreshInbox():{rows:[],decisions:[]};
    if(pending && repo()===r){
      for(const row of archiveItems)if(!row.archived)ReviewNotes.attach(row,pending.notes[row.lang]);
      Workbench.refresh(rows,pending.rows,archiveItems,pending.decisions);
    }
  }
  async function archive(lang,kind,key,restore=false) {
    const v=repo().catalog[lang][kind]?.[key];
    check(v,'Сначала опубликуйте запись');
    await publish(lang,restore?'restore':'archive',{[kind]:{[key]:v}},{[kind]:{[key]:v.version}});
  }
  // The operator selects only confirmed changes. Never infer ownership from an
  // email, cached connection URL, dirty-tab bit, or the first successful login.
  async function restoreBrowser(r,input,tabs) {
    check(r===repo() && input?.ownerUid===r.uid && input.projectId===FirebaseClient.project.projectId &&
      input.datasetId===r.root.split('/')[1] && C.valid(input.importId),'Не совпадает владелец, проект или набор');
    const done=JSON.parse(r.settings.legacyImports?.value || '[]');
    check(!done.includes(input.importId),'Этот перенос уже завершён');
    const edits=input.edits || [],settings=input.settings || {};
    check(Array.isArray(edits) && edits.every(e=>Object.hasOwn(tabs,e.tab) && C.valid(e.entityId) && e.row),'Проверьте список правок');
    const origin='browser:'+input.importId;
    const allowed=['lang','mode','category','requestRetention','autoplay','nlGrammarHighlight','nlPronounFilter','nlTenseFilter',
      'nlContextPerson','nlContextDifficulty','maskTargetMode','verbDictPronounTab','verbDictExpanded'];
    const preferences={};
    if(settings.trainer)preferences.trainer=Object.fromEntries(allowed.filter(k=>['boolean','string','number'].includes(typeof settings.trainer[k]))
      .map(k=>[k,settings.trainer[k]]));
    if(typeof settings.palette==='boolean')preferences.palette=settings.palette;
    if(Array.isArray(settings.columns))preferences.columns=settings.columns.map(({id,visible,label})=>({id,visible:!!visible,label:String(label)}));
    const events=input.events || [];
    check(Array.isArray(events),'Проверьте локальную очередь');
    const available={};
    const queue=events.map(e=>{
      check(C.languages.includes(e.lang) && C.valid(e.eventId) && C.valid(e.presentationId) && C.valid(e.entityId) &&
        Number.isSafeInteger(e.occurredAt) && e.occurredAt>=0 && e.schedulerVersion===1 && Number.isInteger(e.entityVersion) &&
        e.requestRetention>=0.8 && e.requestRetention<=0.97 && typeof e.mode==='string' && ['normal','control'].includes(e.sessionKind),
        'Нужны исходные ID, версия и время ответа');
      const effects={};
      const targets=available[e.lang] ||= C.validate(working(e.lang),e.lang,{privateDrafts:true});
      for(const [old,{rating,correct}] of Object.entries(e.effects || {})) {
        const key=input.targets?.[e.lang]?.[old];
        check(targets.has(key) && Number.isInteger(rating) && rating>=1 && rating<=4 && typeof correct==='boolean','Проверьте соответствие целей');
        if(!effects[key] || rating<effects[key].rating)effects[key]={rating,correct};
      }
      check(Object.keys(effects).length,'Нет навыка');
      const {eventId,presentationId,entityId,entityVersion,lang,occurredAt,schedulerVersion,requestRetention,mode,sessionKind}=e;
      return {eventId,presentationId,entityId,entityVersion,lang,occurredAt,schedulerVersion,requestRetention,mode,sessionKind,effects};
    });
    check(new Set(queue.map(e=>e.eventId)).size===queue.length && new Set(queue.map(e=>e.presentationId)).size===queue.length,'Повтор ID ответа');
    check(confirm('Подтвердите владельца '+r.uid+'. Правок: '+edits.length+', локальных ответов: '+queue.length+
      '. Уже заданные настройки сохранятся. Продолжить?'),'Перенос отменён');
    for(const {tab,entityId,senseId,row} of edits) {
      const meta=tabs[tab];
      const saved=r.drafts[meta.lang]?.[entityId];
      if(saved?.origin===origin)continue;
      check(!saved,'Сначала сравните существующий черновик: '+entityId);
      const old=r.view(meta.lang,{editor:true})[meta.kind].find(v=>v.entityId===entityId && (!senseId || v.senseId===senseId));
      check(old || !r.catalog[meta.lang][meta.kind==='sentences'?'tasks':'lexemes']?.[entityId],'Проверьте ID и значение');
      await draft(meta,C.content(row),old || {entityId},origin);
    }
    for(const [key,value] of Object.entries(preferences))if(!r.settings[key])await r.setting(key,value);
    for(const event of queue) {
      const sent=await r.request(r.learning+'/eventIds/'+event.eventId);
      if(!sent && !r.queue.events.some(e=>e.eventId===event.eventId))await r.record(event);
    }
    await r.setting('legacyImports',[...done,input.importId]);
  }
  g.CourseEditor={importGroup,eligible,bulkPublish,bulkSend,pendingDrafts,sendDrafts,restoreBrowser,draft,panel,refreshInbox,archive,merge,moderator,candidates,working};
})(window);
