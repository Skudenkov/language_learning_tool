/* Read-only dictionary cards. Keys align values across revisions, never label the UI. */
(function(g) {
  'use strict';
  const statuses={draft:'Черновик',pending:'На проверке',approved:'Одобрено',changes:'На исправление',
    rejected:'Отклонено',duplicate:'Дубль',archive:'Архив'};
  const stages={build:'Сборка',write:'Письмо',rule:'Правило'};
  const slots={presIk:'OTT · ik',presJij:'OTT · jij',presU:'OTT · u',presJijInverted:'OTT · jij (инверсия)',
    presHij:'OTT · hij',presZijSg:'OTT · zij (ед.)',presHet:'OTT · het',presWij:'OTT · wij',presJullie:'OTT · jullie',
    presZijPl:'OTT · zij (мн.)',pastSg:'OVT · ед. число',pastPl:'OVT · мн. число',participle:'Причастие',
    v1:'V1',v2:'V2',v3:'V3',pres3sg:'Настоящее · 3-е лицо',infinitive:'Инфинитив',imperative:'Повелительное наклонение',
    presJe:'Présent · je',presTu:'Présent · tu',presIl:'Présent · il',presNous:'Présent · nous',presVous:'Présent · vous',presIls:'Présent · ils'};
  function add(parent,tag,text='',className='') {
    const node=document.createElement(tag);
    node.className=className;
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function title(item) {
    if(item.stages) {
      const prompt=Object.values(item.stages)[0]?.prompt;
      return [item.topic,NlMarkup.clean(prompt) || prompt].filter(Boolean).join(' — ');
    }
    const word=item.forms[item.lemmaFormId].text;
    return [NlMarkup.clean(word) || word,...Object.values(item.senses).map(s=>s.ru.join(' / '))].join(' — ');
  }
  function fields(item,catalog,proposed={}) {
    const rows=new Map();
    const lesson=id=>id==='basic'?LessonCatalog.basic:catalog.lessons?.[id]?.label;
    const sentence=id=>proposed.sentences?.[id] || catalog.sentences?.[id];
    function put(key,label,value,marked=false) {
      if(Array.isArray(value))value=value.flat(Infinity).filter(v=>v!=null).join('\n');
      if(value!=null && value!=='')rows.set(key,{label,value:String(value),marked});
    }
    if(item.stages) {
      put('topic','Тема',item.topic);
      put('lesson','Урок',lesson(item.lessonId));
      if(item.source!==lesson(item.lessonId))put('source','Источник',item.source);
      for(const [name,label] of Object.entries(stages)) {
        const part=item.stages[name];
        if(!part)continue;
        const field=(key,text,value,marked)=>put(name+key,label+' · '+text,value,marked);
        field('prompt','Задание',part.prompt,name==='build');
        field('instruction','Инструкция',part.instruction);
        field('answers','Ответы',[sentence(part.sentenceId)?.text,...part.answers || []].filter(Boolean),name==='build');
        field('hint','Подсказка',part.hint);
        field('explanation','Объяснение',part.explanation);
        if(Array.isArray(part.grammar)) {
          field('tense','Время',part.grammar[0]);
          field('forms','Формы',part.grammar[1]);
          field('order','Порядок слов',part.grammar[2]);
        }
      }
      return rows;
    }
    const grammar=item.grammar;
    put('word',grammar.irregular?'Глагол':'Слово',item.forms[item.lemmaFormId].text,true);
    put('category','Категория',item.category);
    put('emoji','Эмодзи',item.display?.emoji);
    const senses=Object.entries(item.senses);
    senses.forEach(([sid,s],i)=>{
      const prefix=senses.length>1?(i+1)+'. ':'';
      put(sid+'/ru',prefix+'Перевод',s.ru.join(' / '));
      put(sid+'/cue',prefix+'Контекст',s.cue);
      put(sid+'/lesson',prefix+'Урок',s.lessonPending?'Без урока':s.outsideCourse?'Вне курса':lesson(s.lessonId) || s.lesson);
      put(sid+'/source',prefix+'Источник',s.source);
      put(sid+'/emoji',prefix+'Эмодзи',item.display?.emojiBySense?.[sid]);
    });
    put('aux','Вспомогательный глагол',grammar.auxiliary);
    put('prefix','Отделяемая приставка',grammar.separablePrefix);
    put('distractors','Неверные варианты ответа',grammar.distractors);
    for(const [tense,forms] of Object.entries(grammar.conjugation || {})) {
      if(typeof forms==='string')put('conj/'+tense,'Спряжение · '+tense,forms);
      else for(const [person,form] of Object.entries(forms || {}))
        put('conj/'+tense+'/'+person,tense+' · '+person,form);
    }
    if(grammar.hasPerfectum!=null)put('perfectum','Perfectum',grammar.hasPerfectum?'Есть':'Нет');
    for(const [slot,ids] of Object.entries(grammar.slots || {}))
      put('slot/'+slot,slots[slot] || slot,ids.map(id=>item.forms[id].text),true);
    Object.entries(item.examples || {}).sort((a,b)=>a[1].order-b[1].order).forEach(([key,ex],i)=>{
      const phrase=sentence(ex.sentenceId);
      const context=[ex.tense,ex.person || ex.pronoun || ex.slot,lesson(ex.lessonId)].filter(Boolean).join(' · ');
      put('context/'+key,'Условия примера '+(i+1),context);
      put('example/'+key,'Пример '+(i+1),phrase?.text || 'Нет текста примера',true);
      put('translation/'+key,'Перевод примера '+(i+1),phrase?.ru);
    });
    return rows;
  }
  function renderTable(box,lang,item,before,after,heading) {
    const table=add(box,'table','','review-table nl-grammar');
    const header=add(add(table,'thead'),'tr');
    for(const text of before?['Поле','Опубликовано','Предложено']:['Поле',heading])add(header,'th',text);
    const body=add(table,'tbody');
    for(const key of new Set([...after.keys(),...before?.keys() || []])) {
      const current=before?.get(key),next=after.get(key);
      const row=add(body,'tr');
      add(row,'th',next?.label || current.label).scope='row';
      if(before && (current?.value!==next?.value || current?.label!==next?.label))row.className='review-change';
      for(const field of before?[current,next]:[next]) {
        const cell=add(row,'td',field?.value || '—');
        if(field?.marked && lang==='en' && !item.grammar?.irregular)cell.textContent=NlMarkup.clean(field.value);
        if(field?.marked && lang==='nl') {
          const segments=NlMarkup.read(field.value,{vocab:!item.stages && !item.grammar.irregular});
          if(!segments)continue;
          cell.innerHTML=NlMarkup.preview(segments,{lemma:NlMarkup.clean(item.forms?.[item.lemmaFormId]?.text)});
        }
      }
    }
  }
  function card(parent,lang,entry,catalog,author) {
    const {proposed,kind,entityId,status='draft',decision,createdAt,updatedAt}=entry;
    const item=proposed[kind][entityId],old=catalog[kind]?.[entityId];
    const box=add(parent,'details','','review-card');
    const summary=add(box,'summary');
    add(summary,'span',lang.toUpperCase(),'review-lang');
    add(summary,'strong',title(item));
    add(summary,'span',author?(old?'Изменение':'Новая запись'):statuses[status],'review-status '+status);
    const time=createdAt || updatedAt;
    const description=[author,time && new Date(time).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}),
      entry.origin==='import' && 'Импорт'].filter(Boolean);
    if(description.length)add(box,'p',description.join(' · '),'review-note');
    if(decision?.comment)add(box,'p','Комментарий модератора: '+decision.comment,'review-comment');
    const main=catalog[kind]?.[decision?.mapping?.toId];
    if(main)add(box,'p','Основная запись: '+title(main),'review-note');
    const reason=entry.origin?.match(/^(?:editor|import): (.+)/s)?.[1];
    if(reason)add(box,'p','Отличие от похожей записи: '+reason,'review-comment');
    const compare=author || ['draft','pending','changes'].includes(status);
    const content=add(box,'div');
    box.ontoggle=()=>{
      if(!box.open || content.childElementCount)return;
      const linked=new Set();
      for(const type of ['lexemes','tasks'])for(const [id,value] of Object.entries(proposed[type] || {})) {
        const published=catalog[type]?.[id];
        if(id!==entityId)add(content,'strong','Также изменится: '+title(value));
        for(const ex of Object.values(value.examples || {}))linked.add(ex.sentenceId);
        renderTable(content,lang,value,compare && published?fields(published,catalog):null,fields(value,catalog,proposed),
          author?'Предложено':statuses[status]);
      }
      for(const [id,phrase] of Object.entries(proposed.sentences || {})) {
        if(linked.has(id))continue;
        const current=catalog.sentences?.[id];
        const phraseRows=v=>new Map([['text',{label:'Фраза',value:v.text}],['ru',{label:'Перевод',value:v.ru}]]);
        renderTable(content,lang,item,compare && current?phraseRows(current):null,phraseRows(phrase),'Предложено');
      }
    };
    return box;
  }
  g.DictionaryReview={card,title,add,fields};
})(window);
