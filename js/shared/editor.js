/* Per-object drafts and immutable submissions; no DOM-derived paths. */
(function(g) {
  'use strict';
  const C=CourseCatalog,{check,id}=C;
  const repo=()=>Account.repo;
  const el=k=>document.getElementById(k);
  const own=(lang,key)=>Object.entries(repo().mine[lang]).filter(([,s])=>s.entityId===key)
    .sort((a,b)=>b[1].createdAt-a[1].createdAt)[0];
  const moderator=()=>repo().member.role==='moderator';
  const describe=(key,v)=>[key,v.forms?.[v.lemmaFormId]?.text || v.topic, v.grammar?.pos,
    ...Object.values(v.senses || {}).map(s=>s.ru.join(' / ')+' '+(s.lessonId || ''))].filter(Boolean).join(' · ');
  function candidates(catalog,text,except) {
    return Object.entries(catalog.lexemes || {}).filter(([k,v])=>k!==except && v.state!=='archived' &&
      C.normalize(v.forms[v.lemmaFormId].text)===C.normalize(text)).map(([k,v])=>describe(k,v));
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
  function matchTargets(from,to,transfer=true) {
    const targets={};
    for(const [field,type,skills] of [['senses','sense',['recognition']],['forms','form',['spelling','recognition']],['groups','group',['spelling','recognition']]]) {
      for(const [k,v] of Object.entries(from[field] || {})) {
        const choices=Object.entries(to[field] || {});
        const label=x=>x.text || x.ru?.join(' / ') || x.code;
        const suggested=choices.find(([,x])=>label(x)===label(v))?.[0] || '';
        const key=prompt(label(v)+(transfer?' → ID или «+» для переноса:\n':' → ID:\n')+choices.map(([i,x])=>i+' '+label(x)).join('\n'),suggested);
        check(transfer && key==='+' || Object.hasOwn(to[field] || {},key),'Не выбрана цель');
        if(key==='+')continue;
        for(const skill of skills)targets[C.target(type,k,skill)]=C.target(type,key,skill);
      }
    }
    return targets;
  }
  async function merge(lang,key) {
    const catalog=repo().catalog[lang],from=catalog.lexemes[key];
    const main=prompt('Основная запись: ID\n'+candidates(catalog,from.forms[from.lemmaFormId].text,key).join('\n'));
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
  async function decide(lang,s,status) {
    const r=repo();
    if(status==='approved')return publish(lang,'publish',s.proposed,s.baseVersions,s);
    const decision={operationId:id('O'),decidedAt:Date.now(),moderatorUid:r.uid,status};
    if(status==='duplicate') {
      const main=prompt('ID существующей записи');
      const to=r.catalog[lang][s.kind]?.[main];
      check(to?.state==='active' && s.entityId!==main,'Нужна активная запись');
      if(s.kind==='tasks')check(Object.keys(s.proposed.tasks[s.entityId].stages).every(k=>to.stages[k]),'Нет соответствия этапов');
      const targets=s.kind==='lexemes'?matchTargets(s.proposed.lexemes[s.entityId],to,false):
        Object.fromEntries(Object.keys(to.stages).map(k=>[C.target('task',s.entityId,k),C.target('task',main,k)]));
      decision.mapping={toId:main,targets};
    } else {
      decision.comment=prompt('Комментарий автору');
      check(decision.comment?.trim(),'Нужен комментарий');
    }
    await r.request(r.lang(lang)+'/submissions/'+s.authorUid+'/'+s.submissionId,{method:'PATCH',body:{status,decision}});
  }
  function button(node,text,run) {
    const b=document.createElement('button');
    b.type='button';b.textContent=text;b.className='tab-btn rounded-xl px-3 py-2 m-1';
    b.onclick=async()=>{
      b.disabled=true;
      try {await run();await pullAllFromFirebase();}
      catch(e) {setStatus(e.message,true);}
      finally {b.disabled=false;}
    };
    node.append(b);
  }
  function detail(node,title,values) {
    const box=document.createElement('details'),label=document.createElement('summary'),pre=document.createElement('pre');
    label.textContent=title;
    pre.style.cssText='max-height:22rem;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
    pre.textContent=JSON.stringify(values,null,2);box.append(label,pre);node.append(box);
    return box;
  }
  function differences(before,after,path='') {
    if(before===after)return [];
    if(!before || !after || typeof before!=='object' || typeof after!=='object')
      return [{path,было:before ?? null,стало:after ?? null}];
    return [...new Set([...Object.keys(before),...Object.keys(after)])].flatMap(k=>differences(before[k],after[k],path+'/'+k));
  }
  async function panel() {
    const r=repo(),mine=el('my-items'),inbox=el('inbox-items');
    mine.replaceChildren();inbox.replaceChildren();
    el('inbox').hidden=!moderator();
    let count=0;
    for(const lang of C.languages) {
      for(const d of Object.values(r.drafts[lang] || {})) {
        const prev=own(lang,d.entityId)?.[1];
        if(prev && prev.draftVersion>=d.version)continue;
        const box=detail(mine,lang+' · Черновик · '+describe(d.entityId,d.proposed[d.kind][d.entityId]),d.proposed);
        if(needsLesson(d))box.querySelector('summary').append(' · Без урока — укажите урок в словаре перед отправкой');
        else button(box,'Отправить на проверку',()=>send(lang,d));
      }
      for(const s of Object.values(r.mine[lang]))detail(mine,[lang,s.status,s.entityId,s.decision?.comment].filter(Boolean).join(' · '),s.proposed);
      if(!moderator())continue;
      const all=await r.request(r.lang(lang)+'/submissions');
      for(const [uid,entries] of Object.entries(all || {})) for(const [submissionId,s] of Object.entries(entries)) {
        if(s.status!=='pending')continue;
        count++;
        const old=r.catalog[lang][s.kind]?.[s.entityId];
        const box=detail(inbox,[lang,uid,s.origin,describe(s.entityId,s.proposed[s.kind][s.entityId])].join(' · '),
          {'Отличия':Object.entries(s.proposed).flatMap(([kind,items])=>Object.entries(items).flatMap(([k,item])=>{
            const {version,state,authorUid,updatedAt,...before}=r.catalog[lang][kind]?.[k] || {};
            return differences(before,item,kind+'/'+k);
          })),'Опубликовано':old || null,'Предложено':s.proposed});
        for(const [status,label] of Object.entries({approved:'Одобрить',changes:'На исправление',rejected:'Отклонить',duplicate:'Дубль'}))
          button(box,label,()=>decide(lang,{...s,submissionId},status));
      }
      for(const kind of ['lexemes','tasks']) for(const [key,v] of Object.entries(r.catalog[lang][kind] || {})) {
        if(v.state!=='archived' || r.catalog[lang].aliases?.[kind]?.[key])continue;
        const box=detail(mine,lang+' · Архив · '+describe(key,v),v);
        button(box,'Восстановить',()=>archive(lang,kind,key,true));
      }
    }
    el('inbox-count').textContent=count;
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
  g.CourseEditor={restoreBrowser,draft,panel,archive,merge,moderator,candidates,working};
})(window);
