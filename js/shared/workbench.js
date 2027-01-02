// A tab opened by the dictionary uses its authenticated handlers. A bookmark
// without an opener goes through the normal account gate in its own document.
(function(g){
  'use strict';
  const {add,fields,title}=DictionaryReview;
  const byId=id=>document.getElementById(id);
  const tabs={draft:'Черновики',pending:'Отправленные',history:'История',review:'Заявки',catalog:'Каталог',decisions:'Решения'};
  const labels={record:'Запись и действия',author:'Автор',lesson:'Урок',ru:'Переводы',example:'Примеры',
    translation:'Переводы примеров',forms:'Формы',attributes:'Прочие поля',date:'Дата',note:'Комментарий'};
  const text=v=>String(v || '').normalize('NFC').toLowerCase().trim();
  const day=ms=>{const d=new Date(ms);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const data={mine:[],review:[],catalog:[]};
  const preferences={};
  // Keep the result container alive when a refresh finishes during comparison.
  const downloads=document.createElement('div');
  downloads.className='wb-tools wb-downloads';
  function resetDownloads(){
    for(const a of downloads.querySelectorAll('a'))URL.revokeObjectURL(a.href);
    downloads.replaceChildren();
  }
  let opened,pendingMode,popup,root,active,tab,rows=[],columns=Object.keys(labels),hidden=new Set(),controls={},table,info;
  const routes={mine:'?mode=contribute',review:'?mode=review'};
  const dictionaryTitle=document.title;
  function pageMode(){
    const mode=new URLSearchParams(location.search).get('mode');
    return mode==='contribute'?'mine':mode==='review'?'review':null;
  }
  const editorDoc=()=>byId('edit-modal')?.ownerDocument || popup?.document || document;
  function returnModal(){
    for(const id of ['edit-modal','meta-edit-modal']){
      const modal=popup?.document?.getElementById(id);
      if(modal)document.body.append(modal);
    }
  }
  function edit(run){
    returnModal();
    run();
    if(!popup || popup.closed)return;
    for(const id of ['edit-modal','meta-edit-modal'])popup.document.body.append(byId(id));
  }
  function button(parent,label,fn){
    const b=add(parent,'button',label,'tab-btn');
    b.type='button';b.onclick=fn;return b;
  }
  function values(obj){return Object.values(obj || {});}
  function model(lang,entry,box,author=''){
    const repo=Account.repo,c=repo.catalog[lang],item=entry.proposed[entry.kind][entry.entityId];
    const kind=item.stages?'sentences':item.grammar.irregular?'verbs':'vocab';
    const section=Object.keys(TAB_META).find(k=>TAB_META[k].kind===kind && TAB_META[k].lang===lang);
    const cells={author,record:title(item),date:day(entry.createdAt || entry.updatedAt || Date.now())};
    const all=[];
    for(const collection of ['lexemes','tasks'])for(const v of values(entry.proposed[collection])){
      for(const [key,f] of fields(v,c,entry.proposed)){
        const value=f.marked ? NlMarkup.clean(f.value) || f.value : f.value;
        all.push(value);
        const col=key.endsWith('/ru')?'ru':key.endsWith('/lesson')||key==='lesson'?'lesson':
          key.startsWith('translation/')?'translation':key.startsWith('slot/')?'forms':
          key.startsWith('example/') || key.startsWith('sentence/')?'example':'attributes';
        const label=['attributes','forms'].includes(col)?f.label+': ':'';
        cells[col]=[cells[col],label+value].filter(Boolean).join('\n');
      }
    }
    const flagged=repo.flags[lang]?.[entry.entityId]?.value===true;
    const lessons=values(item.senses).map(s=>c.lessons?.[s.lessonId]?.label || 'Без урока');
    if(item.stages)lessons.push(c.lessons?.[item.lessonId]?.label || 'Базовые конструкции');
    const key=lang+':'+entry.entityId+':'+(entry.submissionId || entry.version || '');
    return {lang,entry,item,kind,section,box,cells,flagged,lessons,key,search:text([author,cells.record,...all].join(' '))};
  }
  function refresh(mine,pending,catalog=[],decisions=[]){
    data.mine=mine;data.review=pending;data.catalog=catalog;data.decisions=decisions;
    const todo=new Set(mine.filter(r=>r.needsAttention).map(r=>r.lang+':'+r.entry.entityId));
    byId('mine-count').textContent=todo.size;
    if(active && root?.isConnected)render();
  }
  function source(){
    if(tab==='decisions')return data.decisions;
    if(tab==='catalog')return data.catalog.filter(r=>r.archived===(preferences.catalog?.state==='Архив'));
    if(tab==='review')return data.review;
    return data.mine.filter(r=>tab==='history'?r.entry.status && r.entry.status!=='pending':
      tab==='pending'?r.entry.status==='pending':!r.entry.status);
  }
  function select(parent,key,name,items){
    const field=add(parent,'select');
    field.setAttribute('aria-label',name);
    field.add(new Option(name,''));
    for(const value of new Set(items.filter(Boolean)))field.add(new Option(value,value));
    field.value=preferences[tab][key] || '';
    field.onchange=()=>{preferences[tab][key]=field.value;draw();};
    controls[key]=field;
    return field;
  }
  function input(parent,key,name,type='search'){
    const label=add(parent,'label',type==='search'?'':name,type==='search'?'wb-search':'wb-date-field');
    const field=add(label,'input','',type==='search'?'wb-search':'');
    field.type=type;field.placeholder=name;field.setAttribute('aria-label',name);
    field.value=preferences[tab][key] || '';
    field.oninput=()=>{preferences[tab][key]=field.value;draw();};
    controls[key]=field;
    return field;
  }
  function render(){
    const doc=root.ownerDocument,scroll=doc.defaultView.scrollY;
    const old=root.querySelector('.wb-scroll')?.scrollLeft || 0;
    const top=root.querySelector('.wb-scroll')?.scrollTop || 0;
    root.replaceChildren();controls={};
    const pref=preferences[tab] ||= {};
    const header=add(root,'header','','card-surface wb-card');
    const topRow=add(header,'div','','wb-header-top');
    const titleBlock=add(topRow,'div','','wb-title-block');
    add(titleBlock,'h2',active==='mine'?'Пополнить':'Ревью');
    add(titleBlock,'p',active==='mine'
      ?'Черновики, отправленные заявки, история решений и импорт списков'
      :'Заявки участников, каталог публикаций, замечания и решения','wb-subtitle');
    const headActions=add(topRow,'div','','wb-header-actions');
    button(headActions,'Обновить',()=>pullAllFromFirebase());
    button(headActions,'Закрыть',closeWorkbench);
    const message=add(header,'p','','wb-status');message.id='work-status';message.setAttribute('role','status');
    const modeBlock=add(header,'div','','wb-mode-row');
    const modeGroup=add(modeBlock,'div','','wb-inline-group');
    add(modeGroup,'span',active==='mine'?'Режимы пополнения':'Режимы ревью','wb-label');
    for(const key of active==='mine'?['draft','pending','history']:['review','catalog','decisions']){
      const b=button(modeGroup,tabs[key],()=>{tab=key;render();});b.classList.toggle('is-active',tab===key);
    }
    bulk=null;
    if(active==='review' && tab!=='decisions'){
      const actions=add(modeBlock,'div','','wb-inline-group');
      bulk={approve:button(actions,'',()=>runBulk(false)),export:button(actions,'',()=>runBulk(true))};
      bulk.approve.hidden=tab==='catalog';
    } else if(active==='mine' && tab==='draft'){
      const actions=add(modeBlock,'div','','wb-inline-group');
      bulk={send:button(actions,'',runBulkSend)};
    }
    const records=source();
    const sections=add(header,'div','','wb-sections');
    for(const [k,name] of [['','Все'],...Object.entries(TAB_META).map(([k,v])=>[k,v.label])]){
      const count=records.filter(r=>!k || r.section===k).length;
      const b=button(sections,name+' ('+count+')',()=>{pref.section=k;render();});
      b.classList.toggle('is-active',k===(pref.section || ''));
    }
    const bodyCard=add(root,'section','','card-surface wb-card');
    const toolbar=add(bodyCard,'div','','wb-toolbar');
    const tools=add(toolbar,'div','','wb-filters');
    input(tools,'query','Поиск');
    select(tools,'category','Категория',records.map(r=>r.item.category));
    select(tools,'lesson','Урок',records.flatMap(r=>r.lessons));
    select(tools,'verb','Глаголы',['Без примеров','Неполная разметка','hebben','zijn']);
    select(tools,'flag','Флаг',['🚩 Только отмеченные']);
    if(active==='review'){
      if(tab==='catalog'){
        const state=select(tools,'state','Активные',['Архив']);
        state.onchange=()=>{pref.state=state.value;render();};
      } else select(tools,'initial','Все заявки',['Первичная проверка']);
      select(tools,'author','Автор',records.map(r=>r.cells.author));
      select(tools,'origin','Источник',['Редактор','Импорт JSON']);
      select(tools,'notes','Замечания',['С замечаниями','Без замечаний']);
      select(tools,'match','Совпадения',['Нет совпадений','Кандидаты','Полные дубли']);
      input(tools,'from','С','date');input(tools,'to','По','date');
    }
    select(tools,'sort','По порядку',['A → Z','Z → A','Сложные сверху','Слабые сверху']);
    button(tools,'Сбросить',()=>{preferences[tab]={};render();});
    const transfer=add(toolbar,'div','','wb-transfer');
    const language=add(transfer,'select');
    language.setAttribute('aria-label','Язык файла');
    for(const lang of CourseCatalog.languages)language.add(new Option(lang.toUpperCase(),lang));
    language.value=TAB_META[pref.section || state.activeTab]?.lang || 'nl';
    const picker=add(add(transfer,'label','Импортировать JSON','wb-file-btn'),'input');
    picker.type='file';picker.accept='.json,application/json';picker.hidden=true;
    picker.onchange=async()=>{
      const file=picker.files[0];
      if(!file)return;
      picker.disabled=true;
      try{
        const result=await ExchangeImport.run(await Exchange.read(file),language.value);
        await pullAllFromFirebase();
        Workbench.status('Обновлено: '+result.updated+' · Пропущено: '+result.skipped+' · Ошибок: '+result.errors.length+' '+result.errors.join('; '));
      }catch(e){Workbench.status(e.message);}
      finally{picker.disabled=false;picker.value='';}
    };
    if(active==='mine'){
      const list=add(add(transfer,'label','Сверить список','wb-file-btn'),'input');
      list.type='file';list.accept='.json,application/json';list.hidden=true;
      bodyCard.append(downloads);
      list.onchange=async()=>{
        if(!list.files[0])return;
        list.disabled=true;
        try{
          const {files,matches,errors}=await Exchange.compare(await Exchange.read(list.files[0]),language.value);
          resetDownloads();
          for(const file of files){
            const link=add(downloads,'a',file.filename);
            link.href=URL.createObjectURL(new Blob([file.json],{type:'application/json'}));
            link.download=file.filename;
          }
          Workbench.status([matches.length?'Есть личные версии: '+matches.join(', '):'Сверка завершена',...errors].join(' · '));
        }catch(e){Workbench.status(e.message);}
        finally{list.disabled=false;list.value='';}
      };
    }
    const metaRow=add(bodyCard,'div','','wb-meta');
    info=add(metaRow,'p');
    const setup=add(metaRow,'details','','wb-settings');
    add(setup,'summary','Столбцы и порядок');
    const choices=add(setup,'div','','wb-tools');
    function list(){
      choices.replaceChildren();
      columns.forEach((key,i)=>{
        const item=add(choices,'span','','wb-col-item');
        const label=add(item,'label');
        const check=add(label,'input');check.type='checkbox';check.checked=!hidden.has(key);
        check.disabled=key==='record';
        check.onchange=()=>{if(check.checked)hidden.delete(key);else hidden.add(key);draw();};
        label.append(' '+labels[key]);
        const move=button(item,'←',()=>{
          [columns[i-1],columns[i]]=[columns[i],columns[i-1]];list();draw();
        });
        move.title='Левее: '+labels[key];move.disabled=i===0;
      });
    }
    list();
    const legend=add(bodyCard,'div','','wb-tools wb-legend nl-grammar');legend.innerHTML=NlMarkup.legendHtml();
    legend.hidden=pref.section && TAB_META[pref.section]?.lang!=='nl';
    const wrap=add(bodyCard,'div','','wb-scroll');
    table=add(wrap,'table','','wb-table');
    table.id=active==='mine'?'my-items':'inbox-items';
    draw();wrap.scrollLeft=old;wrap.scrollTop=top;
    doc.defaultView.scrollTo(0,scroll);
  }
  function metrics(row){
    const r=Account.repo,local=r.queue.local[row.lang] || {},set=[];
    const item=row.item;
    for(const [kind,map] of [['sense',item.senses],['form',item.forms],['group',item.groups]])
      for(const id of Object.keys(map || {}))for(const skill of kind==='sense'?['recognition']:['recognition','spelling'])
        set.push(local[CourseCatalog.target(kind,id,skill)]);
    return {difficulty:Math.max(...set.map(v=>v?.difficulty ?? 5),0),stability:Math.min(...set.map(v=>v?.stability ?? 0),Infinity)};
  }
  let bulk,working=false;
  function selection(exporting){
    return rows.filter(r=>{
      const s=r.noteState;
      return s && !s.error && !s.dirty && !s.busy &&
        (exporting?!!s.saved.text.trim():!s.saved.text.trim() && r.eligible);
    }).map(row=>({row,version:row.noteState.saved.version}));
  }
  function sendable(){
    return rows.filter(r=>!r.entry.status && r.canSend);
  }
  function updateBulk(){
    if(!bulk)return;
    if(bulk.send){
      const n=sendable().length;
      const label=CourseEditor.moderator()?'Опубликовать':'Отправить на ревью';
      bulk.send.textContent=label+' ('+n+')';
      bulk.send.disabled=working || !n;
      bulk.send.classList.toggle('is-active',!bulk.send.disabled);
      return;
    }
    const locked=working || rows.some(r=>r.noteState?.busy || r.noteState?.dirty && !r.noteState.error);
    for(const exporting of [false,true]){
      const b=exporting?bulk.export:bulk.approve;
      const n=selection(exporting).length;
      b.textContent=(exporting?'Выгрузить на доработку':'Опубликовать без замечаний')+' ('+n+')';
      b.disabled=locked || !n;
    }
  }
  async function runBulkSend(){
    const snapshot=sendable();
    if(working || !snapshot.length)return;
    working=true;updateBulk();
    try{await CourseEditor.bulkSend(snapshot);}
    catch(e){Workbench.status(e.message);}
    finally{working=false;updateBulk();}
  }
  async function runBulk(exporting){
    const snapshot=selection(exporting);
    if(working || !snapshot.length)return;
    working=true;updateBulk();
    try{
      if(exporting)await Exchange.exportNotes(snapshot);
      else await CourseEditor.bulkPublish(snapshot);
    }catch(e){Workbench.status(e.message);}
    finally{working=false;updateBulk();}
  }
  function draw(){
    const p=preferences[tab], q=text(p.query);
    rows=source().filter(r=>{
      const {item,entry,cells}=r;
      if(p.section && p.section!==r.section || p.flag && !r.flagged || p.category && p.category!==item.category ||
        p.lesson && !r.lessons.includes(p.lesson) || q && !text(r.search+' '+(r.note?.text || '')).includes(q))return false;
      if(tab==='catalog' && p.match && !r.match)r.match=CourseCatalog.matches(Account.repo.catalog[r.lang],entry.kind,entry.entityId,r.item,entry.proposed);
      if(p.initial && !entry.initial)return false;
      if(p.author && p.author!==cells.author || p.from && cells.date<p.from || p.to && cells.date>p.to ||
        p.origin && (entry.origin?.startsWith('import')?'Импорт JSON':'Редактор')!==p.origin ||
        p.notes && !!r.note?.text?.trim()!==(p.notes==='С замечаниями') || p.match && p.match!==(r.match || 'Нет совпадений'))return false;
      if(p.verb){
        if(r.kind!=='verbs')return false;
        if(p.verb==='Без примеров')return !values(item.examples).length;
        if(p.verb==='Неполная разметка')return !values(item.examples).length || values(item.examples).some(ex=>{
          const s=entry.proposed.sentences?.[ex.sentenceId] || Account.repo.catalog[r.lang].sentences?.[ex.sentenceId];
          return !NlMarkup.read(s?.text)?.some(v=>v.type==='verb');
        });
        return item.grammar.auxiliary?.includes(p.verb);
      }
      return true;
    });
    if(p.sort)rows.sort((a,b)=>p.sort==='Сложные сверху'?metrics(b).difficulty-metrics(a).difficulty:
      p.sort==='Слабые сверху'?metrics(a).stability-metrics(b).stability:
      (p.sort==='Z → A'?-1:1)*a.cells.record.localeCompare(b.cells.record));
    if(tab==='review')for(const row of rows)row.eligible ??= CourseEditor.eligible(row);
    updateBulk();
    info.textContent='Показано: '+rows.length+' из '+source().length;
    table.replaceChildren();
    const head=add(add(table,'thead'),'tr');
    const visible=columns.filter(k=>!hidden.has(k));
    for(const key of visible)add(head,'th',labels[key]);
    const body=add(table,'tbody');
    if(!rows.length)add(add(body,'tr'),'td',tab==='review'?'Нет заявок на проверку.':'Нет записей.').colSpan=visible.length;
    for(const r of rows){
      const tr=add(body,'tr');
      for(const key of visible){
        const td=add(tr,'td');
        if(key==='record'){
          td.append(r.box);
          if(tab==='catalog' && p.match)r.match=CourseCatalog.matches(Account.repo.catalog[r.lang],r.entry.kind,r.entry.entityId,r.item,r.entry.proposed);
          if(r.match)add(td,'small',r.match);
          const speak=button(td,'🔊',()=>speakText(r.cells.record.split(' — ')[0],TAB_META[r.section].speechLang || 'nl-NL'));
          speak.title='Озвучить';
        } else if(key==='note' && r.noteField)td.append(r.noteField);
        else td.textContent=r.cells[key] || '—';
      }
    }
  }
  function show(mode){
    if(active!==mode)tab=mode==='review'?'review':'draft';
    active=mode;
    render();
  }
  function titleFor(mode){
    return mode==='review'?'Словарь · Ревью':'Словарь · Пополнить';
  }
  function closeWorkbench(){
    if(popup && !popup.closed)return popup.close();
    ReviewNotes.flush();
    root.hidden=true;
    active=null;
    if(pageMode()){
      if(location.protocol==='file:')return location.replace(location.href.split('?')[0]);
      history.replaceState(null,'',location.pathname);
      document.title=dictionaryTitle;
      byId('dictionary-main').style.display='';
    }
  }
  function connectToDictionary(){
    const mode=pageMode();
    if(!mode)return false;
    document.title=titleFor(mode);
    byId('dictionary-main').style.display='none';
    let owner;
    try {owner=g.opener?.Workbench;} catch {return false;} // Cross-origin opener or file://.
    return owner?.attach?.(g,mode) || false;
  }
  async function start(){
    const mode=pageMode();
    if(mode){
      root=byId('work-inline');
      document.body.append(root);
      if(mode==='review' && !CourseEditor.moderator()){
        closeWorkbench();
        await pullAllFromFirebase(true);
        setStatus('Ревью доступно только модераторам.',true);
        return;
      }
      root.hidden=false;
      show(mode);
    }
    await pullAllFromFirebase(true);
  }
  function attach(child,mode){
    if(child!==opened || !Account.repo || (mode==='review' && !CourseEditor.moderator()))return false;
    popup=child;
    const doc=child.document;
    if(pendingMode && pendingMode!==mode){
      mode=pendingMode;
      child.history.replaceState(null,'',routes[mode]);
      doc.title=titleFor(mode);
    }
    pendingMode=null;
    doc.body.replaceChildren();
    root=add(doc.body,'main','','workbench');
    child.addEventListener('pagehide',()=>{
      ReviewNotes.flush();
      returnModal();
      active=popup=root=null;
    },{once:true});
    show(mode);
    pullAllFromFirebase();
    return true;
  }
  function open(mode){
    if(mode==='review' && !CourseEditor.moderator())return;
    if(pendingMode && opened && !opened.closed){
      pendingMode=mode;
      opened.focus();
      return;
    }
    if(popup && !popup.closed){
      if(active!==mode){
        popup.history.replaceState(null,'',routes[mode]);
        popup.document.title=titleFor(mode);
        show(mode);
      }
      popup.focus();
      pullAllFromFirebase();
      return;
    }
    opened=g.open(routes[mode],'_blank');
    pendingMode=opened && location.protocol!=='file:'?mode:null;
    const link=byId('work-fallback');
    link.hidden=!!opened;
    if(!opened){
      link.href=routes[mode];
      link.onclick=e=>{
        e.preventDefault();
        root=byId('work-inline');root.hidden=false;
        show(mode);
        root.scrollIntoView();
        pullAllFromFirebase();
      };
    }
  }
  g.addEventListener('pagehide',()=>{resetDownloads();popup?.close();});
  g.Workbench={updateBulk,open,connectToDictionary,attach,start,model,refresh,edit,editorDoc,returnModal,
    status(message){const area=root?.querySelector('#work-status');if(area)area.textContent=message;},
    get doc(){return root?.ownerDocument || document;}};
})(window);
