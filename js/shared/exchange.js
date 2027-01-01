(function(g){
  'use strict';
  const C=CourseCatalog,{check}=C;
  const entries=obj=>Object.entries(obj || {});
  const values=obj=>Object.values(obj || {});
  const PORTION=50; // Acceptance case 12; keep connected groups intact.
  const size=obj=>new TextEncoder().encode(JSON.stringify(obj,null,2)).length;
  const pick=(obj,names)=>Object.fromEntries(names.split(' ').filter(k=>obj[k]!=null).map(k=>[k,obj[k]]));
  const canonical=obj=>JSON.stringify(obj,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  function prompt(mode,lang){
    const promptType=mode+'.'+lang+'.2',prompt=ExchangePrompts[promptType];
    check(typeof prompt==='string' && prompt.trim(),'Не найден шаблон '+promptType);
    return {promptType,prompt};
  }
  function limits(file){
    check(size(file)<=1048576 && (file.words || file.entries).length<=100,'Порция превышает 100 записей или 1 МиБ. Обработайте группу вручную.');
  }
  // Partition by shared sentence or explicit task edge, never by similar text.
  function components(catalog,selection){
    const roots=new Map(),edges=new Map();
    function node(kind,id){
      check(C.valid(id) && catalog[kind]?.[id] && catalog[kind][id].state!=='archived','Недоступная запись: '+id);
      roots.set(id,kind);
      if(!edges.has(id))edges.set(id,new Set());
    }
    function join(a,b){edges.get(a).add(b);edges.get(b).add(a);}
    for(const {kind,id} of selection)node(kind,id);
    for(const [id,kind] of roots)if(kind==='lexemes'){
      for(const ex of values(catalog.lexemes[id].examples)){
        node('sentences',ex.sentenceId);join(id,ex.sentenceId);
      }
    }
    // A task-only export must not expand through a common sentence to
    // other, filtered-out lessons. Attach only the selected lexemes' tasks.
    const lexicalScope=new Set([...roots].filter(([,kind])=>kind!=='tasks').map(([id])=>id));
    for(const [id,t] of entries(catalog.tasks)){
      if(t.state==='archived')continue;
      const stages=values(t.stages);
      const refs=stages.flatMap(s=>[s.sentenceId,...values(s.links).map(l=>l.lexemeId)]).filter(Boolean);
      if(!roots.has(id) && !refs.some(ref=>lexicalScope.has(ref)))continue;
      node('tasks',id);
      for(const stage of stages)if(stage.sentenceId)node('sentences',stage.sentenceId);
      for(const ref of refs)if(roots.has(ref))join(id,ref);
    }
    const seen=new Set(),groups=[];
    for(const id of roots.keys()){
      if(seen.has(id))continue;
      const group=[],queue=[id];
      for(const key of queue){
        if(seen.has(key))continue;
        seen.add(key);group.push({id:key,kind:roots.get(key)});
        queue.push(...edges.get(key));
      }
      groups.push(group);
    }
    return groups;
  }
  function encode(catalog,lang,mode,objects,batch=C.id('B')){
    const file={lang,batch,...prompt(mode,lang),entries:[],sentences:[]};
    const items={},refs=new Map(),counts={},diagnostics=[];
    function tag(prefix,id,attrs={}){
      check(C.valid(id),'Некорректная ссылка');
      if(!refs.has(id)){
        const ref=prefix+(counts[prefix]=(counts[prefix] || 0)+1);
        refs.set(id,ref);items[ref]={id,...attrs};
      }
      return refs.get(id);
    }
    const ref=id=>{check(refs.has(id),'Связанная запись не входит в опись: '+id);return refs.get(id);};
    const lesson=id=>id==='basic'?LessonCatalog.basic:catalog.lessons?.[id]?.label ?? null;
    const inspect=(ref,field,source,rolesOnly=false)=>{
      if(lang!=='nl')return;
      try{NlMarkup.parse(source,{rolesOnly});}
      catch(e){diagnostics.push({ref,field,position:e.position || 1,reason:e.message});}
    };
    for(const {id,kind,review} of objects){
      const item=catalog[kind][id];
      tag({lexemes:'R',tasks:'T',sentences:'N'}[kind],id,{kind,revision:item.version || 1,...review});
      for(const sid of Object.keys(item.senses || {}))tag('S',sid,{kind:'sense',owner:id});
      for(const eid of Object.keys(item.examples || {}))tag('X',eid,{kind:'example',owner:id});
    }
    // Links may point outside a filtered tab. Issue opaque labels, never
    // export the hidden record or accept it as an editable response row.
    const links=l=>{
      const lex=catalog.lexemes?.[l.lexemeId];
      check(lex && lex.state!=='archived' && (!l.senseId || Object.hasOwn(lex.senses,l.senseId)),'Чужая ссылка на значение');
      const entryRef=tag('R',l.lexemeId,{kind:'dependency',revision:lex.version});
      return {entryRef,...l.senseId && {senseRef:tag('S',l.senseId,{kind:'sense',owner:l.lexemeId})}};
    };
    const taskRefs=new Map(),owners=new Map();
    for(const {id,kind} of objects)if(kind==='lexemes'){
      for(const ex of values(catalog.lexemes[id].examples)){
        if(!owners.has(ex.sentenceId))owners.set(ex.sentenceId,new Set());
        owners.get(ex.sentenceId).add(id);
      }
    }
    for(const {id,kind} of objects)if(kind==='tasks'){
      for(const stage of values(catalog.tasks[id].stages)){
        const linked=new Set(owners.get(stage.sentenceId));
        for(const link of values(stage.links))linked.add(link.lexemeId);
        for(const lexemeId of linked){
          if(!taskRefs.has(lexemeId))taskRefs.set(lexemeId,new Set());
          taskRefs.get(lexemeId).add(ref(id));
        }
      }
    }
    for(const {id,kind,comment} of objects){
      const obj=catalog[kind][id],key=ref(id);
      const common={ref:key,revision:items[key].revision,...obj.markup && {markup:obj.markup},...comment && {comment}};
      if(kind==='sentences'){
        const s={...common,text:obj.text?.trim()?obj.text:obj.nl || '',...pick(obj,'ru')};
        if(obj.form)s.form=pick(obj.form,'base text slot number');
        if(obj.targets)s.targets=entries(obj.targets).filter(([,v])=>v).map(([number,t])=>({group:Number(number),...links(t),...t.form && {form:pick(t.form,'base text slot number')}}));
        inspect(key,'text',s.text);
        if(!s.text.trim() || !s.ru?.trim())diagnostics.push({ref:key,field:!s.text.trim()?'text':'ru',position:1,reason:'Не заполнено обязательное поле примера'});
        file.sentences.push(s);
      }else if(kind==='tasks'){
        const task={kind:'task',...common,lesson:lesson(obj.lessonId),...pick(obj,'order topic')};
        for(const [name,stage] of entries(obj.stages)){
          const part=task[name]=pick(stage,'prompt instruction answers hint explanation grammar');
          if(stage.sentenceId)part.sentenceRef=ref(stage.sentenceId);
          if(stage.links)part.links=values(stage.links).map(links);
          if(name==='build'){
            inspect(key,'build.prompt',getSentencePromptParts(stage)[0],true);
            if(!stage.sentenceId)inspect(key,'build.answers[0]',stage.answers?.[0],true);
          }
        }
        file.entries.push(task);
      }else{
        const verb=!!obj.grammar.irregular,word=verb?'lemma':'word';
        const row={kind:verb?'verbs':'vocab',...common,[word]:obj.forms[obj.lemmaFormId].text,
          senses:entries(obj.senses).map(([sid,v])=>({senseRef:ref(sid),...pick(v,'ru cue'),lesson:lesson(v.lessonId)})),
          examples:entries(obj.examples).sort(([,a],[,b])=>a.order-b.order).map(([eid,ex])=>({
            exampleRef:ref(eid),senseRef:ref(ex.senseId),sentenceRef:ref(ex.sentenceId),
            ...pick(ex,'order tense slot person pronoun auxiliary'),...ex.lessonId && {lesson:lesson(ex.lessonId)}
          })),...pick(obj,'category'),...pick(obj.display || {},'emoji'),
          ...pick(obj.grammar,'pos auxiliary hasPerfectum separablePrefix conjugation distractors')};
        const forms={};
        for(const [slot,ids] of entries(obj.grammar.slots)){
          const texts=ids.map(fid=>obj.forms[fid].text);
          forms[slot]=texts.length===1?texts[0]:texts;
        }
        if(entries(forms).length)row.forms=forms;
        if(taskRefs.has(id))row.taskRefs=[...taskRefs.get(id)];
        inspect(key,word,row[word],true);
        file.entries.push(row);
      }
    }
    if(diagnostics.length)file.diagnostics=diagnostics;
    const selected=objects.filter(o=>o.kind!=='sentences');
    for(const group of components(catalog,selected)){
      const owner=group.find(o=>items[ref(o.id)].noteVersion) || group[0];
      for(const o of group)items[ref(o.id)].unit=ref(owner.id);
    }
    for(const row of [...file.entries,...file.sentences])items[row.ref].wire=canonical(row);
    return {file,items};
  }
  async function issue({file,items},mode,filename){
    limits(file);
    const r=Account.repo;
    const header=prompt(mode,file.lang);
    check(header.prompt===file.prompt && header.promptType===file.promptType,'Шаблон изменён');
    const manifest={lang:file.lang,mode,promptType:file.promptType,createdAt:Date.now(),items};
    if(!entries(items).length)manifest.items={empty:{kind:'empty'}};
    await r.request(r.user+'/exports/'+file.batch,{method:'PUT',body:manifest});
    const json=JSON.stringify(file,null,2);
    downloadFile(filename,json,'application/json;charset=utf-8');
    return {filename,json};
  }
  function split(catalog,lang,mode,groups,errors=[]){
    const result=[];
    let part=[];
    function finish(){
      const packet=encode(catalog,lang,mode,part);
      limits(packet.file);result.push(packet);part=[];
    }
    for(const group of groups){
      const single=encode(catalog,lang,mode,group);
      try{limits(single.file);}catch(e){errors.push(group[0].id+': '+e.message);continue;}
      const next=encode(catalog,lang,mode,[...part,...group]);
      if(part.length && (next.file.entries.length>PORTION || size(next.file)>65536))finish();
      part.push(...group);
    }
    if(part.length || !groups.length)finish();
    return result;
  }
  async function exportNotes(selection){
    const r=Account.repo;
    check(CourseEditor.moderator(),'Только для модератора');
    const packets=[];
    for(const lang of C.languages){
      const chosen=selection.filter(s=>s.row.lang===lang);
      if(!chosen.length)continue;
      const source=await r.readCatalog(lang);
      for(const {row,version} of chosen){
        const {entry}=row;
        const note=await r.request(row.noteState.key);
        check(note?.version===version && note.text.trim(),'Заметка изменилась');
        const submission=entry.submissionId;
        if(submission)check((await r.request(r.lang(lang)+'/submissions/'+entry.authorUid+'/'+submission+'/status'))==='pending','Решение уже принято');
        const catalog=submission?C.overlay(source,{entry},{}):source;
        const selection=['lexemes','tasks'].flatMap(kind=>Object.keys(entry.proposed[kind] || {}).map(id=>({id,kind})));
        const objects=components(catalog,selection).flat();
        const main=objects.find(o=>o.id===entry.entityId);
        main.comment=note.text;
        main.review={noteVersion:version,...submission && {submissionId:submission,authorUid:entry.authorUid}};
        const packet=encode(catalog,lang,'review',objects);
        // All members of one proposal share its single decision and note.
        const unit=Object.keys(packet.items).find(k=>packet.items[k].id===entry.entityId);
        for(const item of values(packet.items))if(item.wire)item.unit=unit;
        packets.push(packet);
      }
    }
    for(const p of packets)await issue(p,'review','review-'+p.file.batch+'.json');
    Workbench.status('Выгружено на доработку: '+packets.length);
  }
  async function read(file){
    check(file.size<=1048576,'Файл превышает 1 МиБ');
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));
    check(data && typeof data==='object' && !Array.isArray(data) && C.languages.includes(data.lang),'Нужен JSON нового формата');
    return data;
  }
  async function verify(file,lang){
    check(file.lang===lang && C.valid(file.batch) && Array.isArray(file.entries) && file.entries.length<=100 &&
      (!file.issues || Array.isArray(file.issues)),'Нужен JSON нового формата для выбранного языка');
    check(Object.keys(file).every(k=>['lang','batch','entries','sentences','issues','prompt','promptType','diagnostics'].includes(k)),'Неизвестное поле файла');
    const r=Account.repo;
    const manifest=await r.request(r.user+'/exports/'+file.batch);
    check(manifest?.lang===lang && manifest.promptType===prompt(manifest.mode,lang).promptType,'Неизвестная или чужая выгрузка');
    check(manifest.mode!=='review' || CourseEditor.moderator(),'Нет прав на исправление заявок');
    const results=await r.request(r.user+'/importResults/'+file.batch) || {};
    return {manifest,results};
  }
  function keys(value,lang){
    const base=C.normalize(value);
    const variants=new Set([base]);
    if(/^de\s*\/\s*het\s+/.test(base)){
      const noun=base.replace(/^de\s*\/\s*het\s+/,'');
      for(const article of ['de','het'])variants.add(article+' '+noun);
    }else if(!/:\/\/|\d\s*\/\s*\d/.test(base)){
      for(const part of base.split(/\s*\/\s*/))if(part)variants.add(part);
    }
    if(lang==='en')for(const v of variants)if(/^to [a-z]+$/i.test(v))variants.add(v.slice(3));
    return [...variants];
  }
  async function compare(input,lang){
    check(input.lang===lang && Object.keys(input).every(k=>['lang','words'].includes(k)) &&
      Array.isArray(input.words) && input.words.every(v=>typeof v==='string' && v.trim()),'Нужен список words выбранного языка');
    const r=Account.repo,c=await r.readCatalog(lang);
    const index=new Map(),seen=new Set(),words=[],personal=new Set();
    function add(word,id){
      for(const key of keys(word,lang)){
        if(!index.has(key))index.set(key,new Set());
        index.get(key).add(id);
      }
    }
    for(const [id,v] of entries(c.lexemes)){
      let main=id;
      const visited=new Set();
      while(c.aliases?.lexemes?.[main]){
        check(!visited.has(main),'Цикл перенаправлений');
        visited.add(main);main=c.aliases.lexemes[main].toId;
      }
      if(c.lexemes[main]?.state==='active')add(v.forms[v.lemmaFormId].text,main);
    }
    for(const d of [...values(r.drafts[lang]),...values(r.mine[lang])]){
      if(d.status && !['pending','changes'].includes(d.status))continue;
      for(const lex of values(d.proposed.lexemes))for(const k of keys(lex.forms[lex.lemmaFormId].text,lang))personal.add(k);
    }
    for(const word of input.words){
      const k=keys(word,lang).at(-1);
      const norm=lang==='en' && /^to [a-z]+$/i.test(word.trim())?k:C.normalize(word);
      if(!seen.has(norm)){seen.add(norm);words.push(word.trim());}
    }
    const files=[],matches=[],errors=[],missing=[],selection=new Map();
    for(const word of words){
      const variants=keys(word,lang);
      const ids=index.get(variants[0]) || new Set(variants.flatMap(k=>[...index.get(k) || []]));
      if(variants.some(k=>personal.has(k)))matches.push(word);
      if(!ids.size)missing.push(word);
      for(const id of ids)selection.set(id,{id,kind:'lexemes'});
    }
    const packets=split(c,lang,'complete',components(c,[...selection.values()]),errors);
    const pairs=[];
    let cursor=0;
    while(packets.length || cursor<missing.length){
      const found=packets.shift() || encode(c,lang,'complete',[]);
      const packet={file:{lang,batch:C.id('B'),...prompt('generate',lang),words:[]},items:{}};
      while(cursor<missing.length && packet.file.words.length+found.file.entries.length<PORTION){
        const word=missing[cursor];
        packet.file.words.push(word);
        if(packet.file.words.length>1 && size(packet.file)>65536){packet.file.words.pop();break;}
        packet.items['W'+packet.file.words.length]={kind:'word',word};
        cursor++;
      }
      limits(packet.file);
      pairs.push({packet,found});
    }
    for(const [i,{packet,found}] of pairs.entries()){
      const suffix=pairs.length>1?'-'+(i+1):'';
      files.push(await issue(packet,'generate','missing'+suffix+'.json'),await issue(found,'complete','found'+suffix+'.json'));
    }
    return {files,matches,errors};
  }
  g.Exchange={compare,keys,canonical,prompt,components,encode,split,issue,exportNotes,read,verify};
})(window);
