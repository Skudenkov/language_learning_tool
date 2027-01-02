import { expect, it, vi } from 'vitest';
import { classic } from './classic.js';

const libs=['shared/shared','shared/nl-markup','shared/fsrs','shared/catalog','shared/learning'];

it('keeps defaults safe without storage, markup or explicit review time',()=>{
  const a=classic(libs);
  const u=a.LanguageLearningShared;
  expect(u.readStorage('missing')).toBeNull();
  expect(u.parseJson('{')).toBeNull();
  expect(u.writeStorage('test',{})).toBe(false);
  expect(u.stripSpeechMarkers(null)).toBe('');
  const now=Date.now();
  const review=new a.FSRS6SchedulerShared().review(a.createFsrsContourState(),3);
  expect(review.lastReview).toBeGreaterThanOrEqual(now);
  expect(a.Learning.compare({occurredAt:1,eventId:'same'},{occurredAt:1,eventId:'same'})).toBe(0);
  const N=a.NlMarkup;
  expect(N.normalizeAnswer(null)).toBe('');
  const segments=N.parse('[target:kat]');
  expect(N.exercise(segments).maskedText).toBe('kat');
  expect(N.preview(segments)).toContain('nl-goal');
  expect(()=>N.exercise(segments,1)).toThrow('нет такого варианта');
  const link={group:1,entryRef:'L',senseRef:'S'};
  for(const [targets,reason] of [[[],'нет связи'],[[link,link],'повторная связь']])
    expect(()=>N.parseRecord({markup:'NL-2',text:'[target:kat]',targets})).toThrow(reason);
  expect(()=>N.read({toString(){throw Error('broken value');}})).toThrow('broken value');
});

it('refreshes concurrent credentials once and retries a rejected read only once',async()=>{
  const response=(status,data)=>({status,ok:status===200,json:async()=>data});
  const signed={localId:'alice',idToken:'old',refreshToken:'renew',expiresIn:1};
  const renewed={user_id:'alice',id_token:'new',refresh_token:'next',expires_in:3600};
  const fetch=vi.fn().mockResolvedValueOnce(response(200,signed)).mockResolvedValueOnce(response(200,renewed))
    .mockResolvedValue(response(200,'ok'));
  const a=classic(['shared/firebase-client'],{fetch,URLSearchParams});
  const session=await a.FirebaseClient.connect('user','test',new AbortController().signal);
  expect(await Promise.all([session.request('one'),session.request('two')])).toEqual(['ok','ok']);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(fetch.mock.calls.slice(-2).every(([url])=>url.endsWith('auth=new'))).toBe(true);
  fetch.mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(200,{...renewed,id_token:'last'}))
    .mockResolvedValueOnce(response(401));
  await expect(session.request('one')).rejects.toMatchObject({status:401});
  expect(fetch.mock.calls.at(-1)[0]).toContain('auth=last');
  for(const [code,body] of [[403,{}],[200,{}],[200,{...renewed,user_id:'bob'}]]) {
    fetch.mockResolvedValueOnce(response(401)).mockResolvedValueOnce(response(code,body));
    await expect(session.request('private')).rejects.toMatchObject({expired:true});
  }
});

it('a superseded login cannot sign out the newer account; cache and retry errors remain visible', async()=>{
  const nodes=Object.fromEntries(['mu-status','mu-clear','mu-retry','mu-logout','auth-form'].map(id=>[id,{}]));
  const dialog={style:{},showModal:vi.fn()};
  const document={getElementById:id=>nodes[id],body:{append:vi.fn(),replaceChildren:vi.fn()},createElement:()=>dialog};
  class Repo {
    login(uid){this.uid=uid;}
    stop(){} notify(){}
    async retryWrites(){throw Error('offline');}
    async clearCache(){throw Error('pending');}
  }
  const {Account}=classic(['shared/account'],{document,navigator:{onLine:false},CourseRepository:Repo,location:{reload:vi.fn()}});
  Account.gate(()=>{});
  const preventDefault=vi.fn();
  dialog.oncancel({preventDefault});
  expect(preventDefault).toHaveBeenCalledOnce();
  const first=Account.login('old');
  const second=Account.login('new');
  await expect(first).rejects.toThrow('Сессия изменена');
  expect(Account.repo).toBe(await second);
  Account.mount({querySelector:()=>nodes['mu-status']});
  Account.status();
  expect(nodes['mu-status'].textContent).toContain('Нет сети');
  await nodes['mu-retry'].onclick();
  expect(nodes['mu-status'].textContent).toContain('offline');
  await nodes['mu-clear'].onclick();
  expect(nodes['mu-status'].textContent).toContain('pending');
  Account.logout();
  expect(Account.repo).toBeNull();
});

it('note retry reconciles a lost PUT response without dropping edits or overwriting another moderator',async()=>{
  const element=()=>({children:[],append(...items){this.children.push(...items);},setAttribute(){}});
  const repo={uid:'alice',lang:l=>l,request:vi.fn()};
  const {ReviewNotes}=classic([...libs,'shared/review-notes'],{Account:{repo},document:{createElement:element},Workbench:{updateBulk:vi.fn()}});
  const row={entry:{kind:'lexemes',entityId:'cat'},lang:'en'};
  ReviewNotes.attach(row,{});
  const [field,status,retry]=row.noteField.children;
  let stored;
  const attempt=(patch,code)=>{
    repo.request.mockResolvedValueOnce({data:null,etag:'one'}).mockImplementationOnce(async(_,opts)=>{
      stored={...opts.body,...patch};throw Object.assign(Error('offline'),{status:code});
    }).mockImplementationOnce(async()=>stored);
  };
  field.value='recheck';field.oninput();
  attempt({version:2},412);
  expect(await ReviewNotes.flush()).toEqual({attempted:1,failed:1});
  expect(status.textContent).toContain('изменена');
  expect(await ReviewNotes.flush()).toEqual({attempted:0,failed:1});
  for(const change of [{updatedAt:0},{moderatorUid:'bob'},{text:'other'}]){
    attempt(change,500);
    await retry.onclick();
    expect(status.textContent).toBe('offline');
  }
  attempt({},500);
  expect(await ReviewNotes.flush(true)).toEqual({attempted:1,failed:0});
  expect(row.note).toMatchObject({text:'recheck',version:1});
  expect(retry.hidden).toBe(true);
});

function repository(extra={}) {
  const events=new EventTarget();
  const request=vi.fn(async path=>({
    'members/u':{active:true},control:{mode:'live',schemaVersion:2,minClientVersion:3,activeDatasetId:'ds'},
    'datasets/ds/meta':{state:'ready',schemaVersion:2}
  })[path]);
  const a=classic([...libs,'shared/repository'],{navigator:{},AbortController,addEventListener:events.addEventListener.bind(events),
    FirebaseClient:{connect:async()=>({uid:'u',request}),project:{projectId:'demo'}},...extra});
  const repo=new a.CourseRepository();
  repo.api={request};
  for(const lang of a.CourseCatalog.languages){
    repo.catalog[lang]={head:{rev:1}};repo.aliases[lang]={};repo.replays[lang]={};
  }
  repo.unresolved=new Set();
  return {a,repo,request,events};
}

// Simulate the asynchronous IDB request and transaction boundaries. Values cross
// the same structured-clone boundary as in a browser.
function storage(records={},abort=false) {
  const db={transaction(){
    const tx={objectStore:()=>({
      get(key){
        const req={result:structuredClone(records[key])};
        queueMicrotask(()=>{if(abort)tx.onabort();else {req.onsuccess();tx.oncomplete();}});
        return req;
      },
      put(value,key){records[key]=structuredClone(value);}
    })};
    return tx;
  }};
  return {db,open(){
    const req={result:db};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }};
}

it('login distinguishes provisioning, missing local storage and aborted transactions',async()=>{
  for(const indexedDB of [{open(){const req={};queueMicrotask(()=>req.onerror());return req;}},storage({},true)]) {
    const {repo}=repository({indexedDB});
    await expect(repo.login('u','mock')).rejects.toThrow('IndexedDB недоступна');
  }
  const {repo,request}=repository();
  request.mockRejectedValueOnce(Error('network'));
  await expect(repo.login('u','mock')).rejects.toThrow('network');
  request.mockResolvedValueOnce({active:true}).mockResolvedValueOnce({mode:'maintenance'});
  await expect(repo.login('u','mock')).rejects.toThrow('обслуживании');
  repo.denied=vi.fn();
  request.mockRejectedValueOnce({expired:true});
  await expect(repo.request('private')).rejects.toMatchObject({expired:true});
  request.mockRejectedValueOnce({status:403}).mockResolvedValueOnce({active:true}).mockResolvedValueOnce({mode:'maintenance'});
  await expect(repo.request('private')).rejects.toMatchObject({status:403});
  expect(repo.denied).toHaveBeenCalledTimes(2);
});

it('reconnect retries pending writes, and stop detaches both network listeners',async()=>{
  const {repo,events}=repository({indexedDB:storage()});
  repo.refresh=vi.fn();repo.retryWrites=vi.fn();repo.flush=vi.fn();repo.onstatus=vi.fn();
  await repo.login('u','mock');
  events.dispatchEvent(new Event('offline'));
  expect(repo.onstatus.mock.calls[0][0]).toContain('Нет сети');
  events.dispatchEvent(new Event('online'));
  expect(repo.retryWrites).toHaveBeenCalledTimes(2);
  expect(repo.flush).toHaveBeenCalledTimes(2);
  repo.db.close=vi.fn();repo.stop();
  events.dispatchEvent(new Event('online'));
  expect(repo.flush).toHaveBeenCalledTimes(2);
});

it('resolves tied alias seeds explicitly, remembers the selected source and caches history by revision',async()=>{
  const prompt=vi.fn().mockReturnValueOnce(null).mockReturnValueOnce('2');
  const {repo}=repository({prompt});
  const records={};
  repo.db=storage(records).db;
  await repo.update(q=>({...q,rev:1}));
  repo.aliases.en={old:'new',older:'new'};
  const seeds={new:{reps:2,due:3},old:{reps:2,due:6},older:{reps:1,due:10,lastReview:0}};
  repo.request=vi.fn(async path=>path.includes('/seeds/')?seeds[path.split('/').at(-1)]:null);
  repo.setting=async(key,value)=>repo.settings[key]={value:JSON.stringify(value)};
  repo.onstatus=vi.fn();
  await repo.reconcileAliases();repo.notify();
  expect(repo.unresolved.has('en/new')).toBe(true);
  expect(repo.onstatus.mock.calls[0][0]).toContain('конфликт FSRS');
  await repo.reconcileAliases();
  expect(repo.queue.confirmed.en.new.due).toBe(6);
  expect(JSON.parse(repo.settings.seedChoices.value)).toEqual({'en/new':'old'});
  await repo.reconcileAliases();
  repo.request.mockClear();
  await repo.reconcileAliases();
  expect(repo.request).not.toHaveBeenCalled();
  expect(prompt).toHaveBeenCalledTimes(2);
});

it('manual outbox recovery skips busy paths, preserves newer intents and handles conditional writes',async()=>{
  const records={outbox:{}};
  const {repo}=repository({confirm:()=>true});
  repo.db=storage(records).db;
  const path='positions/nl/Mond', intent={id:'a',body:{version:2,lessonId:'M21_02'}};
  records.outbox[path]=intent;
  repo.pendingWrites.set(path,true);
  await repo.retryWrites();
  expect(repo.api.request).not.toHaveBeenCalled();
  repo.pendingWrites.clear();
  repo.request=vi.fn().mockResolvedValueOnce({data:null,etag:'a'}).mockRejectedValueOnce({status:412});
  await repo.retryWrites(true);
  expect(repo.writeError).toContain('Конфликт версий');
  expect(records.outbox[path].body.version).toBe(1);
  repo.request.mockResolvedValueOnce({data:records.outbox[path].body});
  await repo.retryWrites();
  expect(repo.positions.Mond.lessonId).toBe('M21_02');
  expect(records.outbox).toEqual({});
  records.outbox[path]={id:'newer'};
  repo.request.mockResolvedValueOnce({data:intent.body});
  await repo.deliver(path,intent);
  expect(records.outbox[path].id).toBe('newer');
  repo.save=vi.fn(async(_,body)=>body);
  await repo.position('Mond','');
  expect(repo.positions.Mond).toEqual({started:false});
});

it('restarts catalog and learning reads on revision changes instead of caching a torn snapshot',async()=>{
  const {repo}=repository();
  const records={};
  repo.db=storage(records).db;
  await repo.update(q=>q);
  let head=0;
  repo.request=vi.fn(async path=>path.endsWith('/head')?{rev:++head}:null);
  await expect(repo.readCatalog('nl')).rejects.toThrow('Каталог меняется');
  expect(records['catalog/nl']).toBeUndefined();
  await expect(repo.syncBase()).rejects.toThrow('сверить прогресс');
  expect(records.queue.rev).toBeUndefined();
  repo.request=async path=>path.endsWith('/head')?{rev:0}:null;
  await repo.syncBase();
  expect(repo.queue.stats).toEqual({});
});

it('notes accompany the next full batch without an extra attempt; stale acknowledgements cannot clear it',async()=>{
  const {repo,a}=repository();
  repo.db=storage().db;
  await repo.update(q=>q);
  const event={presentationId:'p',occurredAt:10,lang:'nl',effects:{k:{correct:true,rating:3}}};
  await repo.record(event,true);
  expect(repo.queue.events).toEqual([]);
  const events=Array.from({length:20},(_,i)=>({...event,eventId:'e'+i}));
  await repo.update(q=>{q.events=events;a.Learning.reserve(q);return q;});
  const batch=repo.queue.batch;
  expect(Object.values(batch.notes)).toEqual([{presentationId:'p',occurredAt:10,correct:true}]);
  await repo.ack({batchId:'other'});
  expect(repo.queue.events).toHaveLength(20);
  repo.replays.nl={unrelated:{base:{},events:[]}};
  await repo.ack(batch);
  expect(repo.queue.events).toEqual([]);
  expect(repo.replays.nl.unrelated.events).toEqual([]);
  expect(a.Learning.patch(batch,1,{}).head.rev).toBe(1);
});

it('falls back to a full catalog snapshot when a revision is missing, then follows duplicate redirects for flags',async()=>{
  const {repo}=repository();
  const records={'catalog/en':{head:{rev:1},lexemes:{stale:{}}}};
  repo.db=storage(records).db;
  repo.uid='u';repo.user='users/u';
  repo.request=vi.fn(async path=>{
    if(path.endsWith('/head'))return {rev:3};
    if(path.endsWith('/lexemes'))return {main:{state:'active'}};
    if(path.endsWith('/flags'))return {en:{copy:{value:true}}};
    if(path.endsWith('/en/submissions/u'))return {Q:{kind:'lexemes',status:'duplicate',entityId:'copy',
      decision:{mapping:{toId:'main',targets:{old:'new'}}}}};
    return null;
  });
  repo.syncBase=vi.fn();
  await repo.refresh();
  expect(repo.catalog.en.lexemes).toEqual({main:{state:'active'}});
  expect(repo.aliases.en.old).toBe('new');
  expect(repo.flags.en.main.value).toBe(true);
  expect(repo.flagSources.en.main).toEqual(['copy']);
  expect(repo.request.mock.calls.some(([path])=>path.endsWith('/catalog/changes'))).toBe(true);
});

it('serializes flush requests and reports a conflict without losing the reserved batch',async()=>{
  const {repo}=repository();
  repo.db=storage().db;
  await repo.update(q=>({...q,rev:1,events:Array.from({length:20},(_,i)=>({
    eventId:'E'+i,presentationId:'P'+i,occurredAt:i,lang:'nl',effects:{k:{rating:3,correct:true}}
  }))}));
  repo.onstatus=vi.fn();
  repo.changes=vi.fn(async()=>({}));
  repo.request=vi.fn().mockRejectedValue(Object.assign(Error('conflict'),{status:412}));
  repo.syncBase=vi.fn();
  const first=repo.flush();
  expect(repo.flush()).toBe(first);
  await first;
  expect(repo.syncBase).toHaveBeenCalledOnce();
  expect(repo.onstatus.mock.calls.at(-1)[0]).toBe('conflict');
  expect(Object.keys(repo.queue.batch.answers)).toHaveLength(20);
  expect(repo.sending).toBeNull();
});
