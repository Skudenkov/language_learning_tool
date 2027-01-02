// A tab opened by the dictionary uses its authenticated handlers. A bookmark
// without an opener goes through the normal account gate in its own document.
(function(g){
  'use strict';
  const {add,fields,title}=DictionaryReview;
  const byId=id=>document.getElementById(id);
  const tabs={draft:'Черновики',pending:'Отправленные',history:'История',review:'Заявки',catalog:'Каталог',decisions:'Решения'};
  const SECTION_TABS=[
    ['','Все'],
    ['en-ru','🇬🇧 EN'],
    ['nl-ru','🇳🇱 NL'],
    ['fr-ru','🇫🇷 FR'],
    ['irr-en','🇬🇧 Глаголы EN'],
    ['irr-nl','🇳🇱 Глаголы NL'],
    ['irr-fr','🇫🇷 Глаголы FR'],
    ['sentences-nl','Фразы NL']
  ];
  const SORT_OPTIONS=[
    ['A → Z','По алфавиту (A → Z)'],
    ['Z → A','По алфавиту (Z → A)'],
    ['Сложные сверху','Сложные сверху (D)'],
    ['Слабые сверху','Слабые сверху (S)']
  ];
  const BTN_CLASS='tab-btn rounded-2xl px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer';
  const ACTION_BTN_CLASS='tab-btn rounded-2xl px-3.5 py-2 text-xs font-semibold cursor-pointer';
  const RESET_BTN_CLASS='tab-btn rounded-2xl px-3 py-1 text-xs font-semibold cursor-pointer';
  const SELECT_CLASS='input-field rounded-2xl px-3 py-2 text-xs sm:text-sm';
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
  let head,root,active,tab,rows=[],columns=Object.keys(labels),hidden=new Set(),controls={},table,info;
  const routes={mine:'?mode=contribute',review:'?mode=review'};
  const dictionaryTitle=document.title;
  function pageMode(){
    const mode=new URLSearchParams(location.search).get('mode');
    return mode==='contribute'?'mine':mode==='review'?'review':null;
  }
  const editorDoc=()=>document;
  function returnModal(){}
  function edit(run){run();}
  function button(parent,label,fn,cls=BTN_CLASS){
    const b=add(parent,'button',label,cls);
    b.type='button';b.onclick=fn;return b;
  }
  function fileLang(payload,pref){
    return pref.section ? (TAB_META[pref.section]?.lang || payload.lang) : payload.lang;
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
    if(active && head?.isConnected && root?.isConnected)render();
  }
  function source(){
    if(tab==='decisions')return data.decisions;
    if(tab==='catalog')return data.catalog.filter(r=>r.archived===(preferences.catalog?.state==='Архив'));
    if(tab==='review')return data.review;
    return data.mine.filter(r=>tab==='history'?r.entry.status && r.entry.status!=='pending':
      tab==='pending'?r.entry.status==='pending':!r.entry.status);
  }
  function select(parent,key,name,items,defaultLabel=name){
    const field=add(parent,'select','',SELECT_CLASS);
    field.setAttribute('aria-label',name);
    field.add(new Option(defaultLabel,''));
    const seen=new Set();
    for(const entry of items){
      const [value,label]=Array.isArray(entry)?entry:[entry,entry];
      if(!value || seen.has(value))continue;
      seen.add(value);
      field.add(new Option(label,value));
    }
    field.value=preferences[tab][key] || '';
    field.onchange=()=>{preferences[tab][key]=field.value;draw();};
    controls[key]=field;
    return field;
  }
  function input(parent,key,name,type='search'){
    const label=add(parent,'label',name,'wb-date-field');
    const field=add(label,'input','',SELECT_CLASS);
    field.type=type;field.placeholder=name;field.setAttribute('aria-label',name);
    field.value=preferences[tab][key] || '';
    field.oninput=()=>{preferences[tab][key]=field.value;draw();};
    controls[key]=field;
    return field;
  }
  function syncSwitcher(){
    const tableVisible=!active;
    byId('btn-work-published')?.classList.toggle('is-active',tableVisible && !state.showDrafts);
    byId('btn-work-drafts')?.classList.toggle('is-active',tableVisible && state.showDrafts);
    byId('btn-work-mine')?.classList.toggle('is-active',active==='mine');
    byId('inbox')?.classList.toggle('is-active',active==='review');
    for(const id of ['tabs-bar','published-controls','published-panel']){
      const node=byId(id);
      if(node)node.hidden=!tableVisible;
    }
    if(head)head.hidden=tableVisible;
    if(root)root.hidden=tableVisible;
  }
  function render(){
    const scroll=window.scrollY;
    const old=root.querySelector('.wb-scroll')?.scrollLeft || 0;
    const top=root.querySelector('.wb-scroll')?.scrollTop || 0;
    head.replaceChildren();root.replaceChildren();controls={};
    const pref=preferences[tab] ||= {};
    pref.section ??= 'nl-ru';
    const records=source();

    // Вкладки разделов БД (на том же месте, что и в «Опубликованные»).
    const sections=add(head,'div','','wb-sections wb-sections-top flex flex-wrap gap-2 -mt-2');
    sections.setAttribute('role','tablist');
    for(const [k,name] of SECTION_TABS){
      const count=records.filter(r=>!k || r.section===k).length;
      const b=add(sections,'button','',BTN_CLASS);
      b.type='button';
      b.append(name+' ');
      add(b,'span','('+count+')','opacity-75 text-xs');
      b.onclick=()=>{pref.section=k;render();};
      b.classList.toggle('is-active',k===pref.section);
    }

    // Блок «Фильтры».
    const filterBlock=add(head,'div','','wb-block flex flex-col gap-2');
    const filterHead=add(filterBlock,'div','','wb-filter-head flex items-center gap-2');
    const filterLabel=add(filterHead,'div','Фильтры','wb-label text-xs font-semibold uppercase tracking-wider');
    filterLabel.style.color='var(--text-muted)';
    button(filterHead,'Сбросить',()=>{preferences[tab]={section:pref.section};render();},RESET_BTN_CLASS);
    const tools=add(filterBlock,'div','','wb-filters flex flex-wrap items-center gap-2');
    const search=add(tools,'input','','input-field wb-search rounded-2xl px-3.5 py-2 text-xs sm:text-sm flex-1 min-w-[200px]');
    search.type='search';
    search.placeholder='Поиск по слову, переводу, формам или примеру...';
    search.setAttribute('aria-label','Поиск');
    search.value=pref.query || '';
    search.oninput=()=>{pref.query=search.value;draw();};
    controls.query=search;

    const flagBtn=add(tools,'button','','tab-btn flag-btn rounded-2xl px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer');
    flagBtn.type='button';
    flagBtn.setAttribute('aria-label','Только отмеченные записи');
    flagBtn.title='Только отмеченные записи';
    flagBtn.setAttribute('aria-pressed',String(Boolean(pref.flag)));
    const flagIcon=add(flagBtn,'span','🚩');
    flagIcon.setAttribute('aria-hidden','true');
    flagBtn.onclick=()=>{
      pref.flag=pref.flag?'':'1';
      flagBtn.setAttribute('aria-pressed',String(Boolean(pref.flag)));
      draw();
    };
    controls.flag=flagBtn;

    select(tools,'category','Категория',records.map(r=>r.item.category),'Все категории');
    select(tools,'lesson','Урок',records.flatMap(r=>r.lessons),'Все уроки');
    select(tools,'sort','Сортировка',SORT_OPTIONS,'Сортировка: по порядку');

    if(active==='review'){
      const extraTools=add(filterBlock,'div','','wb-filters flex flex-wrap items-center gap-2');
      if(tab==='catalog'){
        const state=select(extraTools,'state','Активные',['Архив']);
        state.onchange=()=>{pref.state=state.value;render();};
      } else select(extraTools,'initial','Все заявки',['Первичная проверка']);
      select(extraTools,'author','Автор',records.map(r=>r.cells.author));
      select(extraTools,'origin','Источник',['Редактор','Импорт JSON']);
      select(extraTools,'notes','Замечания',['С замечаниями','Без замечаний']);
      select(extraTools,'match','Совпадения',['Нет совпадений','Кандидаты','Полные дубли']);
      input(extraTools,'from','С','date');input(extraTools,'to','По','date');
    }

    // Блок «Действия».
    const actionBlock=add(head,'div','','wb-block flex flex-col gap-2');
    const actionLabel=add(actionBlock,'div','Действия','wb-label text-xs font-semibold uppercase tracking-wider');
    actionLabel.style.color='var(--text-muted)';
    const actions=add(actionBlock,'div','','wb-actions flex flex-wrap items-center gap-2');
    bulk=null;
    if(active==='review' && tab!=='decisions'){
      bulk={approve:button(actions,'',()=>runBulk(false),ACTION_BTN_CLASS),export:button(actions,'',()=>runBulk(true),ACTION_BTN_CLASS)};
      bulk.approve.hidden=tab==='catalog';
    } else if(active==='mine' && tab==='draft'){
      bulk={send:button(actions,'',runBulkSend,ACTION_BTN_CLASS)};
    }
    const picker=add(add(actions,'label','Импортировать JSON','wb-file-btn '+ACTION_BTN_CLASS),'input');
    picker.type='file';picker.accept='.json,application/json';picker.hidden=true;
    picker.onchange=async()=>{
      const file=picker.files[0];
      if(!file)return;
      picker.disabled=true;
      try{
        const payload=await Exchange.read(file);
        const result=await ExchangeImport.run(payload,fileLang(payload,pref));
        await pullAllFromFirebase();
        Workbench.status('Обновлено: '+result.updated+' · Пропущено: '+result.skipped+' · Ошибок: '+result.errors.length+' '+result.errors.join('; '));
      }catch(e){Workbench.status(e.message);}
      finally{picker.disabled=false;picker.value='';}
    };
    if(active==='mine'){
      const list=add(add(actions,'label','Сверить список','wb-file-btn '+ACTION_BTN_CLASS),'input');
      list.type='file';list.accept='.json,application/json';list.hidden=true;
      list.onchange=async()=>{
        if(!list.files[0])return;
        list.disabled=true;
        try{
          const payload=await Exchange.read(list.files[0]);
          const {files,matches,errors}=await Exchange.compare(payload,fileLang(payload,pref));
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

    // Блок «Статус» в самом низу шапки.
    const statusBlock=add(head,'div','','wb-block flex flex-col gap-2');
    const statusLabel=add(statusBlock,'div','Статус','wb-label text-xs font-semibold uppercase tracking-wider');
    statusLabel.style.color='var(--text-muted)';
    const modeRow=add(statusBlock,'div','','wb-inline-group flex flex-wrap items-center gap-2');
    for(const key of active==='mine'?['draft','pending','history']:['review','catalog','decisions']){
      const b=button(modeRow,tabs[key],()=>{tab=key;render();});
      b.classList.toggle('is-active',tab===key);
    }

    // Нижняя карточка: сводка, настройка столбцов, ссылки и таблица.
    const metaRow=add(root,'div','','wb-meta');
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
    const message=add(root,'p','','wb-status');message.id='work-status';message.setAttribute('role','status');
    if(active==='mine')root.append(downloads);
    const wrap=add(root,'div','','wb-scroll');
    table=add(wrap,'table','','wb-table');
    table.id=active==='mine'?'my-items':'inbox-items';
    draw();wrap.scrollLeft=old;wrap.scrollTop=top;
    window.scrollTo(0,scroll);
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
    syncSwitcher();
    render();
    document.title=titleFor(mode);
    if(location.protocol!=='file:')history.replaceState(null,'',routes[mode]);
  }
  function titleFor(mode){
    return mode==='review'?'Словарь · Ревью':'Словарь · Пополнить';
  }
  function closeWorkbench(showDrafts=false){
    ReviewNotes.flush();
    active=null;
    state.showDrafts=showDrafts;
    syncSwitcher();
    renderAll();
    document.title=dictionaryTitle;
    if(location.protocol!=='file:')history.replaceState(null,'',location.pathname);
  }
  function connectToDictionary(){
    return false;
  }
  async function start(){
    head=byId('work-head');
    root=byId('work-inline');
    const mode=pageMode();
    if(mode==='review' && !CourseEditor.moderator()){
      closeWorkbench();
      await pullAllFromFirebase(true);
      setStatus('Ревью доступно только модераторам.',true);
      return;
    }
    if(mode)show(mode);
    else syncSwitcher();
    await pullAllFromFirebase(true);
  }
  function attach(){return false;}
  function open(mode){
    if(mode==='review' && !CourseEditor.moderator())return;
    head ||= byId('work-head');
    root ||= byId('work-inline');
    if(active==='review' && mode!=='review')ReviewNotes.flush();
    show(mode);
    pullAllFromFirebase();
  }
  g.addEventListener('pagehide',resetDownloads);
  g.Workbench={updateBulk,open,close:closeWorkbench,connectToDictionary,attach,start,model,refresh,edit,editorDoc,returnModal,
    status(message){const area=root?.querySelector('#work-status');if(area)area.textContent=message;},
    get doc(){return document;}};
})(window);
