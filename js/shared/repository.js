(function(g) {
  'use strict';
  const C=g.CourseCatalog, A=g.Learning, {check,languages,id}=C;
  const empty = () => ({events:[],notes:{},deviceId:id('D'),sequence:0,local:{},confirmed:{},seen:{}});
  function open(name) {
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open(name,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('records');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
  }
  // The callback must stay synchronous: one serializable transaction across tabs.
  function transact(db,key,fn) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('records',fn?'readwrite':'readonly');
      const store=tx.objectStore('records'), req=store.get(key);
      let result;
      req.onsuccess=()=>{
        try {
          result=req.result;
          if(fn) { result=fn(result);store.put(result,key); }
        } catch(e) {tx.abort();reject(e);}
      };
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error || Error('Сбой IndexedDB'));
    });
  }
  function same(a,b) {
    return a===b || !!a && !!b && typeof a==='object' && typeof b==='object' &&
      Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>Object.hasOwn(b,k) && same(a[k],b[k]));
  }
  const after = rev=>({params:{orderBy:'"rev"',startAt:String(rev+1)}});
  class Repository {
    constructor() {
      this.controller=new AbortController();
      this.catalog={};this.mine={};this.drafts={};this.flags={};this.positions={};this.settings={};
      this.aliases={};this.flagSources={};this.replays={};this.pendingWrites=new Map();
    }
    stop() {
      this.controller.abort();
      this.db?.close();
    }
    async login(email,password) {
      const signal=this.controller.signal;
      this.api=await FirebaseClient.connect(email,password,signal);
      password='';
      this.uid=this.api.uid;
      // Authentication has succeeded. Distinguish RTDB provisioning failures
      // from invalid sign-in credentials without displaying a UID or a token.
      const readAccess=async(path,area)=>{
        try {return await this.api.request(path);}
        catch(e) {
          if([401,403].includes(e.status))
            throw Error('Вход выполнен, но база не разрешила '+area+' (HTTP '+e.status+'). Администратору нужно проверить правила Firebase и настройку группы.');
          throw e;
        }
      };
      this.member=await readAccess('members/'+this.uid,'проверить членство в группе');
      check(this.member?.active,'Доступ к группе закрыт');
      const control=await readAccess('control','прочитать настройки группы');
      check(control?.activeDatasetId || control?.mode==='maintenance','Учебная база ещё не настроена.');
      check(control?.mode==='live','База на обслуживании');
      check(control.schemaVersion===2 && control.minClientVersion<=3,'Обновите приложение');
      this.root='datasets/'+control.activeDatasetId;
      this.user=this.root+'/users/'+this.uid;
      this.learning=this.user+'/learning';
      const meta=await readAccess(this.root+'/meta','открыть учебный набор');
      check(meta?.state==='ready' && meta.schemaVersion===2,'Набор не готов');
      this.name=[FirebaseClient.project.projectId,2,control.activeDatasetId,this.uid].join('|');
      try {
        this.db=await open(this.name);
        await this.update(q=>q);
        check((await transact(this.db,'queue')).deviceId,'Нет записи');
      } catch {throw Error('IndexedDB недоступна. Разрешите локальное хранение для занятий.');}
      signal.throwIfAborted();
      await this.retryWrites();
      await this.refresh();
      g.addEventListener('online',()=>{this.flush();this.retryWrites();},{signal});
      g.addEventListener('offline',()=>this.notify('Нет сети · ответы остаются на устройстве'),{signal});
      this.flush();
      return this;
    }
    async request(path,options) {
      if (options?.method && options.method !== 'GET' &&
          (path===this.root || path.startsWith(this.root+'/languages/') || path.startsWith(this.user+'/exports/') || path.startsWith(this.user+'/drafts/'))) {
        const c=await this.api.request('control');
        check(c?.mode==='live' && c.schemaVersion===2 && this.root==='datasets/'+c.activeDatasetId,
          'Учебный набор изменился или на обслуживании. Обновите данные.');
        check(c.minClientVersion===3,'Редактор требует перехода базы на клиент версии 3.');
      }
      try {return await this.api.request(path,options);}
      catch(e) {
        if(e.expired) this.denied?.();
        if([401,403].includes(e.status)) {
          const member=await this.api.request('members/'+this.uid);
          if(!member?.active) this.denied?.();
          else {
            const c=await this.api.request('control');
            if(c?.mode!=='live' || this.root!=='datasets/'+c.activeDatasetId || c.minClientVersion>3) this.denied?.();
          }
        }
        throw e;
      }
    }
    lang(l) {return this.root+'/languages/'+l;}
    async update(fn) {
      this.controller.signal.throwIfAborted();
      this.queue=await transact(this.db,'queue',old=>fn(old || empty()));
      this.controller.signal.throwIfAborted();
    }
    notify(message='') { this.onstatus?.(message || (this.unresolved?.size ? "Есть конфликт FSRS. Обновите данные для выбора." : this.writeError),this.queue?.events.length || 0,this.queue?.lastSync); }
    async readCatalog(lang) {
      const path=this.lang(lang)+'/catalog', key='catalog/'+lang;
      let cached=await transact(this.db,key);
      for(let attempt=0;attempt<5;attempt++) {
        const head=await this.request(path+'/head');
        check(Number.isInteger(head?.rev),'Нет ревизии каталога');
        if(cached?.head.rev===head.rev) return cached;
        if(cached && cached.head.rev<head.rev) {
          const log=await this.request(path+'/changes',after(cached.head.rev));
          const changes=Object.values(log || {}).sort((a,b)=>a.rev-b.rev);
          if(changes.length!==head.rev-cached.head.rev || changes.some((v,i)=>v.rev!==cached.head.rev+i+1)) {
            cached=null;continue;
          }
          for(const change of changes) for(const [kind,ids] of Object.entries(change.paths)) {
            check(['lexemes','tasks','sentences','lessons','aliases'].includes(kind),'Неизвестный тип');
            for(const k of Object.keys(ids)) {
              check(C.valid(k),'Неверный ID');
              (cached[kind] ||= {})[k]=await this.request(path+'/'+kind+'/'+k);
            }
          }
        } else {
          cached={};
          await Promise.all(['lexemes','tasks','sentences','lessons','aliases'].map(async kind=>{
            cached[kind]=await this.request(path+'/'+kind) || {};
          }));
        }
        if((await this.request(path+'/head')).rev!==head.rev) {cached=null;continue;}
        cached.head=head;
        await transact(this.db,key,()=>cached);
        return cached;
      }
      throw Error('Каталог меняется, обновите ещё раз');
    }
    async refresh() {
      const [flags,settings,positions,drafts,entries]=await Promise.all([
        ...['flags','settings','positions/nl','drafts'].map(p=>this.request(this.user+'/'+p)),
        Promise.all(languages.map(async lang=>Promise.all([lang,this.readCatalog(lang),this.request(this.lang(lang)+'/submissions/'+this.uid)])))
      ]);
      this.flags=flags || {};this.settings=settings || {};this.positions=positions || {};this.drafts=drafts || {};
      for(const [lang,catalog,mine] of entries) {
        this.catalog[lang]=catalog;this.mine[lang]=mine || {};
        const aliases=this.aliases[lang]={...catalog.aliases?.targets};
        const redirects={...catalog.aliases?.lexemes,...catalog.aliases?.tasks};
        for(const entry of Object.values(mine || {})) if(entry.status==='duplicate' && !catalog[entry.kind]?.[entry.entityId]) {
          Object.assign(aliases,entry.decision.mapping?.targets);
          redirects[entry.entityId]=entry.decision.mapping.toId;
        }
        const flags=this.flags[lang] ||= {},sources=this.flagSources[lang]={};
        for(const k of Object.keys(redirects)) (sources[A.resolve(redirects,k)] ||= []).push(k);
        for(const [main,keys] of Object.entries(sources)) {
          const flag=flags[main];
          if(keys.some(k=>!flag?.merged?.[k] && flags[k]?.value)) flags[main]={...flag,value:true};
        }
      }
      await this.syncBase();
      this.notify();
    }
    async syncBase() {
      let synced=false;
      for(let i=0;i<5;i++) {
        const q=await transact(this.db,'queue');
        const head=await this.request(this.learning+'/head'),rev=head?.rev || 0;
        if(q.batch && await this.received(q.batch)) {await this.ack(q.batch);continue;}
        if(q.rev===rev && q.stats) { this.queue=q;synced=true;break; }
        // Confirmed counters share the progress revision. Older caches lack counters.
        const from=q.stats?q.rev:0;
        const [batches,...data]=await Promise.all([
          rev>from ? this.request(this.learning+'/batches',after(from)) : null,
          ...languages.map(lang=>q.rev===rev?null:this.request(this.learning+'/progress/'+lang,q.rev==null?{}:after(q.rev)))
        ]);
        if(((await this.request(this.learning+'/head'))?.rev || 0)!==rev) continue;
        await this.update(current=>{
          if(current.rev!==q.rev || !!current.stats!==!!q.stats) return current;
          current.stats ||= {};
          for(const batch of Object.values(batches || {})) A.countAnswers(current.stats,Object.values(batch.answers));
          languages.forEach((lang,j)=>Object.assign(current.confirmed[lang] ||= {},data[j]));
          current.rev=rev;
          return current;
        });
        if(this.queue.rev===rev) {synced=true;break;}
      }
      check(synced,'Не удалось сверить прогресс');
      await this.reconcileAliases();
      await this.update(q=>this.rebase(q));
    }
    rebase(q) {
      for(const lang of languages) {
        const base=q.confirmed[lang] || {};
        const pending=q.events.filter(e=>e.lang===lang);
        const rev=this.catalog[lang].head.rev;
        q.local[lang]={...base,...A.project(base,pending,this.aliases[lang],rev)};
        for(const [key,h] of Object.entries(this.replays[lang] || {})) {
          const value=A.project(h.base,[...h.events,...pending],this.aliases[lang],rev)[key];
          if(value)q.local[lang][key]=value;
        }
      }
      return q;
    }
    async history(lang,key) {
      const map=this.aliases[lang];
      const keys=[key,...Object.keys(map).filter(k=>A.resolve(map,k)===key)];
      const events=[],seeds=[],cache=new Map();
      for(const k of keys) {
        const seed=await this.request(this.learning+'/seeds/'+lang+'/'+k);
        if(seed)seeds.push({key:k,value:seed});
        const refs=await this.request(this.learning+'/byTarget/'+lang+'/'+k);
        for(const {batchId,slot} of Object.values(refs || {})) {
          if(!cache.has(batchId)) cache.set(batchId,await this.request(this.learning+'/batches/'+batchId));
          events.push(cache.get(batchId).answers[slot]);
        }
      }
      let selected;
      try { selected=A.seed(seeds.map(s=>s.value)); }
      catch(e) {
        const choices=JSON.parse(this.settings.seedChoices?.value || '{}');
        const name=lang+'/'+key;
        const top=seeds.sort((a,b)=>(b.value.lastReview||0)-(a.value.lastReview||0) || b.value.reps-a.value.reps);
        const tied=top.filter(s=>s.value.lastReview===top[0].value.lastReview && s.value.reps===top[0].value.reps);
        const match=tied.find(s=>s.key===choices[name]);
        if(match)selected=match.value;
        else {
          const answer=prompt(e.message+' · '+name+'\n'+tied.map((s,i)=>(i+1)+': '+JSON.stringify(s.value)).join('\n'));
          const choice=tied[Number(answer)-1];
          if(!choice) {this.unresolved.add(name);return null;}
          await this.setting('seedChoices',{...choices,[name]:choice.key});
          selected=choice.value;
        }
      }
      return {base:{[key]:selected},events};
    }
    async reconcileAliases() {
      this.unresolved=new Set();
      this.dirtyAliases={};
      for(const lang of languages) {
        const aliases=this.aliases[lang],rev=this.catalog[lang].head.rev;
        const replay=this.replays[lang]={},dirty=this.dirtyAliases[lang]=new Set();
        const prior=await transact(this.db,'aliases/'+lang);
        const unchanged=prior?.rev===this.queue.rev && same(prior.aliases,aliases) && prior.choices===this.settings.seedChoices?.value;
        const saved={rev:this.queue.rev,aliases,choices:this.settings.seedChoices?.value,history:{}};
        const keys=new Set(Object.keys(aliases).map(k=>A.resolve(aliases,k)));
        for(const event of this.queue.events.filter(e=>e.lang===lang))for(const source of Object.keys(event.effects)) {
          const key=A.resolve(aliases,source),old=this.queue.confirmed[lang]?.[key];
          if(old?.lastEventId && A.compare(event,{occurredAt:old.lastReview,eventId:old.lastEventId})<0)keys.add(key);
        }
        for(const key of keys) {
          const h=unchanged && prior.history[key] || await this.history(lang,key);
          if(!h)continue;
          saved.history[key]=replay[key]=h;
          const value=A.project(h.base,h.events,aliases,rev)[key] || h.base[key];
          const before=this.queue.confirmed[lang]?.[key];
          if(value?.lastEventId && h.events.some(e=>!e.effects[key]) &&
             (!before || before.lastEventId!==value.lastEventId || before.reps!==value.reps || before.due!==value.due || before.aliasRev!==rev))dirty.add(key);
          if(value) await this.update(q=>{
            (q.confirmed[lang] ||= {})[key]=value;
            return q;
          });
        }
        if(keys.size)await transact(this.db,'aliases/'+lang,()=>saved);
      }
    }
    view(lang,options={}) {
      // Before client 3 the owner's imported lessons were stored as drafts.
      // Keep that private library usable without exposing it in the catalog.
      const published=this.catalog[lang];
      const drafts=Object.fromEntries(Object.entries(this.drafts[lang] || {}).filter(([key,d])=>{
        if(!d.privatePractice)return options.editor;
        return !published[d.kind]?.[key];
      }));
      const catalog=C.overlay(published,drafts,this.mine[lang]);
      return C.views(catalog,lang,{flags:this.flags[lang],positions:this.positions,progress:this.queue.local[lang],...options});
    }
    // Commit the intent before going online. Only remove the exact confirmed intent.
    async deliver(path,intent,interactive) {
      const url=this.user+'/'+path;
      let {data,etag}=await this.request(url,{version:true});
      const local=intent.body;
      if(!same(data,local)) {
        if(!etag || (data?.version || 0)!==local.version-1) {
          const message='Конфликт версий: '+path+'. Локальная копия сохранена.';
          check(interactive && etag && confirm(message+'\nСервер: '+JSON.stringify(data)+'\nЛокально: '+JSON.stringify(local)+
            '\nПрименить локальные изменения поверх новой версии?'),message);
          local.version=(data?.version || 0)+1;
          local.updatedAt=Date.now();
          await transact(this.db,'outbox',box=>{
            check(box[path]?.id===intent.id,'Запись изменилась в другой вкладке');
            box[path]=intent;
            return box;
          });
        }
        try {await this.request(url,{method:'PUT',body:local,etag});}
        catch(e) {
          if(e.status===412)throw Error('Конфликт версий. Копия сохранена. Повторите сохранение вручную, чтобы сравнить версии.');
          throw e;
        }
      }
      await transact(this.db,'outbox',box=>{
        if(box?.[path]?.id===intent.id)delete box[path];
        return box || {};
      });
      return local;
    }
    async retryWrites(interactive=false) {
      this.writeError='';
      const box=await transact(this.db,'outbox') || {};
      for(const [path,intent] of Object.entries(box)) {
        if(this.pendingWrites.has(path))continue;
        try {
          const body=await this.deliver(path,intent,interactive);
          const parts=path.split('/'),key=parts.pop();
          if(parts[0]==='positions')parts.pop();
          const map=parts.reduce((obj,k)=>obj[k] ||= {},this);
          map[key]=body;
        } catch(e) {this.writeError=e.message;}
      }
      this.notify();
    }
    save(path,fields,old) {
      const previous=this.pendingWrites.get(path);
      const task=(previous || Promise.resolve(old)).then(async expected=>{
        const intent={id:id('W'),body:{...fields,version:(expected?.version || 0)+1,updatedAt:Date.now()}};
        await transact(this.db,'outbox',box=>{
          box ||= {};
          check(!box[path],'Есть неотправленная версия. Повторите сохранение вручную, чтобы сравнить версии.');
          box[path]=intent;
          return box;
        });
        return this.deliver(path,intent,true);
      }).catch(e=>{
        this.writeError=e.message;
        this.notify();
        throw e;
      }).finally(()=>{if(this.pendingWrites.get(path)===task)this.pendingWrites.delete(path);});
      this.pendingWrites.set(path,task);
      return task;
    }
    async flag(lang,key,value) {
      const map=this.flags[lang] ||= {};
      const merged=Object.fromEntries((this.flagSources[lang]?.[key] || []).map(k=>[k,true]));
      map[key]=await this.save('flags/'+lang+'/'+key,C.compact({value,merged}),map[key]);
    }
    async setting(key,value) {
      const json=JSON.stringify(value);
      if(this.settings[key]?.value===json && !this.pendingWrites.has('settings/'+key)) return;
      this.settings[key]=await this.save('settings/'+key,{value:json},this.settings[key]);
    }
    async position(track,lessonId) {
      this.positions[track]=await this.save('positions/nl/'+track,lessonId?{lessonId}:{started:false},this.positions[track]);
    }
    async record(event,note=false) {
      let accepted=false;
      await this.update(q=>{
        if(note || q.seen[event.presentationId]) {
          if(note) q.notes[id('N')]={presentationId:event.presentationId,occurredAt:event.occurredAt,correct:Object.values(event.effects).every(f=>f.correct)};
          return q;
        }
        for(const key of Object.keys(event.effects))
          check(!this.unresolved?.has(event.lang+'/'+A.resolve(this.aliases[event.lang],key)),'Сначала выберите исходный профиль FSRS');
        accepted=true;
        q.seen[event.presentationId]=++q.sequence;
        q.events.push(event);
        const lang=event.lang;
        Object.assign(q.local[lang],A.project(q.local[lang],[event],this.aliases[lang],this.catalog[lang].head.rev));
        return q;
      });
      this.notify();
      if(this.queue.events.length>=20) this.flush();
      return accepted;
    }
    async received(batch) {
      const existing=await this.request(this.learning+'/batches/'+batch.batchId);
      if(!existing) return false;
      const {batchId,...record}=batch;
      check(same(existing,{...record,rev:existing.rev}),'Содержимое пакета не совпадает');
      return true;
    }
    async ack(batch,patch) {
      await this.update(q=>{
        if(q.batch?.batchId!==batch.batchId) return q;
        for(const event of Object.values(batch.answers)) {
          for(const [key,h] of Object.entries(this.replays[event.lang] || {}))
            if(Object.keys(event.effects).some(k=>A.resolve(this.aliases[event.lang],k)===key)) h.events.push(event);
        }
        q.events.splice(0,20);
        delete q.batch;
        q.lastSync=Date.now();
        if(patch && patch.head.rev===q.rev+1) {
          A.countAnswers(q.stats,Object.values(batch.answers));
          q.rev=patch.head.rev;
          for(const [path,v] of Object.entries(patch)) if(path.startsWith('progress/')) {
            const [,lang,k]=path.split('/');
            q.confirmed[lang][k]=v;
          }
        }
        return this.rebase(q);
      });
    }
    async changes(batch) {
      const changes={};
      for(const lang of languages) {
        const events=Object.values(batch.answers).filter(e=>e.lang===lang);
        const base=this.queue.confirmed[lang],aliases=this.aliases[lang],rev=this.catalog[lang].head.rev;
        const values=changes[lang]=A.project(base,events,aliases,rev);
        for(const key of this.dirtyAliases[lang])if(!values[key])values[key]=base[key];
        for(const key of Object.keys(values)) {
          check(!this.unresolved?.has(lang+'/'+key),'Нужен выбор начального состояния FSRS');
          const old=base[key];
          if(old?.lastEventId && events.some(e=>Object.keys(e.effects).some(k=>A.resolve(aliases,k)===key) &&
            A.compare(e,{occurredAt:old.lastReview,eventId:old.lastEventId})<0)) {
            const h=this.replays[lang]?.[key] || await this.history(lang,key);
            check(h,'Нужен выбор начального состояния FSRS');
            values[key]=A.project(h.base,[...h.events,...events],aliases,rev)[key];
          }
        }
      }
      return changes;
    }
    async send() {
      let conflicts=0;
      while(true) {
        let retry=false;
        await this.update(q=>{retry=!!q.batch;A.reserve(q);return q;});
        const batch=this.queue.batch;
        if(!batch) break;
        if(retry && await this.received(batch)) {
          await this.ack(batch);await this.syncBase();continue;
        }
        const rev=this.queue.rev;
        const patch=A.patch(batch,rev+1,await this.changes(batch));
        try {
          await this.request(this.learning,{method:'PATCH',body:patch});
          await this.ack(batch,patch);
          for(const lang of languages)this.dirtyAliases[lang].clear();
          conflicts=0;
        } catch(e) {
          if(![401,403,412].includes(e.status) || ++conflicts>3) throw e;
          await this.syncBase();
          if(this.queue.rev===rev) throw e;
        }
      }
      this.notify();
    }
    flush() {
      if(this.sending) return this.sending;
      const run=()=>this.send();
      this.sending=(navigator.locks?navigator.locks.request(this.name,run):run())
        .catch(e=>{if(!this.controller.signal.aborted)this.notify(e.message);})
        .finally(()=>{this.sending=null;});
      return this.sending;
    }
    async clearCache() {
      check(!Object.keys(await transact(this.db,'outbox') || {}).length && !this.pendingWrites.size,'Остались неотправленные изменения');
      await this.update(q=>{
        check(!q.events.length && !q.batch && !Object.keys(q.notes).length,'Остались неотправленные данные');
        return {...empty(),deviceId:q.deviceId};
      });
      for(const lang of languages)for(const kind of ['catalog','aliases'])await transact(this.db,kind+'/'+lang,()=>null);
    }
  }
  g.CourseRepository=Repository;
})(window);
