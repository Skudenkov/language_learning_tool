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
  function working(lang) {
    const r=repo();
    return C.overlay(r.catalog[lang],r.drafts[lang],r.mine[lang]);
  }
  async function draft(meta,row,existing,origin='editor') {
    const {lang,kind}=meta,r=repo(),catalog=working(lang);
    const type=kind==='sentences'?'tasks':'lexemes';
    const key=existing?.entityId || id(type==='tasks'?'T':'L');
    const previous=own(lang,key);
    check(previous?.[1].status!=='pending','Заявка на проверке. Дождитесь решения.');
    const input={...row,entityId:key,senseId:row.addSense?id("S"):existing?.senseId,order:existing?.order ?? Object.keys(catalog.tasks || {}).length};
    if(!row.addSense && existing && existing.ru===row.ru && existing.senseId)input.ru=catalog.lexemes[key].senses[existing.senseId].ru;
    if(type==='lexemes') {
      const match=candidates(catalog,row.word || row.lemma,key);
      if(match.length) {
        const reason=prompt('Возможные дубли:\n'+match.join('\n')+'\nУкажите отличие новой записи или отмените и исправьте существующую.');
        check(reason?.trim(),'Сохранение отменено');
        origin+=': '+reason;
      }
    }
    const proposed=C.proposal(input,kind,lang,catalog);
    C.validate(C.overlay(catalog,{[key]:{entityId:key,proposed}},{}),lang,{privateDrafts:true});
    const baseVersions={};
    for(const [collection,items] of Object.entries(proposed)) for(const k of Object.keys(items))
      (baseVersions[collection] ||= {})[k]=r.catalog[lang][collection]?.[k]?.version || 0;
    const map=r.drafts[lang] ||= {};
    const fields={entityId:key,kind:type,origin,baseVersions,proposed,...previous && {previousId:previous[0]}};
    map[key]=await r.save('drafts/'+lang+'/'+key,fields,map[key]);
    return key;
  }
  const needsLesson=d=>Object.values(d.proposed.lexemes || {}).some(lex=>Object.values(lex.senses).some(s=>s.lessonPending));
  async function send(lang,d) {
    check(!needsLesson(d),'Сначала укажите урок в словаре');
    const r=repo(),{version,updatedAt,...fields}=d;
    const entry={...fields,draftVersion:version,authorUid:r.uid,createdAt:Date.now(),status:'pending'};
    const key=id('Q');
    await r.request(r.lang(lang)+'/submissions/'+r.uid+'/'+key,{method:'PUT',body:entry});
    r.mine[lang][key]=entry;
  }
  function versions(catalog,base) {
    for(const [kind,ids] of Object.entries(base)) for(const [k,n] of Object.entries(ids))
      check((catalog[kind]?.[k]?.version || 0)===n,'Конфликт версий: сравните с текущей публикацией');
  }
  async function publish(lang,action,proposed,base,submission,aliases={}) {
    const r=repo(),catalog=await r.readCatalog(lang);
    versions(catalog,base);
    const operationId=id('O'),rev=catalog.head.rev+1,now=Date.now();
    const log={rev,action,paths:{}},body={'catalog/head':{operationId,rev,updatedAt:now}};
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
        const matches=candidates(catalog,value.forms[value.lemmaFormId].text,key);
        check(!matches.length || confirm('Отдельная лексема? Проверьте совпадения:\n'+matches.join('\n')),'Публикация отменена');
        for(const ex of Object.values(value.examples || {})) check(proposed.sentences?.[ex.sentenceId] ||
          catalog.sentences?.[ex.sentenceId]?.state==='active','Пример не опубликован');
      }
      (log.paths[kind] ||= {})[key]=true;
      body['catalog/'+kind+'/'+key]={...C.content(value),version:(old?.version || 0)+1,authorUid:old?.authorUid || submission.authorUid,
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
    C.validate(updated,lang);
    body['catalog/changes/'+operationId]=log;
    try {await r.request(r.lang(lang),{method:'PATCH',body});}
    catch(e) {
      const committed=await r.request(r.lang(lang)+'/catalog/changes/'+operationId);
      if(!committed) {
        await r.refresh();
        throw Error('Публикация не подтверждена. Сравните версии. '+e.message);
      }
    }
  }
  const targetFields=[['senses','sense',['recognition']],['forms','form',['spelling','recognition']],['groups','group',['spelling','recognition']]];
  function matchTargets(from,to) {
    const targets={};
    for(const [field,type,skills] of targetFields) {
      for(const [k,v] of Object.entries(from[field] || {})) {
        const choices=Object.entries(to[field] || {});
        const label=x=>x.text || x.ru?.join(' / ') || x.code;
        const suggested=choices.find(([,x])=>label(x)===label(v))?.[0] || '';
        const key=prompt(label(v)+' → ID или «+» для переноса:\n'+choices.map(([i,x])=>i+' '+label(x)).join('\n'),suggested);
        check(key==='+' || Object.hasOwn(to[field] || {},key),'Не выбрана цель');
        if(key==='+')continue;
        for(const skill of skills)targets[C.target(type,k,skill)]=C.target(type,key,skill);
      }
    }
    return targets;
  }
  async function merge(lang,key) {
    const catalog=repo().catalog[lang],from=catalog.lexemes[key];
    const main=prompt('Основная запись: ID\n'+candidates(catalog,from.forms[from.lemmaFormId].text,key,true).join('\n'));
    const to=structuredClone(catalog.lexemes[main]);
    check(main!==key && to?.state==='active','Выберите другую активную запись');
    const targets=matchTargets(from,to);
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
  function chooseDuplicate(catalog,s) {
    const from=s.proposed[s.kind][s.entityId];
    const records=Object.entries(catalog[s.kind] || {}).filter(([key,v])=>key!==s.entityId && v.state==='active');
    check(records.length,'Нет других опубликованных записей для сравнения.');
    const dialog=add(document.body,'dialog','','review-dialog card-surface');
    const form=add(dialog,'form');
    form.method='dialog';
    add(form,'strong','Дубль: '+title(from));
    const search=add(add(form,'label','Найти в словаре'),'input');
    search.type='search';
    const select=add(add(form,'label','Основная запись'),'select');
    select.required=true;
    const mapping=add(form,'div');
    const submit=add(form,'button','Отметить дублем','tab-btn is-active');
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
        for(const {type,skills,key,picker} of matches)for(const skill of skills)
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
    await r.request(r.lang(lang)+'/submissions/'+s.authorUid+'/'+s.submissionId,{method:'PATCH',body:{status,decision}});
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
      edit.onclick=()=>editReviewEntry(lang,kind,d.entityId,id);
    }
  }
  let inboxRevision=0;
  // Profiles are private. Keep aliases consistent while the moderator works.
  const authors=new Map();
  async function refreshInbox() {
    const r=repo(),revision=++inboxRevision;
    const pending=[];
    const inbox=el('inbox-items');
    inbox.replaceChildren();
    add(inbox,'p','Загружаем заявки…','review-note');
    try {
      for(const lang of C.languages) {
        const all=await r.request(r.lang(lang)+'/submissions');
        if(revision!==inboxRevision || repo()!==r)return;
        for(const [uid,entries] of Object.entries(all || {})) for(const [submissionId,s] of Object.entries(entries)) {
          if(s.status!=='pending')continue;
          if(uid!==r.uid && !authors.has(uid))authors.set(uid,'Участник №'+(authors.size+1));
          pending.push({lang,author:uid===r.uid?'Вы':authors.get(uid),entry:{...s,submissionId,authorUid:uid}});
        }
      }
    } catch(error) {
      if(revision===inboxRevision)inbox.textContent='Не удалось загрузить заявки. Закройте и снова откройте раздел.';
      throw error;
    }
    inbox.replaceChildren();
    for(const {lang,author,entry} of pending.sort((a,b)=>a.entry.createdAt-b.entry.createdAt)) {
      const box=card(inbox,lang,entry,r.catalog[lang],author);
      for(const [status,label] of Object.entries({approved:'Одобрить',changes:'На исправление',rejected:'Отклонить',duplicate:'Дубль'}))
        button(box,label,()=>decide(lang,entry,status),status==='approved');
    }
    el('inbox-count').textContent=pending.length;
    if(!pending.length)add(inbox,'p','Нет заявок на проверку.','review-note');
  }
  async function panel() {
    const r=repo(),mine=el('my-items');
    mine.replaceChildren();
    el('inbox').hidden=!moderator();
    const history=[],archiveItems=[];
    for(const lang of C.languages) {
      const catalog=r.catalog[lang];
      for(const d of Object.values(r.drafts[lang] || {})) {
        const prev=own(lang,d.entityId)?.[1];
        if(prev && prev.draftVersion>=d.version)continue;
        const box=card(mine,lang,d,catalog);
        if(needsLesson(d))add(box,'p','Укажите урок, чтобы отправить черновик на проверку.','review-comment');
        else button(box,'Отправить на проверку',()=>send(lang,d),true);
        editButtons(box,lang,d,'Изменить');
      }
      for(const entry of Object.values(r.mine[lang]))history.push({lang,entry});
      if(!moderator())continue;
      for(const kind of ['lexemes','tasks']) for(const [key,v] of Object.entries(catalog[kind] || {})) {
        if(v.state!=='archived' || catalog.aliases?.[kind]?.[key])continue;
        archiveItems.push({lang,kind,key,v});
      }
    }
    for(const {lang,entry} of history.sort((a,b)=>b.entry.createdAt-a.entry.createdAt)) {
      const box=card(mine,lang,entry,r.catalog[lang]);
      if(entry.status==='changes' && own(lang,entry.entityId)?.[1]===entry &&
        !(r.drafts[lang]?.[entry.entityId]?.version>entry.draftVersion))editButtons(box,lang,entry,'Исправить');
    }
    if(!mine.childElementCount)add(mine,'p','Заявок и черновиков пока нет. Добавьте или измените запись в словаре.','review-note');
    for(const {lang,kind,key,v} of archiveItems) {
      const box=card(mine,lang,{kind,entityId:key,status:'archive',proposed:{[kind]:{[key]:v}}},r.catalog[lang]);
      button(box,'Восстановить',()=>archive(lang,kind,key,true));
    }
    if(moderator())await refreshInbox();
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
  g.CourseEditor={restoreBrowser,draft,panel,refreshInbox,archive,merge,moderator,candidates,working};
})(window);
