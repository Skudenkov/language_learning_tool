import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const url = 'http://127.0.0.1:9000/';
const db = async (path, token, body, method = body === undefined ? 'GET' : 'PUT') => {
  const response = await fetch(url+path+'.json?ns=demo-learning-default-rtdb'+(token && token !== 'owner'?'&auth='+token:''),{
    method,body:JSON.stringify(body),headers:{'Content-Type':'application/json',...token === 'owner' && {Authorization:'Bearer owner'}}
  });
  return response.status;
};
const account = async () => {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{method:'POST',
    headers:{"Content-Type":"application/json"},body:JSON.stringify({returnSecureToken:true})});
  const {localId,idToken} = await r.json();
  assert.ok(localId && idToken);
  return {uid:localId, token:idToken};
};
const a = await account(), b = await account(), c = await account();
const root = 'datasets/demo/', L = root+'languages/en/', U = root+'users/'+a.uid+'/', H = U+'learning/';
assert.equal(await db('', 'owner',{control:{mode:'live',activeDatasetId:'demo'},members:{
  [a.uid]:{active:true,role:'member'},[b.uid]:{active:true,role:'moderator'}},datasets:{demo:{meta:{state:'ready'}},stage:{meta:{state:'staging'}}}}),200);
const deny = async (...args) => assert.ok([401,403].includes(await db(...args)), 'Expected rejection: '+args[0]);
const ok = async (...args) => assert.equal(await db(...args),200,args[0]);
for(const t of [null,c.token]) await deny(L+'catalog',t);
for(const p of [root, L, 'members', 'datasets/stage/meta', 'users/'+a.uid]) await deny(p,a.token);
await deny('members/'+a.uid+'/role',a.token,'moderator');
await deny(H,b.token);
await ok(L+'catalog',a.token);
await ok(U+'flags/en/L_1',a.token,{value:true,version:1,updatedAt:1});
await deny(U+'flags/en/L_1',a.token,null);
await ok('members/'+a.uid+'/active','owner',false);
await deny(L+'catalog',a.token);
await ok('members/'+a.uid+'/active','owner',true);
await ok(U+'flags',a.token);
await deny(U+'flags/en/L_1',a.token,{value:false,version:1,updatedAt:2});
await deny(U+'flags/en/L_1',a.token,{value:false,version:2,updatedAt:2,extra:true});
await deny(U+'flags',b.token);
await ok(U+'settings/trainer',a.token,{value:'{}',version:1,updatedAt:2});
await deny(U+'settings/role',a.token,{value:'moderator',version:1,updatedAt:2});
await ok(root+'languages/nl/catalog/lessons/M21_03','owner',{track:'Mond'});
await ok(U+'positions/nl/Mond',a.token,{lessonId:'M21_03',version:1,updatedAt:2});
await deny(U+'positions/nl/Schrif',a.token,{lessonId:'M21_03',version:1,updatedAt:2});
console.log('Membership, access and versions: OK');
globalThis.window = globalThis;
for (const name of ['fsrs','catalog','learning']) await import('../js/shared/'+name+'.js');
const target = 'sense:S_demo:recognition';
const events = Array.from({length:20},(_,i)=>({eventId:'E_'+i,presentationId:'P_'+i,entityId:'L_demo',entityVersion:1,
  occurredAt:1000+i,lang:'en',mode:'en-ru',sessionKind:'normal',schedulerVersion:1,requestRetention:0.9,
  effects:{[target]:{rating:3,correct:true}}}));
const batch = Learning.reserve({deviceId:'D_demo',events,notes:{}});
const patch = Learning.patch(batch,1,{en:Learning.project({},events)});
for(const mutation of [
  answers=>delete answers.a19, answers=>answers.a20=answers.a00,
  answers=>answers.a01.eventId=answers.a00.eventId,answers=>answers.a04.effects[target].rating=9
]) {
  const invalid = structuredClone(patch);
  mutation(invalid['batches/'+batch.batchId].answers);
  await deny(H.slice(0,-1),a.token,invalid,'PATCH');
}
await ok(H.slice(0,-1),a.token,patch,'PATCH');
await deny(H.slice(0,-1),a.token,patch,'PATCH');
await deny(H+'batches/'+batch.batchId+'/answers/a00/mode',a.token,'other');
await deny(H+'seeds/en/test',a.token,true);
console.log('Atomic 20 answers: OK');
const manifest={mode:'remark',lang:'en',promptType:'remark.en.2',createdAt:5,items:{R1:{kind:'lexemes',id:'L_demo',revision:1}}};
await ok(U+'exports/B1',a.token,manifest);
await deny(U+'exports/B1',a.token,manifest);
await deny(U+'exports/B1',b.token);
const receipt={operationId:'O1',appliedAt:10,result:'{}',resultVersions:{lexemes:{L_demo:1}}};
await deny(U+'importResults/B1/R2',a.token,receipt);
await ok(U+'importResults/B1/R1',a.token,receipt);
await deny(U+'importResults/B1/R1',a.token,receipt);
await deny(U+'importResults/B1/R1',b.token);
const proposal = {authorUid:a.uid,createdAt:1,entityId:'L_demo',kind:'lexemes',origin:'demo',status:'pending',
  draftVersion:1,baseVersions:{lexemes:{L_demo:0}},proposed:{lexemes:{L_demo:{
    markup:'EN-2',kind:'word',lemmaFormId:'F_demo',grammar:{pos:'noun'},forms:{F_demo:{text:'house'}},senses:{S_demo:{ru:['дом']}}
  }}}};
const {authorUid,status,createdAt,draftVersion,...draft}=proposal;
await deny(U+'drafts/en/L_demo',a.token,{...draft,privatePractice:true,version:1,updatedAt:2});
await ok(U+'drafts/en/L_demo',a.token,{...draft,version:1,updatedAt:2});
await deny(U+'drafts',b.token);
const later=structuredClone(draft);
const sense=later.proposed.lexemes.L_demo.senses.S_demo;
const nlDraft=U+'drafts/nl/L_demo';
await deny(nlDraft,a.token,{...later,version:1,updatedAt:2});
sense.lessonPending=true;
await deny(nlDraft,a.token,{...later,version:1,updatedAt:2});
later.proposed.lexemes.L_demo.markup='NL-2';
await ok(nlDraft,a.token,{...later,version:1,updatedAt:2});
await deny(root+'languages/nl/submissions/'+a.uid+'/S_later',a.token,{...proposal,...later});
sense.lessonId='M21_03';
await deny(nlDraft,a.token,{...later,version:2,updatedAt:3});
delete sense.lessonPending;
await ok(nlDraft,a.token,{...later,version:2,updatedAt:3});
delete sense.lessonId;
sense.outsideCourse=true;
await ok(nlDraft,a.token,{...later,version:3,updatedAt:4});
sense.lessonId='M21_03';
await deny(nlDraft,a.token,{...later,version:4,updatedAt:5});
const corrupt=structuredClone(proposal);
corrupt.proposed.lexemes.L_demo.forms.F_demo.fsrs={reps:12};
await deny(L+'submissions/'+a.uid+'/S_corrupt',a.token,corrupt);
const path = 'submissions/'+a.uid+'/S_demo';
await deny(L+path,a.token,{...proposal,authorUid:b.uid});
await deny(L+path,a.token,{...proposal,authorName:'чужое имя'});
await ok('members/'+a.uid+'/displayName','owner','Анна');
await ok(L+path,a.token,{...proposal,authorName:'Анна'});
await deny(L+path+'/origin',a.token,'edit');
const notePath='reviewNotes/submission/'+a.uid+'/S_demo';
const savedNote={text:'сначала проверить',version:1,moderatorUid:b.uid,updatedAt:1};
await ok(L+notePath,b.token,savedNote);
await deny(L+notePath,a.token);
const pub = {
  [notePath]:{...savedNote,version:2,text:''},
  [path+'/status']:'approved',[path+'/decision']:{operationId:'O_demo',status:'approved',moderatorUid:b.uid,decidedAt:1},
  'catalog/head':{rev:1,operationId:'O_demo',updatedAt:1},
  'catalog/changes/O_demo':{rev:1,action:'publish',moderatorUid:b.uid,origin:'demo',updatedAt:1,resultVersions:{lexemes:{L_demo:1}},paths:{lexemes:{L_demo:true}},authorUid:a.uid,submissionId:'S_demo'},
  'catalog/lexemes/L_demo':{...proposal.proposed.lexemes.L_demo,version:1,authorUid:a.uid,state:'active',updatedAt:1}
};
await deny(L.slice(0,-1),a.token,pub,'PATCH');
await deny(L.slice(0,-1),b.token,{...pub,[path+'/decision']:{...pub[path+'/decision'],moderatorUid:a.uid}},'PATCH');
await deny(L+path,b.token,{status:'changes',decision:{status:'changes',operationId:'O_fail',decidedAt:1,moderatorUid:b.uid}},'PATCH');
const incomplete=structuredClone(pub);
delete incomplete['catalog/lexemes/L_demo'];
await deny(L.slice(0,-1),b.token,incomplete,'PATCH');
const unrelated=structuredClone(pub);
unrelated['catalog/changes/O_demo'].paths.lexemes.L_other=true;
unrelated['catalog/lexemes/L_other']=pub['catalog/lexemes/L_demo'];
await deny(L.slice(0,-1),b.token,unrelated,'PATCH');
const staleNote=structuredClone(pub);
staleNote[notePath].version=1;
await deny(L.slice(0,-1),b.token,staleNote,'PATCH');
delete staleNote[notePath];
await deny(L.slice(0,-1),b.token,staleNote,'PATCH');
await ok(L.slice(0,-1),b.token,pub,'PATCH');
await deny(L.slice(0,-1),b.token,pub,'PATCH');
console.log('Atomic approval: OK');

await ok('members/'+c.uid,'owner',{active:true,role:'moderator'});
const archive=(id,uid)=>({
  'catalog/head':{rev:2,operationId:id,updatedAt:2},
  ['catalog/changes/'+id]:{rev:2,action:'archive',authorUid:uid,moderatorUid:uid,origin:'editor',updatedAt:2,resultVersions:{lexemes:{L_demo:2}},paths:{lexemes:{L_demo:true}}},
  'catalog/lexemes/L_demo':{...pub['catalog/lexemes/L_demo'],state:'archived',version:2,updatedAt:2}
});
const race=await Promise.all([db(L.slice(0,-1),b.token,archive('O1',b.uid),'PATCH'),db(L.slice(0,-1),c.token,archive('O2',c.uid),'PATCH')]);
assert.equal(race.filter(status=>status===200).length,1);
const direct = {
  'catalog/head':{rev:3,operationId:'O_direct',updatedAt:3},
  'catalog/changes/O_direct':{rev:3,action:'directPublish',origin:'editor',authorUid:b.uid,moderatorUid:b.uid,updatedAt:3,
    resultVersions:{lexemes:{L_new:1}},paths:{lexemes:{L_new:true}}},
  'catalog/lexemes/L_new':{...pub['catalog/lexemes/L_demo'],authorUid:b.uid}
};
await deny(L.slice(0,-1),a.token,direct,'PATCH');
const forged=structuredClone(direct);
forged['catalog/lexemes/L_new'].authorUid=a.uid;
await deny(L.slice(0,-1),b.token,forged,'PATCH');
const oldFormat=structuredClone(direct);
delete oldFormat['catalog/lexemes/L_new'].markup;
await deny(L.slice(0,-1),b.token,oldFormat,'PATCH');
await ok(L.slice(0,-1),b.token,direct,'PATCH');
await deny(L.slice(0,-1),b.token,direct,'PATCH');
const note=L+'reviewNotes/catalog/lexemes/L_new';
const value={text:'проверить',version:1,moderatorUid:b.uid,updatedAt:4};
await deny(note,a.token,value);
await ok(note,b.token,value);
await deny(note,a.token);
await deny(note,b.token,value);
await ok(note,b.token,{...value,text:'',version:2});
// Import spans a language and the moderator's private receipt. No broad
// grant is needed at dataset level; either both writes commit or neither does.
const moderatorRoot=root+'users/'+b.uid+'/';
await ok(moderatorRoot+'exports/B2',b.token,manifest);
const importPatch={
  'languages/en/catalog/head':{rev:4,operationId:'O_import',updatedAt:6},
  'languages/en/catalog/changes/O_import':{...direct['catalog/changes/O_direct'],rev:4,updatedAt:6,origin:'import',
    resultVersions:{lexemes:{L_new:2}}},
  'languages/en/catalog/lexemes/L_new':{...direct['catalog/lexemes/L_new'],version:2,updatedAt:6},
  ['users/'+b.uid+'/importResults/B2/R1']:{...receipt,operationId:'O_import',resultVersions:{lexemes:{L_new:2}}}
};
await deny(root.slice(0,-1),b.token,importPatch,'PATCH');
importPatch['languages/en/reviewNotes/catalog/lexemes/L_new']={...value,version:3,text:''};
await ok(root.slice(0,-1),b.token,importPatch,'PATCH');
await deny(root.slice(0,-1),b.token,importPatch,'PATCH');
await deny(L+'catalog/lexemes/L_demo/state',c.token,'active');
await ok('control/mode','owner','maintenance');
await deny(L+'catalog',b.token);
await deny(H,a.token);
await ok('control',a.token);
console.log('Concurrent moderation and maintenance: OK');

// Separate phase before cutover. Change rules in this disposable emulator only.
const preparation=JSON.parse(readFileSync(new URL('../scripts/pre-migration.rules.json',import.meta.url),'utf8'));
await ok('.settings/rules','owner',preparation);
await ok('control','owner',null);
await ok('members/'+a.uid,a.token);
await ok('control',a.token);
await deny('members',a.token);
await deny('members/'+a.uid,b.token);
await deny('members/'+a.uid+'/role',a.token,'moderator');
await deny('control',a.token,{mode:'live'});
await deny('control',null);
await deny(L+'catalog',a.token);
const legacy='users/'+a.uid+'/Nl_vocab_trainer';
await ok(legacy,a.token,{lang:'nl'});
await ok(legacy,a.token);
await deny(legacy,b.token);
await deny(legacy,b.token,null);
await ok('members/'+a.uid+'/active','owner',false);
await deny(legacy,a.token);
await deny('control',a.token);
await ok('members/'+a.uid+'/active','owner',true);
await ok('control','owner',{mode:'maintenance'});
await ok('control',a.token);
await deny(legacy,a.token);
await deny(legacy,a.token,null);
console.log('Pre-migration access, isolation and legacy freeze: OK');
