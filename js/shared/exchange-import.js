(function(g){
  'use strict';
  const C=CourseCatalog,E=Exchange,{check}=C;
  const same=(a,b)=>E.canonical(a)===E.canonical(b);
  function exercise(value){
    const segments=NlMarkup.parse(value);
    const count=segments.find(v=>v.options.length>1)?.options.length || 1;
    return Array.from({length:count},(_,i)=>{
      let text='';
      const actions=[];
      for(const s of segments){
        const part=s.options[i] ?? s.value;
        if(s.type!=='text')actions.push([s.type,s.group,text.length,part]);
        text+=part;
      }
      return {text,actions};
    });
  }
  function originalExercise(value){
    try{return exercise(value);}
    catch(error){
      // A single lost closing delimiter at an explicit boundary can be
      // restored only if every valid repair yields the same answer ranges.
      const options=new Map();
      for(const match of value.matchAll(/(?=\]|\||[.!?]?$)/gu)){
        for(const close of ['}',']']){
          try{
            const candidate=exercise(value.slice(0,match.index)+close+value.slice(match.index));
            options.set(E.canonical(candidate),candidate);
          }catch{}
        }
      }
      check(options.size===1,'Неоднозначная разметка: '+error.message);
      return options.values().next().value;
    }
  }
  function marked(before,after,rolesOnly=false){
    check(typeof after==='string' && after.trim(),'Пустое поле разметки');
    NlMarkup.parse(after,{rolesOnly});
    const old=originalExercise(before), updated=exercise(after);
    check(old.length===updated.length && old.every(({text,actions},i)=>{
      const next=updated[i];
      if(text!==next.text)return false;
      if(same(actions,next.actions))return true;
      // B.2 N2 and B.9 R5: add a missing lexical gap, never move an existing one.
      return !actions.length && next.actions.length>0 &&
        next.actions.every(([type,group])=>type==='target' && group===1);
    }),'Изменён текст, вариант или граница ответа');
  }
  // Patch only fields admitted by this operation. Never spread a response
  // object onto a storage node. All structural fields must survive verbatim.
  function apply(original,answer,source,mode,lang,items,catalog,proposed){
    const expected=structuredClone(original);
    const {state,version,updatedAt,...next}=C.content(source);
    delete expected.comment;
    const review=mode==='review',complete=mode==='complete';
    const change=(field,record,target,name=field)=>{
      check(typeof record[field]==='string','Неверное поле '+field);
      target[name]=record[field];
    };
    if(original.kind==='task'){
      if(original.build && answer.build){
        const prev=original.build,edited=answer.build;
        for(const [field,before,after] of [['prompt',prev.prompt,edited.prompt],['answers',prev.answers?.[0],edited.answers?.[0]]]){
          if(before===after)continue;
          check(field!=='answers' || !prev.sentenceRef,'Эталон задан ссылкой');
          if(field==='prompt'){
            const [a,instruction]=getSentencePromptParts(prev),[b,other]=getSentencePromptParts(edited);
            check(instruction===other,'Изменена инструкция');
            marked(a,b,true);
            expected.build.prompt=next.stages.build.prompt=after;
          }else{
            marked(before,after,true);
            expected.build.answers[0]=next.stages.build.answers[0]=after;
          }
        }
      }
    }else if(!original.kind){
      const owners=Object.values(catalog.lexemes || {}).filter(lex=>lex.state!=='archived' &&
        Object.values(lex.examples || {}).some(ex=>ex.sentenceId===items[original.ref].id));
      const bare=!original.text.trim() || owners.length>0 && owners.every(lex=>
        E.keys(lex.forms[lex.lemmaFormId].text,lang).includes(C.normalize(original.text)));
      check(!bare || review || complete,'Голый заголовок: требуется issues');
      if(answer.text!==original.text){
        if(lang==='fr')check(!/[{}\[\]]/.test(answer.text),'Ожидается обычный текст FR');
        if(!review && !bare)marked(original.text,answer.text);
        else if(lang!=='fr')NlMarkup.parse(answer.text);
        change('text',answer,next);expected.text=answer.text;
      }
      if((review || complete && (!original.ru?.trim() || bare)) && answer.ru!==original.ru){
        check(typeof answer.ru==='string' && answer.ru.trim(),'Нужен непустой перевод примера');
        change('ru',answer,next);expected.ru=answer.ru;
      }
      if((review || complete && !original.form) && answer.form){
        check(Object.keys(answer.form).every(k=>['base','text','slot','number'].includes(k) && typeof answer.form[k]==='string') && answer.form.text?.trim(),'Проверьте form');
        next.form=expected.form=answer.form;
      }
    }else{
      const field=original.kind==='verbs'?'lemma':'word';
      if(original[field]!==answer[field]){
        check(lang==='nl','Заголовок не подлежит разметке');
        marked(original[field],answer[field],true);
        next.forms[next.lemmaFormId].text=expected[field]=answer[field];
      }
      if(review && original.forms){
        for(const [slot,text] of Object.entries(original.forms)){
          const value=answer.forms?.[slot];
          if(same(text,value))continue;
          const forms=Array.isArray(value)?value:[value];
          const ids=next.grammar.slots[slot];
          check(forms.length===ids.length && forms.every(v=>typeof v==='string' && v.trim()),'Потеряны формы '+slot);
          ids.forEach((id,i)=>next.forms[id].text=forms[i]);
          expected.forms[slot]=value;
        }
      }
      if(review || complete)for(const sense of expected.senses){
        const incoming=answer.senses?.find(v=>v.senseRef===sense.senseRef);
        check(incoming && Object.hasOwn(incoming,'lesson'),'Потеряно значение или поле lesson');
        const sid=items[sense.senseRef].id;
        check(Object.hasOwn(next.senses,sid),'Чужое значение');
        if(incoming.newExample){
          const ex=incoming.newExample;
          check(!original.examples.some(v=>v.senseRef===sense.senseRef) &&
            typeof ex.text==='string' && ex.text.trim() && typeof ex.ru==='string' && ex.ru.trim() &&
            Object.keys(ex).every(k=>['text','ru'].includes(k)),'Некорректный новый пример');
          const sentenceId=C.id('N');
          (proposed.sentences ||= {})[sentenceId]={...ex,context:{sourceField:'text'},...next.markup && {markup:next.markup}};
          (next.examples ||= {})[C.id('X')]={sentenceId,senseId:sid,order:0};
          sense.newExample=ex;
        }
        if(complete)check(same(incoming.ru,sense.ru) && incoming.lesson===sense.lesson,'Изменено значение или урок');
        if(!same(incoming.ru,sense.ru)){
          check(Array.isArray(incoming.ru) && incoming.ru.length && incoming.ru.every(v=>typeof v==='string' && v.trim()),'Пустой перевод');
          next.senses[sid].ru=sense.ru=incoming.ru;
        }
        if(incoming.lesson!==sense.lesson){
          check(lang==='nl' && incoming.lesson===null,'Неизвестный урок');
          delete next.senses[sid].lessonId;
          next.senses[sid].outsideCourse=true;
          sense.lesson=null;
        }
      }
    }
    check(same(expected,answer),'Изменены обязательные поля, связи или версия');
    return next;
  }
  async function generate(file,lang,manifest,results){
    check(!file.sentences || Array.isArray(file.sentences) && !file.sentences.length,'Для новых слов передайте примеры внутри карточки');
    const norm=word=>C.normalize(word);
    const allowed=(obj,fields)=>check(Object.keys(obj).every(k=>fields.includes(k)),'Неизвестное поле');
    const pending=new Map(),errors=[],report={errors,updated:0,skipped:0};
    for(const [ref,item] of Object.entries(manifest.items))if(item.kind==='word')
      pending.set(norm(item.word),{ref,rows:[]});
    for(const row of [...file.entries,...file.issues || []]){
      const group=pending.get(norm(row?.word));
      if(group)group.rows.push(row);
      else errors.push('Неизвестное слово: '+row?.word);
    }
    for(const [word,{ref,rows}] of pending){
      try{
        check(rows.length===1,rows.length?'Повтор слова':'Нет ответа');
        const {comment,...row}=rows[0],result=E.canonical(row);
        check(typeof row.word==='string' && row.word.trim(),'Пустой заголовок');
        if(results[ref]){
          check(results[ref].result===result,'Уже применён другой результат');
          report.skipped++;continue;
        }
        check(row.kind==='vocab',row.reason || 'Нужен kind vocab');
        check(lang==='fr'?!row.markup:row.markup===lang.toUpperCase()+'-2','Проверьте версию разметки');
        const attrs=['ru','example','exampleRu','lesson','cue','form'];
        allowed(row,['word','kind','markup','category','emoji',...row.senses?['senses']:attrs]);
        const senses=row.senses || [row];
        check(Array.isArray(senses) && senses.length,'Нет значений');
        const catalog=await Account.repo.readCatalog(lang);
        check(!Object.values(catalog.lexemes || {}).some(v=>v.state==='active' &&
          E.keys(v.forms[v.lemmaFormId].text,lang).includes(word)),'Слово уже опубликовано');
        const id=C.id('L'),proposed={lexemes:{},sentences:{}},base={lexemes:{[id]:0},sentences:{}};
        for(const sense of senses){
          if(row.senses)allowed(sense,attrs);
          if(sense.form) {
            allowed(sense.form,['base','slot','text','number']);
            check(typeof sense.form.text==='string' && sense.form.text.trim() &&
              Object.values(sense.form).every(v=>typeof v==='string'),'Проверьте пояснение формы');
          }
          check(typeof sense.ru==='string' && sense.ru.trim(),'Нужен перевод');
          if(lang==='nl'){
            check(sense.example?.trim() && sense.exampleRu?.trim(),'Нужен пример с переводом');
            const goals=NlMarkup.parseRecord({markup:row.markup,text:sense.example});
            check(goals.some(s=>s.type==='target'),'Нужен target');
          }
          const draft=C.proposal({...sense,word:row.word,emoji:row.emoji,category:row.category,exampleForm:sense.form,
            entityId:id,senseId:C.id('S'),outsideCourse:sense.lesson==null},'vocab',lang,
            {...catalog,lexemes:{...catalog.lexemes,...proposed.lexemes}});
          proposed.lexemes=draft.lexemes;
          Object.assign(proposed.sentences,draft.sentences);
        }
        for(const key of Object.keys(proposed.sentences))base.sentences[key]=0;
        await CourseEditor.importGroup(lang,'lexemes',id,C.compact(proposed),C.compact(base),{batch:file.batch,rows:{[ref]:result}});
        report.updated++;
      }catch(e){errors.push(word+': '+e.message);}
    }
    return report;
  }
  // One connected component can contain several independent edits. An
  // unchanged shared reference is a version dependency, not a joint decision.
  function units(refs,items,received,mode){
    if(mode==='review')return [refs];
    const records=new Map(refs.map(ref=>[ref,JSON.parse(items[ref].wire)]));
    const owners=new Map(),edges=new Map();
    const active=new Set();
    function join(a,b){
      if(!records.has(b))return;
      edges.get(a).add(b); edges.get(b).add(a);
    }
    for(const [ref,row] of records){
      edges.set(ref,new Set());
      if(!same(row,received.get(ref)?.answer))active.add(ref);
      for(const ex of row.examples || []){
        if(!owners.has(ex.sentenceRef))owners.set(ex.sentenceRef,[]);
        owners.get(ex.sentenceRef).push(ref);
      }
    }
    for(const [ref,row] of records){
      if(row.kind==='task')for(const stage of [row.build,row.write,row.rule].filter(Boolean)){
        if(stage.sentenceRef){
          if(!owners.has(stage.sentenceRef))owners.set(stage.sentenceRef,[]);
          owners.get(stage.sentenceRef).push(ref);
        }
      }
    }
    if(!active.size)return [refs];
    for(const [phrase,linked] of owners)if(active.has(phrase)){
      for(const ref of linked){active.add(ref);join(phrase,ref);}
    }
    for(const [ref,row] of records)if(active.has(ref)){
      for(const task of row.taskRefs || [])if(active.has(task))join(ref,task);
    }
    const result=[],seen=new Set();
    for(const ref of refs){
      if(!active.has(ref) || seen.has(ref))continue;
      const queue=[ref],unit=[];
      for(const key of queue){
        if(seen.has(key))continue;
        seen.add(key);unit.push(key);queue.push(...edges.get(key));
      }
      result.push(unit);
    }
    return result;
  }

  async function run(file,lang){
    const {manifest,results}=await E.verify(file,lang);
    const {items,mode}=manifest;
    if(mode==='generate')return generate(file,lang,manifest,results);
    check(['remark','review','complete'].includes(mode) && Array.isArray(file.sentences),'Нужен JSON нового формата');
    const groups=new Map(),received=new Map(),errors=[];
    const report={updated:0,skipped:0,errors};
    for(const [ref,item] of Object.entries(items))if(item.wire){
      if(!groups.has(item.unit))groups.set(item.unit,[]);
      groups.get(item.unit).push(ref);
    }
    for(const [type,rows] of [['entries',file.entries],['sentences',file.sentences],['issues',file.issues || []]]){
      for(const row of rows){
        const key=row?.ref;
        if(!C.valid(key) || !Object.hasOwn(items,key) || !items[key].wire){errors.push('Чужая метка: '+String(key));continue;}
        const {comment,...answer}=row;
        if(received.has(key))received.set(key,{error:'Повтор метки '+key});
        else if(type==='issues')received.set(key,{error:key+': '+(row.reason || 'Не указана причина')});
        else if((type==='sentences')!==(items[key].kind==='sentences'))received.set(key,{error:'Неверный тип '+key});
        else received.set(key,{answer});
      }
    }
    const r=Account.repo;
    for(const [root,dependencies] of groups)for(const refs of units(dependencies,items,received,mode)){
      const unit=mode==='review'?root:refs.find(k=>items[k].kind==='lexemes') ||
        refs.find(k=>items[k].kind==='tasks') || root;
      try{
        const main=items[unit],rows={};
        for(const ref of refs){
          const value=received.get(ref);
          check(value && !value.error,value?.error || 'Нет ответа: '+ref);
          rows[ref]=E.canonical(value.answer);
        }
        if(refs.some(k=>results[k])){
          check(refs.every(k=>results[k]?.result===rows[k]),'Уже применён другой результат');
          report.skipped++;continue;
        }
        const published=await r.readCatalog(lang);
        let catalog=published,submission;
        if(main.submissionId){
          check(mode==='review' && C.valid(main.authorUid) && C.valid(main.submissionId),'Чужая заявка');
          submission=await r.request(r.lang(lang)+'/submissions/'+main.authorUid+'/'+main.submissionId);
          check(submission?.status==='pending' && submission.entityId===main.id && submission.authorUid===main.authorUid,'Заявка изменилась');
          submission={...submission,submissionId:main.submissionId};
          catalog=C.overlay(published,{submission},{});
        }
        const proposed=structuredClone(submission?.proposed || {}),base=structuredClone(submission?.baseVersions || {});
        // Include unchanged dependencies in the optimistic version check,
        // but do not consume their import keys or bump their revisions.
        for(const ref of dependencies){
          if(refs.includes(ref))continue;
          const item=items[ref];
          if(!same(JSON.parse(item.wire),received.get(ref)?.answer))continue;
          const source=catalog[item.kind]?.[item.id];
          check(source?.state!=='archived' && source?.version===item.revision,'Связанная запись изменилась: '+ref);
          (base[item.kind] ||= {})[item.id]=item.revision;
        }
        let changed=false;
        for(const ref of refs){
          const item=items[ref],{kind,id}=item;
          check(['lexemes','tasks','sentences'].includes(kind) && C.valid(id),'Неверный объект описи');
          const source=catalog[kind]?.[id];
          check(source && source.state!=='archived' && source.version===item.revision,'Запись изменилась после выгрузки: '+ref);
          (base[kind] ||= {})[id] ??= published[kind]?.[id]?.version || 0;
          const original=JSON.parse(item.wire),answer=received.get(ref).answer;
          if(lang!=='fr')check(answer.markup===lang.toUpperCase()+'-2','Отсутствует или неверна версия разметки: '+ref);
          delete original.comment;
          for(const link of [...(original.targets || []),...['build','write','rule'].flatMap(k=>original[k]?.links || [])]){
            const dep=items[link.entryRef];
            if(dep?.kind!=='dependency')continue;
            check(published.lexemes?.[dep.id]?.version===dep.revision,'Связанная лексема изменилась');
            (base.lexemes ||= {})[dep.id]=dep.revision;
          }
          const value=apply(original,answer,source,mode,lang,items,catalog,proposed);
          if(kind==='sentences' && !source.text?.trim() && source.nl){
            value.text=answer.text;
            value.context={...value.context,sourceField:'nl'};
            delete value.nl;
          }
          if(!same(original,answer)){
            changed=true;
            (proposed[kind] ||= {})[id]=value;
          }
        }
        for(const id of Object.keys(proposed.sentences || {})) {
          for(const [owner,lex] of Object.entries(catalog.lexemes || {})){
            if(lex.state==='archived' || !Object.values(lex.examples || {}).some(ex=>ex.sentenceId===id))continue;
            check(Object.hasOwn(base.lexemes || {},owner) && refs.some(ref=>items[ref].id===owner),
              'Общая фраза затрагивает запись вне выборки');
          }
          (base.sentences ||= {})[id] ??= published.sentences?.[id]?.version || 0;
        }
        // Validate even a no-op response. A malformed source cannot be
        // acknowledged as a successful no-op just because it was echoed.
        if(lang==='nl')for(const ref of refs){
          const value=received.get(ref).answer;
          if(!value.kind)NlMarkup.parse(value.text);
          else if(value.kind!=='task')NlMarkup.parse(value.word || value.lemma,{rolesOnly:true});
          else if(value.build){
            NlMarkup.parse(getSentencePromptParts(value.build)[0],{rolesOnly:true});
            if(!value.build.sentenceRef)NlMarkup.parse(value.build.answers?.[0],{rolesOnly:true});
          }
        }
        if(!changed && mode!=='review'){report.skipped++;continue;}
        if(!proposed[main.kind]?.[main.id]){
          const {version,state,updatedAt,...primary}=C.content(catalog[main.kind][main.id]);
          (proposed[main.kind] ||= {})[main.id]=primary;
        }
        await CourseEditor.importGroup(lang,main.kind,main.id,proposed,base,{batch:file.batch,rows},submission,main.noteVersion);
        report.updated++;
      }catch(e){errors.push(unit+': '+e.message);}
    }
    return report;
  }
  g.ExchangeImport={run,exercise};
})(window);
