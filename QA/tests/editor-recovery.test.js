import { expect, it, vi } from 'vitest';
import { classic } from './classic.js';

const meta={lang:'en',kind:'vocab'};
const restoreId={ownerUid:'alice',projectId:'demo',datasetId:'example',importId:'local'};
function editor() {
  const repository={uid:'alice',root:'datasets/example',lang:l=>l,member:{role:'member'},
    mine:{en:{},nl:{},fr:{}},drafts:{en:{},nl:{},fr:{}},catalog:{en:{},nl:{},fr:{}},
    settings:{},learning:'learning',queue:{events:[]},setting:vi.fn(),record:vi.fn(),request:vi.fn(),
    save:vi.fn(async(path,value,old)=>({...value,version:(old?.version || 0)+1}))};
  const globals={Account:{repo:repository},FirebaseClient:{project:{projectId:'demo'}},prompt:vi.fn(),confirm:vi.fn(()=>true),
    Workbench:{status:vi.fn()},pullAllFromFirebase:vi.fn()};
  const app=classic(['shared/shared','shared/nl-markup','shared/catalog','shared/review','shared/editor'],globals);
  const c=app.CourseCatalog, r=repository;
  const en=r.catalog.en=c.proposal({id:'cat',word:'cat',ru:['кот','кошка']},'vocab','en',{});
  Object.assign(en.lexemes.cat,{version:1,state:'active'});
  r.view=(lang,opts)=>c.views(r.catalog[lang],lang,opts);
  return {...globals,r,en,editor:app.CourseEditor,cat:r.view('en').vocab[0]};
}

it('asks for a meaningful difference before saving a homonym, but never exposes internal IDs in the prompt',async()=>{
  const {editor:e,r,en,prompt}=editor();
  expect(e.candidates(en,' Cat ',null,true).map(s=>s.trim())).toEqual(['cat · cat · other · кот / кошка']);
  expect(e.candidates(en,'cat','cat')).toEqual([]);
  const draft=()=>e.draft(meta,{word:'cat',ru:'катализатор'},null,'manualDraft');
  prompt.mockReturnValueOnce(null).mockReturnValueOnce('термин');
  await expect(draft()).rejects.toThrow('отменено');
  expect(r.save).not.toHaveBeenCalled();
  const id=await draft();
  expect(prompt.mock.calls[0][0]).toContain('cat — кот / кошка');
  expect(r.drafts.en[id].origin).toBe('manualDraft: термин');
  expect(e.pendingDrafts().ready).toHaveLength(1);
});

it('recovers a lost PUT acknowledgement only for the same draft revision and preserves the resubmission ID',async()=>{
  const {editor:e,r,cat,Workbench}=editor();
  r.mine.en.prev={entityId:'cat',status:'changes',draftVersion:0,createdAt:1,proposed:{}};
  await e.draft(meta,{word:'cat',ru:'котик'},cat,'manualDraft');
  const {ready}=e.pendingDrafts();
  expect(ready[0].entry.previousId).toBe('prev');
  for(const saved of [null,{entityId:'other'},{entityId:'cat',draftVersion:2}]){
    r.request.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce(saved);
    expect(await e.sendDrafts(ready)).toMatchObject({sent:0,errors:[expect.stringContaining('lost')]});
  }
  r.request.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce({entityId:'cat',draftVersion:1,status:'pending',createdAt:2});
  await e.bulkSend(ready);
  expect(Workbench.status).toHaveBeenCalledWith('Отправлено на ревью: 1 · Ошибок: 0');
  expect(r.mine.en.Q_cat_1.status).toBe('pending');
  expect(e.pendingDrafts().ready).toEqual([]);
});

it('restores whitelisted preferences and unsent events, collapsing duplicate skills to the lowest grade',async()=>{
  const {editor:e,r,cat}=editor();
  const skill=cat.targets.recognition;
  const event={lang:'en',entityId:'cat',entityVersion:1,schedulerVersion:1,occurredAt:12,requestRetention:.9,
    mode:'spelling',sessionKind:'normal',effects:{a:{rating:3,correct:true},b:{rating:1,correct:false},c:{rating:4,correct:true}}};
  const events=['sent','queued','local'].map(id=>({...event,eventId:id,presentationId:'p-'+id}));
  const input={...restoreId,targets:{en:{a:skill,b:skill,c:skill}},events,
    settings:{palette:true,trainer:{lang:'en',mode:'abc',password:'private',category:{}},
      columns:[{id:'one',visible:1,label:3,secret:'ignored'}]},
    edits:[{tab:'words',entityId:'cat',senseId:cat.senseId,row:{word:'cat',ru:'котик'}},
      {tab:'words',entityId:'dog',row:{word:'dog',ru:'пёс'}}]};
  r.queue.events=[events[1]];
  r.settings.palette={value:'false'};
  r.request.mockImplementation(async path=>path.endsWith('/sent'));
  await e.restoreBrowser(r,input,{words:meta});
  expect(r.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({eventId:'local',effects:{[skill]:{rating:1,correct:false}}}));
  expect(r.setting.mock.calls).toEqual([['trainer',{lang:'en',mode:'abc'}],['columns',[{id:'one',visible:true,label:'3'}]],['legacyImports',['local']]]);
  expect(r.drafts.en.cat.origin).toBe('browser:local');
  expect(r.drafts.en.dog.baseVersions.lexemes.dog).toBe(0);
  await e.restoreBrowser(r,{...restoreId,edits:input.edits},{words:meta});
  expect(r.save).toHaveBeenCalledTimes(2);
  r.settings.legacyImports={value:'["local"]'};
  await expect(e.restoreBrowser(r,input,{})).rejects.toThrow('уже завершён');
});

it('rejects mismatched targets, duplicate events and conflicting drafts before writing a completion marker',async()=>{
  const {editor:e,r,cat,confirm}=editor();
  const event={eventId:'E',presentationId:'P',entityId:'cat',lang:'en',entityVersion:1,occurredAt:0,
    requestRetention:.9,schedulerVersion:1,mode:'spelling',sessionKind:'control',effects:{old:{rating:4,correct:true}}};
  const hydrate=data=>e.restoreBrowser(r,{...restoreId,...data},{words:meta});
  await expect(hydrate({events:[event]})).rejects.toThrow('соответствие целей');
  await expect(hydrate({events:[{...event,effects:null}]})).rejects.toThrow('Нет навыка');
  await expect(hydrate({events:[event,event],targets:{en:{old:cat.targets.recognition}}})).rejects.toThrow('Повтор ID');
  confirm.mockReturnValueOnce(false);
  await expect(hydrate({})).rejects.toThrow('отменён');
  r.drafts.en.cat={origin:'editor'};
  await expect(hydrate({edits:[{tab:'words',entityId:'cat',row:cat}]})).rejects.toThrow('сравните');
  expect(r.setting).not.toHaveBeenCalled();
  expect(r.record).not.toHaveBeenCalled();
});

it('blocks incomplete NL verbs and accepts a verb without perfectum when it has a translated verb action',async()=>{
  const {editor:e,r}=editor();
  const verbs={kind:'verbs',lang:'nl'};
  const verb={lemma:'gaan',ru:'идти',outsideCourse:true,examples:[{text:'Ik [verb:ga].',ru:'Я иду.'}]};
  await e.draft(verbs,verb,null,'manualDraft');
  expect(e.pendingDrafts().blocked[0].reason).toContain('Perfectum');
  const [key]=Object.keys(r.drafts.nl);
  await e.draft(verbs,{...verb,hasPerfectum:false},{entityId:key},'manualDraft');
  expect(e.pendingDrafts().ready[0].entry.entityId).toBe(key);
  await e.draft({lang:'nl',kind:'vocab'},{word:'kat',ru:'кот',lessonPending:true},null,'manualDraft');
  expect(e.pendingDrafts().blocked[0].reason).toContain('укажите урок');
  await e.draft({lang:'nl',kind:'sentences'},{build:{prompt:'Werk',answers:['Ik werk.']}},null,'manualDraft');
  expect(e.pendingDrafts().ready).toHaveLength(2);
});
