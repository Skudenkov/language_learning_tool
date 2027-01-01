// Bind controls to the IDs in the source graph. The compact table is not a
// round-trippable representation of senses, sentence links or form variants.
(function (g) {
  'use strict';
  const C = CourseCatalog;
  const byId = id => Workbench.editorDoc().getElementById(id);
  const lines = value => value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  function node(parent, tag, label, cls='') {
    const el = document.createElement(tag);
    el.className = cls;
    if (label) el.textContent = label;
    parent.append(el);
    return el;
  }
  function section(parent, label) {
    const box = node(parent,'details','','record-section');
    node(box,'summary',label);
    return node(box,'div','','record-fields');
  }
  function field(parent,label,value,multi=false) {
    const wrapper = node(parent,'label',label);
    const input = node(wrapper,multi?'textarea':'input','','input-field rounded-xl p-2');
    input.value = value ?? '';
    input.setAttribute('aria-label',label);
    return input;
  }
  function bind(parent,label,obj,key,multi=false) {
    const input = field(parent,label,Array.isArray(obj[key])?obj[key].join('\n'):obj[key],multi);
    input.oninput = () => {
      obj[key] = Array.isArray(obj[key]) ? lines(input.value) : input.value;
    };
    return input;
  }
  function cleanRecord(source) {
    const {version,state,updatedAt,...record} = C.content(source);
    return record;
  }
  function mount(root, meta, existing, catalog) {
    if (!existing) return;
    const key=existing.entityId;
    const nl=meta.lang==='nl';
    const extra={sentences:{},tasks:{}};
    const phraseControls=new Set();
    function phrase(id) {
      return extra.sentences[id] ||= cleanRecord(catalog.sentences[id]);
    }
    function editPhrase(parent,id) {
      if(phraseControls.has(id))return;
      phraseControls.add(id);
      const data=phrase(id);
      const input=bind(parent,'Фраза',data,'text',true);
      if(nl)input.dataset.preview='true';
      bind(parent,'Перевод фразы',data,'ru',true);
    }
    function lesson(parent, record, inherit=false, basic=false) {
      if (!nl) return;
      const label=node(parent,'label','Урок');
      const select=node(label,'select','','input-field rounded-xl p-2');
      select.add(new Option(basic?'Базовые конструкции':inherit?'Как у значения':'Вне курса',basic?'basic':''));
      for(const [id,value] of Object.entries(catalog.lessons || {}))select.add(new Option(value.label,id));
      select.value=record.lessonId || (basic?'basic':'');
      select.onchange=()=>{
        record.lessonId=select.value || undefined;
        if(!inherit && !basic) {
          record.outsideCourse=!select.value || undefined;
          delete record.lessonPending;
        }
      };
    }
    function taskFields(parent,task) {
      lesson(parent,task,false,true);
      bind(parent,'Тема',task,'topic');
      const order=field(parent,'Порядок задания',task.order);
      order.type='number'; order.min='0';
      order.oninput=()=>task.order=Number(order.value);
      for(const [name,title] of Object.entries({build:'Сборка',write:'Письмо',rule:'Правило'})) {
        const part=task.stages[name];
        if(!part)continue;
        const box=section(parent,title);
        const prompt=bind(box,'Задание',part,'prompt',true);
        if(name==='build')prompt.dataset.preview='true';
        bind(box,'Инструкция',part,'instruction',true);
        if(part.sentenceId)editPhrase(box,part.sentenceId);
        const answers=field(box,'Ответы · по одному на строку',part.answers?.join('\n'),true);
        answers.oninput=()=>part.answers=answers.value.split(/\r?\n/).filter(v=>v.trim());
        bind(box,'Подсказка',part,'hint',true);
        bind(box,'Объяснение',part,'explanation',true);
        for(const [i,label] of ['Время','Формы · по одной на строку','Порядок слов'].entries()) {
          const value=part.grammar?.[i];
          const input=field(box,label,i===1?value?.join('\n'):value,i===1);
          input.oninput=()=>{ (part.grammar ||= ['',[],''])[i]=i===1?lines(input.value):input.value; };
        }
      }
    }
    if(meta.kind==='sentences') {
      const current=catalog.tasks[key];
      const order=field(root,'Порядок задания',current.order);
      order.type='number';order.min='0';
      return proposed=>{
        const task=proposed.tasks[key];
        task.order=Number(order.value);
        for(const [name,part] of Object.entries(task.stages)) {
          if(!part.sentenceId)continue;
          const linked=phrase(part.sentenceId);
          linked.text=part.answers.shift();
        }
        mergeChanges(proposed);
      };
    }
    const source=catalog.lexemes[key], lex=cleanRecord(source);
    const primary=existing.senseId;
    const translation=byId('f-ru');
    const ru=document.createElement('textarea');
    ru.className=translation.className;
    ru.id=translation.id;ru.required=true;ru.rows=2;
    ru.value=lex.senses[primary].ru.join('\n');
    ru.setAttribute('aria-label','Переводы · по одному на строку');
    translation.replaceWith(ru);
    ru.after(document.createTextNode('По одному переводу на строку'));
    const formBox=section(root,'Формы и варианты');
    bind(formBox,'Часть речи',lex.grammar,'pos');
    if(meta.kind==='verbs') {
      bind(formBox,'Отделяемая приставка',lex.grammar,'separablePrefix');
      const distractors=field(formBox,'Неверные варианты · по одному на строку',lex.grammar.distractors?.join('\n'),true);
      distractors.oninput=()=>lex.grammar.distractors=lines(distractors.value);
    }
    const shown=meta.kind!=='verbs'?{}:nl?{presIk:'pres-ik',presJij:'pres-jij',presWij:'pres-wij',
      pastSg:'past-sg',pastPl:'past-pl',participle:'participle'}:{v1:'v1',v2:'v2',v3:'v3'};
    for(const [fid,form] of Object.entries(lex.forms)) {
      if(fid===lex.lemmaFormId)continue;
      const slots=Object.entries(lex.grammar.slots || {}).filter(([,ids])=>ids.includes(fid));
      const main=slots.find(([slot,ids])=>shown[slot] && ids[0]===fid && byId('f-'+shown[slot]));
      if(!main)bind(formBox,slots.map(([slot,ids])=>slot+' · '+(ids.indexOf(fid)+1)).join(', ') || 'Словоформа',form,'text');
      if(nl)lesson(formBox,form,true);
    }
    const examples=Object.entries(lex.examples || {}).sort(([,a],[,b])=>a.order-b.order);
    const mainExample=examples.find(([,ex])=>ex.senseId===primary)?.[0];
    const slots=meta.kind==='verbs' && nl ? mapNlExamplesToSlots(existing) : [];
    const primaryInputs=new Map();
    for(const [sid,sense] of Object.entries(lex.senses)) {
      const box=section(root,(sid===primary?'Примеры и условия':'Значение')+' · '+sense.ru.join(' / '));
      if(sid!==primary) {
        bind(box,'Переводы · по одному на строку',sense,'ru',true);
        lesson(box,sense);
      }
      if(sid!==primary || meta.kind!=='vocab')bind(box,'Уточнение значения',sense,'cue');
      for(const [i,[eid,ex]] of examples.entries()) {
        if(ex.senseId!==sid)continue;
        const detail=section(box,'Пример '+(ex.order+1)+' · '+NlMarkup.clean(catalog.sentences[ex.sentenceId].text).slice(0,55));
        const slot=slots.find(v=>v.index===i);
        if(slot || (meta.kind==='vocab' && mainExample===eid)) {
          const text=slot?root.querySelector('[data-slot-nl="'+slot.key+'"]'):byId('f-example');
          const trans=slot?root.querySelector('[data-slot-ru="'+slot.key+'"]'):byId('f-example-ru');
          primaryInputs.set(eid,{text,trans});
          phraseControls.add(ex.sentenceId);
          node(detail,'small','Текст и перевод редактируются в основной форме.');
        } else if(meta.kind!=='verbs' || nl)editPhrase(detail,ex.sentenceId);
        if(meta.kind==='verbs') {
          bind(detail,'Время',ex,'tense');
          bind(detail,'Лицо',ex,'person');
          bind(detail,'Позиция',ex,'slot');
          bind(detail,'Местоимение',ex,'pronoun');
        }
        lesson(detail,ex,true);
      }
      const add=node(box,'button','Добавить пример','tab-btn');
      add.type='button';
      add.onclick=()=>{
        const id=C.id('N'), eid=C.id('X');
        const ex={sentenceId:id,senseId:sid,order:1+Math.max(-1,...Object.values(lex.examples || {}).filter(v=>v.senseId===sid).map(v=>v.order))};
        (lex.examples ||= {})[eid]=ex;
        extra.sentences[id]={markup:lex.markup,text:'',ru:'',context:{sourceField:'text'}};
        const detail=section(box,'Новый пример');
        detail.parentElement.open=true;
        editPhrase(detail,id);
        if(meta.kind==='verbs'){bind(detail,'Время',ex,'tense');bind(detail,'Позиция',ex,'slot');}
        lesson(detail,ex,true);
      };
    }
    const linked=new Set(examples.map(([,ex])=>ex.sentenceId));
    for(const [tid,task] of Object.entries(catalog.tasks || {})) {
      if(task.state==='archived' || !Object.values(task.stages).some(stage=>linked.has(stage.sentenceId) ||
        Object.values(stage.links || {}).some(link=>link.lexemeId===key || Object.hasOwn(lex.senses,link.senseId))))continue;
      const box=section(root,'Связанное задание · '+(task.topic || task.order));
      taskFields(box,extra.tasks[tid]=cleanRecord(task));
    }
    function mergeChanges(proposed) {
      for(const [kind,items] of Object.entries(extra))for(const [id,value] of Object.entries(items)) {
        const prior=Account.repo.catalog[meta.lang][kind]?.[id];
        if(!prior || JSON.stringify(cleanRecord(prior))!==JSON.stringify(value))
          (proposed[kind] ||= {})[id]=C.compact(value);
      }
    }
    return (proposed,row)=>{
      if(row.addSense)return;
      const next=proposed.lexemes[key];
      const sense=lex.senses[primary];
      sense.ru=lines(ru.value);
      if(meta.kind==='vocab')sense.cue=row.cue;
      for(const k of ['lessonId','outsideCourse','lessonPending'])sense[k]=next.senses[primary][k];
      next.senses=lex.senses;
      for(const [fid,form] of Object.entries(lex.forms)) {
        if(fid===lex.lemmaFormId)continue;
        const main=Object.entries(shown).find(([slot,id])=>lex.grammar.slots?.[slot]?.[0]===fid && byId('f-'+id));
        if(main)form.text=byId('f-'+main[1]).value;
        next.forms[fid]=form;
      }
      next.grammar.pos=lex.grammar.pos;
      next.grammar.separablePrefix=lex.grammar.separablePrefix;
      next.grammar.distractors=lex.grammar.distractors;
      for(const [name,ids] of Object.entries(lex.grammar.slots || {}))next.grammar.slots[name]=ids;
      if(meta.kind==='verbs' && !nl) {
        for(const [eid,ex] of Object.entries(lex.examples || {})) {
          const updated=next.examples?.[eid];
          if(updated)Object.assign(updated,ex);
          else if(extra.sentences[ex.sentenceId])(next.examples ||= {})[eid]=ex;
        }
      } else {
        // Only changed sentences belong in the write set. Never reassign
        // IDs by position when an earlier example was removed.
        delete proposed.sentences;
        for(const [eid,{text,trans}] of primaryInputs) {
          const ex=lex.examples[eid];
          if(!text.value.trim() && !trans.value.trim()){delete lex.examples[eid];continue;}
          const data=phrase(ex.sentenceId);
          data.text=text.value;
          if(trans.value!== (data.ru || ''))data.ru=trans.value;
        }
        const add=(text,ru,attrs={})=>{
          if(!text?.trim())return;
          const sentenceId=C.id('N');
          extra.sentences[sentenceId]={markup:next.markup,text,ru,context:{sourceField:nl && meta.kind==='verbs'?'nl':'text'}};
          (lex.examples ||= {})[C.id('X')]={sentenceId,senseId:primary,order:1+Math.max(-1,...Object.values(lex.examples || {}).map(e=>e.order)),...attrs};
        };
        if(meta.kind==='vocab' && !mainExample)add(row.example,row.exampleRu);
        for(const slot of slots.filter(s=>s.index<0))add(root.querySelector('[data-slot-nl="'+slot.key+'"]').value,
          root.querySelector('[data-slot-ru="'+slot.key+'"]').value,{tense:slot.tense,person:slot.person});
        next.examples=lex.examples;
      }
      mergeChanges(proposed);
    };
  }
  g.RecordEditor={mount};
})(window);
