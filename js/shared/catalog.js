/* Schema 2: storage objects are never used as editable UI rows. */
(function (g) {
  'use strict';
  const languages = ['nl', 'en', 'fr'];
  const groups = {
    'ott:ik': ['presIk'], 'ott:jij_u': ['presJij', 'presU', 'presJijInverted'],
    'ott:hij_zij_het': ['presHij', 'presZijSg', 'presHet'],
    'ott:wij_jullie_zij': ['presWij', 'presJullie', 'presZijPl'],
    'ovt:sg': ['pastSg'], 'ovt:pl': ['pastPl'], 'perfectum:perfectum': ['participle']
  };
  const id = prefix => prefix + '_' + crypto.randomUUID();
  const valid = key => typeof key === 'string' && key.length > 0 && key.length <= 160 &&
    !/^[0-9]+$|[.#$\[\]\/\x00-\x1f\x7f]|^(?:__proto__|constructor|prototype)$/.test(key);
  function check(ok, message) { if (!ok) throw Error(message); }
  function target(kind, key, skill) {
    check(valid(key), 'Недопустимый ID');
    return [kind, encodeURIComponent(key), skill].join(':');
  }
  const normalize = value => g.NlMarkup.clean(value || '').normalize('NFC').replace(/[‘’ʼ]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase();
  const privateFields = new Set(['fsrs','flagged','uid','authorUid','ownerUid','userId','moderatorUid','settings','progress',
    'stats','learning','drafts','submissions','password','idToken','refreshToken','reps','due','lapses','lastReview','stability','difficulty']);
  function content(value,field) {
    if (Array.isArray(value)) return value.map(v=>content(v));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([k,v]) => (valid(k) || field==='targets' && /^[1-9]\d*$/.test(k)) && !privateFields.has(k) && v != null)
      .map(([k,v]) => [k,content(v,k)]));
  }
  function compact(value) {
    if (Array.isArray(value)) return value.length ? value.map(compact) : undefined;
    if (value && typeof value === 'object') {
      const pairs = Object.entries(value).map(([k,v]) => [k,compact(v)]).filter(([,v]) => v != null);
      return pairs.length ? Object.fromEntries(pairs) : undefined;
    }
    return value;
  }
  const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj[k] != null).map(k => [k,obj[k]]));
  function lessons() {
    return Object.fromEntries(g.LessonCatalog.lessons.map((label,i) => {
      const track = i < 12 ? 'Mond' : 'Schrif', number = i % 12 + 1;
      return [track[0] + '21_' + String(number).padStart(2,'0'), { label, track, number, level:'2.1', levelOrder:1 }];
    }));
  }
  function eligible(catalog, positions, key) {
    if (key === 'basic') return true;
    const lesson = catalog.lessons?.[key], end = catalog.lessons?.[positions?.[lesson?.track]?.lessonId];
    return !!lesson && !!end && end.track === lesson.track && (lesson.levelOrder < end.levelOrder ||
      lesson.levelOrder === end.levelOrder && lesson.number <= end.number);
  }
  function groupTarget(lex, code, skill) {
    const pair = Object.entries(lex.groups || {}).find(([,v]) => v.code === code);
    const slots = pair?.[1].slots || groups[code] || [code];
    const forms = [...new Set(slots.flatMap(slot => lex.grammar.slots?.[slot] || []))];
    if (forms.length === 1 && !pair?.[1].grouped) return target('form',forms[0],skill);
    check(pair, 'Нет формы ' + code);
    return target('group',pair[0],skill);
  }

  // Convert one legacy row or edited view. Keep sibling senses and stable IDs.
  function proposal(row, kind, lang, catalog, make = id) {
    const markup = lang === 'nl' ? 'NL-2' : lang === 'en' ? 'EN-2' : undefined;
    if (markup && row.markup != null) check(row.markup === markup, 'Ожидается ' + markup);
    const task = kind === 'sentences', verb = kind === 'verbs';
    const collection = task ? 'tasks' : 'lexemes';
    const key = row.entityId || (valid(row.id) ? row.id : make(task ? 'T' : 'L'));
    check(valid(key) && (!row.senseId || valid(row.senseId)),'Недопустимый ID записи');
    const old = catalog[collection]?.[key];
    const lesson = g.LessonCatalog.normalize(row.lesson || row.source);
    const lessonId = lang === 'nl' ? row.lessonId || (task && (!lesson || lesson === g.LessonCatalog.basic) ? 'basic'
      : Object.keys(catalog.lessons || {}).find(k => catalog.lessons[k].label === lesson)) : undefined;
    const outsideCourse = lang==='nl' && !task && !lessonId && !lesson && row.outsideCourse===true;
    const lessonPending = !outsideCourse && lang === 'nl' && !task && !lesson && !lessonId && row.lessonPending === true;
    check(lang !== 'nl' || outsideCourse || lessonPending || lessonId === 'basic' && task || catalog.lessons?.[lessonId], 'Выберите урок NL');
    if (task) {
      const stages = {};
      for (const stage of ['build','write','rule']) if (row[stage]) {
        const part = row[stage];
        check(part.prompt?.trim() && Array.isArray(part.answers) && part.answers.length && part.answers.every(v=>v.trim()), 'Проверьте этап ' + stage);
        stages[stage] = content(pick(part,['prompt','instruction','answers','hint','explanation','grammar','links','sentenceId','targets']));
      }
      check(Object.keys(stages).length, 'Нет этапов');
      return compact({ tasks:{ [key]:{ markup, lessonId, source:row.source, topic:row.topic, order:row.order ?? old?.order ?? 0, stages } } });
    }
    const text = verb ? row.lemma || row.forms?.v1 || row.v1 : row.word;
    const ru = Array.isArray(row.ru) ? row.ru : [row.ru || row.translation];
    check(text?.trim() && ru.length && ru.every(v => v?.trim()), 'Укажите слово и перевод');
    if (lang === 'nl') g.NlMarkup.parse(text,{rolesOnly:true});
    const lex = content(old || { kind:'word', grammar:{pos:verb ? 'verb' : 'other'}, forms:{}, senses:{} });
    if (markup) lex.markup = markup;
    if (row.pos) lex.grammar.pos = row.pos;
    delete lex.version; delete lex.state; delete lex.updatedAt;
    const fid = lex.lemmaFormId ||= make('F');
    lex.forms[fid] = { ...lex.forms[fid], text };
    const sid = row.senseId || (!old ? make('S') : Object.keys(lex.senses)[0]);
    lex.senses[sid] = { ...lex.senses[sid], ru, lessonId, outsideCourse:outsideCourse || undefined, lessonPending:lessonPending || undefined,
      cue:row.cue, ...lang !== 'nl' && pick(row,['lesson','source']) };
    if (row.category && !['Все слова','Сложные','К повтору','Сложные (FSRS)','К повтору сейчас'].includes(row.category)) lex.category = row.category;
    if (row.emoji) lex.display = { ...lex.display, emoji:row.emoji };
    if (verb) {
      Object.assign(lex.grammar, {pos:'verb',irregular:true}, content(pick(row,['auxiliary','hasPerfectum','separablePrefix','conjugation','distractors'])));
      if(typeof lex.grammar.auxiliary==='string')lex.grammar.auxiliary=lex.grammar.auxiliary.split(/[,/]/).map(s=>s.trim());
      const slots = lex.grammar.slots ||= {};
      const flat = pick(row, [...Object.values(groups).flat(),'v1','v2','v3','pres3sg','infinitive','imperative','ik','presJijU','presentU','presHijZijHet','wij_jullie_zij','ovt:sg','ovt:pl','presJe','presTu','presIl','presNous','presVous','presIls']);
      for (const [slot,value] of Object.entries({...flat,...row.forms})) {
        check(valid(slot) && (!flat[slot] || flat[slot] === value), 'Конфликт формы ' + slot);
        if (!value) continue;
        slots[slot] = (Array.isArray(value) ? value : [value]).map((v,i) => {
          check(typeof v === 'string', 'Формат формы ' + slot);
          const f = slots[slot]?.[i] || (slot === 'v1' && text === v ? fid : make('F'));
          if (lang === 'nl') g.NlMarkup.parse(v);
          lex.forms[f] = { ...lex.forms[f], text:v, ...f !== fid && !lex.forms[f]?.lessonId && {senseId:sid} };
          return f;
        });
      }
      lex.groups ||= {};
      const codes = lang === 'nl' ? groups : {v1:['v1'],v2:['v2'],v3:['v3']};
      for (const [code,names] of Object.entries(codes)) {
        const existing = Object.keys(lex.groups).find(k=>lex.groups[k].code === code);
        lex.groups[existing || make('G')] = { code, slots:names };
      }
    }
    const sentences = {};
    const examples = verb ? row.examples || [] : row.example ? [{text:row.example,ru:row.exampleRu,targets:row.exampleTargets,form:row.exampleForm}] : [];
    const previous = Object.entries(lex.examples || {}).filter(([,ex])=>ex.senseId === sid).sort((a,b)=>a[1].order-b[1].order);
    for (const [k] of previous) delete lex.examples[k];
    examples.forEach((ex,order) => {
      if(!ex)return;
      const phrase = ex.text?.trim() ? ex.text : ex.nl || ex[lang];
      if (!phrase) return;
      if (lang === 'nl' || (lang==='en' && !verb)) g.NlMarkup.parse(phrase);
      if (lang==='fr' && !verb)check(!/[{}\[\]]/.test(phrase),'Для FR укажите обычный текст без разметки');
      const sentenceId = previous[order]?.[1].sentenceId || make('N');
      const prior = catalog.sentences?.[sentenceId];
      sentences[sentenceId] = {markup,targets:ex.targets || prior?.targets,form:ex.form || prior?.form,
        text:phrase,ru:ex.ru,context:{...prior?.context,sourceField:ex.text?.trim()?'text':'nl'}, ...ex.nl && ex.nl !== phrase && {originalNl:ex.nl}};
      (lex.examples ||= {})[previous[order]?.[0] || make('X')] = {sentenceId,senseId:sid,order,
        ...content(pick(ex,['lessonId','tense','person','slot','pronoun','hasError','brokenExample','isError','error','auxiliary']))};
    });
    return compact({lexemes:{[key]:lex},sentences});
  }

  function sentenceGroups(sentence, catalog) {
    // Firebase can return a numeric map as a sparse array (index 0 unused).
    const targets = sentence.targets && Object.entries(sentence.targets).filter(([,v])=>v != null).map(([k,v])=>({
      group:Number(k), entryRef:v.lexemeId, senseRef:v.senseId, form:v.form
    }));
    return g.NlMarkup.parseRecord({...sentence, text:sentence.text?.trim()?sentence.text:sentence.nl, targets}, 'text', {
      hasSense:(key,sid,form)=>{
        const lex = catalog.lexemes?.[key];
        return lex && lex.state !== 'archived' && Object.hasOwn(lex.senses,sid) &&
          (!form?.formId || Object.hasOwn(lex.forms,form.formId));
      }
    });
  }

  // Check IDs and explicit links, never infer dependencies from words in free text.
  function validate(catalog,lang,{privateDrafts=false,changes=null}={}) {
    const ids=new Set(), targets=new Set();
    function take(k) {check(valid(k) && !ids.has(k),'Повтор или неверный ID: '+k);ids.add(k);}
    const lesson=k=>check(lang!=='nl' || Object.hasOwn(catalog.lessons || {},k),'Неизвестный урок: '+k);
    const add=(kind,k,skills=['recognition','spelling'])=>skills.forEach(skill=>targets.add(target(kind,k,skill)));
    const sentence=k=>check(catalog.sentences?.[k] && catalog.sentences[k].state!=='archived','Неизвестная фраза: '+k);
    for(const [k,v] of Object.entries(catalog.sentences || {})) {
      take(k);
      // A broken example elsewhere must not make its own repair (or an
      // independent batch row) impossible. Still check IDs and links globally.
      if(changes && !changes.sentences?.[k])continue;
      if(lang==='nl' && v.state!=='archived')sentenceGroups(v,catalog);
      check(v.text?.trim() || v.nl?.trim(),'Пустая фраза');
    }
    for(const [k,lex] of Object.entries(catalog.lexemes || {})) {
      if(lex.state==='archived')continue;
      take(k);add('lex',k);
      check(lex.forms?.[lex.lemmaFormId] && Object.keys(lex.senses || {}).length,'Не задана лемма или значение');
      for(const [sid,v] of Object.entries(lex.senses)) {
        take(sid);add('sense',sid,['recognition']);
        if (v.lessonPending === true) check(privateDrafts && lang==='nl' && v.lessonId == null,'Укажите урок перед публикацией');
        else if(v.outsideCourse)check(lang==='nl' && v.outsideCourse===true && !v.lessonId,'Выберите либо урок, либо «Вне курса»');
        else lesson(v.lessonId);
        check(Array.isArray(v.ru) && v.ru.length && v.ru.every(t=>typeof t==='string' && t.trim()),'Пустой перевод');
      }
      const inherit=v=>{
        if(v.senseId)check(Object.hasOwn(lex.senses,v.senseId),'Чужое значение');
        const sense=lex.senses[v.senseId];
        if (v.lessonId != null || !(sense?.lessonPending || sense?.outsideCourse)) lesson(v.lessonId ?? sense?.lessonId);
      };
      for(const [fid,f] of Object.entries(lex.forms)) {
        take(fid);add('form',fid);
        if(fid!==lex.lemmaFormId)inherit(f);
        check(typeof f.text==='string' && f.text.trim(),'Пустая форма');
        if(lang==='nl' && (!changes || changes.lexemes?.[k]))g.NlMarkup.parseRecord({markup:lex.markup,text:f.text},'text',{rolesOnly:true});
      }
      for(const list of Object.values(lex.grammar.slots || {}))
        check(Array.isArray(list) && list.length && list.every(fid=>Object.hasOwn(lex.forms,fid)),'Чужая форма');
      for(const gid of Object.keys(lex.groups || {})){take(gid);add('group',gid);}
      for(const [eid,v] of Object.entries(lex.examples || {})) {
        take(eid);inherit(v);sentence(v.sentenceId);
        const phrase=catalog.sentences[v.sentenceId];
        if(lang==='en' && !lex.grammar.irregular && (!changes || changes.sentences?.[v.sentenceId])) {
          check(phrase.markup==='EN-2','Ожидается markup: EN-2');
          g.NlMarkup.parse(phrase.text);
        }
        const links=phrase.targets;
        if(lang==='nl' && links)check(Object.values(links).some(link=>link?.lexemeId===k && link.senseId===v.senseId),'Нет цели для значения примера');
      }
    }
    for(const [k,item] of Object.entries(catalog.tasks || {})) {
      if(item.state==='archived')continue;
      take(k);
      if(item.lessonId!=='basic')lesson(item.lessonId);
      check(lang==='nl' && Object.keys(item.stages || {}).length,'Неизвестное задание');
      for(const [name,part] of Object.entries(item.stages)) {
        check(['build','write','rule'].includes(name) && part.prompt?.trim(),'Неверный этап');
        if(part.sentenceId)sentence(part.sentenceId);
        else check(Array.isArray(part.answers) && part.answers.length && part.answers.every(v=>v.trim()),'Нет ответа');
        for(const link of Object.values(part.links || {})){
          const linked=catalog.lexemes?.[link.lexemeId];
          check(linked && linked.state!=='archived' && (!link.senseId || Object.hasOwn(linked.senses,link.senseId)),'Неразрешённая ссылка задания');
        }
        if(!changes || changes.tasks?.[k])check(item.markup==='NL-2','Ожидается markup: NL-2');
        if(name==='build' && (!changes || changes.tasks?.[k])) {
          const prompt=g.getSentencePromptParts?.(part)?.[0] ?? part.prompt;
          for(const v of [prompt,part.sentenceId ? null : part.answers?.[0]])g.NlMarkup.parse(v,{rolesOnly:true});
        }
        add('task',k,[name]);
      }
    }
    const links=(value,field='')=>{
      if(!value)return;
      if(typeof value==='object')for(const [k,v] of Object.entries(value))links(v,Array.isArray(value)?field:k);
      else if(/^(?:sentence|lexeme|form|sense|task|group)Ids?$/.test(field))check(ids.has(value),'Неразрешённая ссылка: '+value);
    };
    for(const kind of ['tasks','sentences','lexemes'])for(const item of Object.values(catalog[kind] || {}))if(item.state!=='archived')links(item);
    return targets;
  }

  // Local IDs differ on independently created copies. Canonicalize only
  // owned IDs; links to other published records remain significant.
  function fingerprint(catalog, kind, key, item, proposed={}) {
    const ids=new Map([[key,'self']]);
    const sentences={};
    for(const field of ['senses','forms','groups','examples']) {
      Object.keys(item[field] || {}).forEach((id,i)=>ids.set(id,field+i));
    }
    const refs=[...Object.values(item.examples || {}),...Object.values(item.stages || {})];
    for(const {sentenceId:id} of refs)if(id && !ids.has(id)) {
      ids.set(id,'sentence'+ids.size);
      sentences[id]=proposed.sentences?.[id] || catalog.sentences?.[id];
    }
    function stable(value,field='') {
      if(Array.isArray(value))return value.map(v=>stable(v,field));
      if(!value || typeof value!=='object')return ids.get(value) || value;
      return Object.fromEntries(Object.entries(value).filter(([k])=>!['version','state','updatedAt','authorUid','originalNl','sourceField'].includes(k))
        .map(([k,v])=>[ids.get(k) || k,stable(v,k)]).sort(([a],[b])=>a.localeCompare(b)));
    }
    return JSON.stringify(stable({kind,item,sentences}));
  }
  function matches(catalog,kind,key,item,proposed) {
    const label=v=>normalize(v.forms?.[v.lemmaFormId]?.text || v.stages?.build?.prompt || v.topic);
    const name=label(item);
    const candidates=Object.entries(catalog[kind] || {}).filter(([id,v])=>id!==key && v.state==='active' &&
      !!v.grammar?.irregular===!!item.grammar?.irregular && label(v)===name);
    if(!candidates.length)return 'Нет совпадений';
    const signature=fingerprint(catalog,kind,key,item,proposed);
    return candidates.some(([id,v])=>fingerprint(catalog,kind,id,v)===signature)?'Полные дубли':'Кандидаты';
  }

  // Direct publication does not create an approved submission. Only hide a
  // saved copy when the newer catalog actually contains the proposed changes.
  function alreadyPublished(catalog, draft) {
    const {kind,entityId,proposed,baseVersions}=draft;
    const current=catalog[kind]?.[entityId];
    if(!current)return false;
    if(draft.privatePractice)return true;
    if(current.version <= (baseVersions?.[kind]?.[entityId] ?? 0))return false;
    return Object.entries(proposed).every(([collection,items])=>Object.entries(items).every(([id,item])=>{
      const saved=catalog[collection]?.[id];
      return saved?.state==='active' &&
        fingerprint(catalog,collection,id,item,proposed)===fingerprint(catalog,collection,id,saved);
    }));
  }

  function overlay(catalog, drafts, submissions, sources) {
    const out = structuredClone(catalog);
    const apply = ({proposed,status}) => {
      for (const [kind,items] of Object.entries(proposed)) for (const [key,item] of Object.entries(items)) {
        if (catalog[kind]?.[key]?.state !== 'archived' && !catalog.aliases?.[kind]?.[key]) {
          sources?.set(kind+'/'+key, status || 'draft');
          (out[kind] ||= {})[key] = {...item,version:catalog[kind]?.[key]?.version || 1,state:'active'};
        }
      }
    };
    const latest = new Map(Object.values(submissions || {}).sort((a,b)=>a.createdAt-b.createdAt).map(s=>[s.entityId,s]));
    for (const entry of latest.values()) if (!['approved','duplicate'].includes(entry.status)) apply(entry);
    for (const draft of Object.values(drafts || {})) {
      if (!latest.has(draft.entityId) || draft.version > (latest.get(draft.entityId).draftVersion || 0)) apply(draft);
    }
    return out;
  }

  function views(catalog, lang, {positions, flags={}, progress={}, lessonId, editor=false}={}) {
    const visible=(sense,override)=>!override && sense?.outsideCourse ? editor || !lessonId : allow(override || sense?.lessonId);
    const allow = k => editor || lang !== 'nl' || (lessonId ? k === lessonId : eligible(catalog,positions,k));
    const label = k => catalog.lessons?.[k]?.label || (k === 'basic' ? g.LessonCatalog.basic : '');
    const base = (key,item) => ({id:key,entityId:key,version:item.version,...item.markup && {markup:item.markup},flagged:flags[key]?.value === true});
    const result = {vocab:[], verbs:[], sentences:[]};
    for (const [key,lex] of Object.entries(catalog.lexemes || {})) {
      if (lex.state === 'archived' || catalog.aliases?.lexemes?.[key]) continue;
      if(!editor && lang==='nl' && lex.markup!=='NL-2')continue;
      const word = lex.forms[lex.lemmaFormId].text;
      const senses = Object.entries(lex.senses).filter(([,v])=>v.lessonPending ? editor : visible(v));
      const examples = Object.values(lex.examples || {}).filter(ex=>visible(lex.senses[ex.senseId],ex.lessonId))
        .sort((a,b)=>a.order-b.order).flatMap(ex=>{
          const s = catalog.sentences?.[ex.sentenceId];
          if(!s || s.state==='archived')return [];
          if(!editor && lang==='en' && !lex.grammar.irregular && s.markup!=='EN-2')return [];
          let activeGroup;
          if(lang==='nl' && !editor) {
            try { sentenceGroups(s,catalog); } catch { return []; }
            if(s.targets) {
              const link=Object.entries(s.targets).find(([,v])=>v?.lexemeId===key && v.senseId===ex.senseId);
              if(!link)return [];
              activeGroup=Number(link[0]);
            }
          }
          const phrase=s.text?.trim()?s.text:s.nl;
          return [{...ex,activeGroup,targets:s.targets,form:s.targets?.[activeGroup]?.form || s.form,...s.context?.sourceField==='nl'?{nl:phrase}:{text:phrase,...s.originalNl && {nl:s.originalNl}},ru:s.ru}];
        });
      for (const [sid,s] of senses) {
        const senseExamples=examples.filter(e=>e.senseId===sid);
        const ex=senseExamples[0];
        const recognition = target('sense',sid,'recognition'), spelling = target('form',lex.lemmaFormId,'spelling');
        const common = {...base(key,lex),senseId:sid,lesson:label(s.lessonId) || s.lesson,...s.outsideCourse && {outsideCourse:true},...s.lessonPending && {lessonPending:true},category:lex.category,
          ru:s.ru.join(' / '),cue:s.cue,emoji:lex.display?.emojiBySense?.[sid] || lex.display?.emoji};
        if (!lex.grammar.irregular || lex.vocab) result.vocab.push({...common,id:sid,word,pos:lex.grammar.pos,...!editor && {contextExamples:senseExamples},activeGroup:ex?.activeGroup,exampleTargets:ex?.targets,exampleForm:ex?.form,example:ex?.text || ex?.nl,exampleRu:ex?.ru,
          targets:{recognition,spelling},fsrs:{recognition:progress[recognition],spelling:progress[spelling]}});
        if (!lex.grammar.irregular || sid !== senses[0][0]) continue;
        const forms = {}, targets = {}, fsrs = {forms:{}};
        for (const [slot,ids] of Object.entries(lex.grammar.slots || {})) {
          const f = lex.forms[ids[0]];
          if (f && (ids[0] === lex.lemmaFormId || visible(lex.senses[f.senseId],f.lessonId))) forms[slot] = f.text;
        }
        for (const code of lang === 'nl' ? Object.keys(groups) : ['v1','v2','v3']) {
          if(code==='perfectum:perfectum' && lex.grammar.hasPerfectum===false)continue;
          if(!Object.values(lex.groups || {}).some(v=>v.code===code) &&
            !(groups[code] || [code]).some(k=>lex.grammar.slots?.[k]?.length))continue;
          const pair = targets[code] = {};
          const contours = fsrs.forms[code] = {};
          for (const skill of ['recognition','spelling']) {
            pair[skill] = groupTarget(lex,code,skill);
            contours[skill] = progress[pair[skill]];
          }
        }
        result.verbs.push({...common,...lex.grammar,lemma:word,forms,examples,targets,fsrs});
      }
    }
    for (const [key,item] of Object.entries(catalog.tasks || {}).sort((a,b)=>a[1].order-b[1].order)) {
      if (item.state === 'archived' || !allow(item.lessonId) || catalog.aliases?.tasks?.[key]) continue;
      if (!editor && lang==='nl' && item.markup!=='NL-2')continue;
      const stages = {};
      for (const [name,part] of Object.entries(item.stages)) {
        const sentence = catalog.sentences?.[part.sentenceId];
        let joint;
        if (!editor && name==='build' && sentence && Array.isArray(part.targets) && part.targets.length) {
          // Explicit group numbers only. Incidental goals in the same sentence are not graded.
          try {
            const segments=sentenceGroups(sentence,catalog);
            const view=g.NlMarkup.exercise(segments,0,part.targets);
            const skills={};
            for(const number of part.targets) {
              const link=sentence.targets?.[number];
              const lex=catalog.lexemes[link?.lexemeId];
              const sense=lex?.senses[link?.senseId];
              check(sense && allow(sense.lessonId),'Недоступная цель');
              skills[number]=link.form?.formId ? target('form',link.form.formId,'recognition')
                : target('sense',link.senseId,'recognition');
            }
            joint={...view,skills,segments};
          } catch { continue; }
        }
        stages[name] = {hint:'',...joint && {joint},...part, ...sentence && {answers:[sentence.text,...part.answers || []]}};
      }
      result.sentences.push({...base(key,item),...stages,order:item.order,source:label(item.lessonId),topic:item.topic});
    }
    return result;
  }
  g.CourseCatalog = {languages,groups,id,valid,check,target,normalize,content,compact,lessons,eligible,proposal,validate,alreadyPublished,overlay,views,groupTarget,matches};
})(window);
