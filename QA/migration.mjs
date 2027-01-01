import {mkdtempSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
globalThis.window=globalThis;
for(const name of ['fsrs','catalog','learning'])await import('../js/shared/'+name+'.js');
const dir=mkdtempSync(join(tmpdir(),'mu-test-'));
const file=name=>join(dir,name+'.json'), read=name=>JSON.parse(readFileSync(file(name))), save=(name,v)=>writeFileSync(file(name),JSON.stringify(v));
const run=(stage,args=[],success=true)=>{
  const cli=spawnSync(process.execPath,['scripts/migrate-multi-user.mjs',stage,...stage==='inspect'?['--out',dir]:['--run',dir],...args],{encoding:'utf8'});
  assert.equal(cli.status===0,success,stage+' '+cli.stderr);
};
const db=async (path,body)=>{
  const r=await fetch('http://127.0.0.1:9000/'+path+'.json?ns=demo-learning-default-rtdb',{
    method:body===undefined?'GET':'PUT',headers:{authorization:'Bearer owner'},body:JSON.stringify(body)});
  assert.equal(r.status,200);
  return r.json();
};
async function account(role) {
  const signup=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true})
  });
  const {localId,idToken}=await signup.json();
  assert.ok(localId && idToken);
  await db('members/'+localId,{role,active:true});
  return {uid:localId,async status(path,body){
    return (await fetch('http://127.0.0.1:9000/'+path+'.json?ns=demo-learning-default-rtdb&auth='+idToken,
      body?{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})).status;
  }};
}
const env=['--project','demo-learning','--emulator'];
try {
  const first=await account('member'),second=await account('moderator');
  const recognition={status:'review',due:100,lastReview:50,reps:2,lapses:0,stability:4,difficulty:5};
  const source={users:{first:{Nl_vocab_trainer:{words:[null,{word:'de kat',ru:'кошка',lesson:'Mond4',flagged:true,fsrs:{recognition}}]},
    Irregular_verbs_nl:{verbs:[{lemma:'gaan',ru:'идти',forms:{pastSg:'ging'},fsrs:{forms:{'ovt:sg':{recognition}}}}]},
    En_vocab_trainer:{word1:{word:'cat',ru:'кошка'}},Irregular_verbs_fr:{verbs:[{lemma:'aller',ru:'идти',forms:{v1:'aller',v2:'allais',v3:'allé'},fsrs:{forms:{v2:{recognition}}}}]},
    Sentence_tasks_nl:[{source:'',build:{prompt:'Мы',answers:['Wij gaan.']},write:{prompt:'Я',answers:['Ik ga.']}}]},
    second:{Fr_vocab_trainer:[{word:'chat',ru:'кот'}]}}};
  save('source-input',source);
  run('inspect',['--input',file('source-input')]);
  const decisions=read('decisions.template').map(d=>({...d,ownerUid:d.ownerUid==='second'?second.uid:first.uid,action:d.ownerUid==='second'?'draft':'publish',moderatorConfirmed:true,reason:'synthetic'}));
  const pending=decisions.find(d=>d.path.includes('/Irregular_verbs_nl/'));
  pending.lessonPending=true;
  save('choices',decisions);
  run('plan',['--decisions',file('choices')],false);
  pending.action='draft';
  save('choices',decisions);
  run('plan',['--decisions',file('choices')]);
  const repeat=read('dataset');
  run('plan',['--decisions',file('choices')]);
  assert.deepEqual(read('dataset'),repeat);
  const dataset=read('dataset'),D='datasets/'+read('manifest').datasetId;
  const draft=dataset.users[first.uid].drafts.nl[pending.entityId];
  assert.equal(Object.values(draft.proposed.lexemes[pending.entityId].senses)[0].lessonPending,true);
  const pendingTarget=read('mapping').find(m=>m.entityId===pending.entityId).targets['ovt:sg/recognition'];
  assert.equal(dataset.users[first.uid].learning.seeds.nl[pendingTarget].reps,2);
  assert.equal(Object.values(dataset.languages.nl.catalog.lexemes)[0].senses[read('mapping')[0].senses[0]].lessonId,'M21_06');
  assert.equal(Object.values(dataset.users[first.uid].learning.seeds.nl)[0].due,100);
  assert.ok(!dataset.users[second.uid].learning.progress);
  assert.ok(!JSON.stringify(dataset.languages).includes('flagged'));
  save('drift',{users:{}});
  run('verify',['--latest',file('drift')],false);
  run('stage',env,false);
  run('verify',['--latest',file('source-input')]);
  await db('users',source.users);
  await db('control',{mode:'maintenance',activeDatasetId:'old',schemaVersion:2});
  await db('datasets/old/meta',{state:'ready'});
  await db(D+'/meta',dataset.meta);
  await db(D+'/languages/nl',dataset.languages.nl);
  run('stage',env); run('stage',env); run('activate',env,false);
  run('check-stage',env);
  assert.ok([401,403].includes(await first.status(D+'/languages/nl/catalog')));
  await db('users/first/En_vocab_trainer/word1/ru','изменение');
  run('activate',env,false);
  assert.equal((await db('control')).activeDatasetId,'old');
  await db('users',source.users);
  run('activate',env);
  const control=await db('control');
  assert.equal(control.minClientVersion,3);
  assert.equal(control.schemaVersion,2);
  for(const a of [first,second])assert.equal(await a.status(D+'/languages/nl/catalog'),200);
  assert.equal(await first.status(D+'/users/'+first.uid+'/learning'),200);
  assert.ok([401,403].includes(await second.status(D+'/users/'+first.uid+'/learning')));
  assert.equal(await second.status(D+'/users/'+second.uid+'/drafts'),200);
  assert.ok([401,403].includes(await first.status(D+'/users/'+second.uid+'/drafts')));
  const key=read('mapping')[0].targets.recognition;
  const events=Array.from({length:20},(_,i)=>({eventId:'E_'+i,presentationId:'P_'+i,entityId:read('mapping')[0].entityId,
    entityVersion:1,lang:'nl',mode:'en-ru',sessionKind:'normal',occurredAt:1800000000000+i,schedulerVersion:1,
    requestRetention:0.9,effects:{[key]:{rating:3,correct:true}}}));
  const batch=Learning.reserve({events,deviceId:'D_demo',notes:{}});
  const patch=Learning.patch(batch,1,{nl:Learning.project(dataset.users[first.uid].learning.seeds.nl,events)});
  assert.equal(await first.status(D+'/users/'+first.uid+'/learning',patch),200);
  run('activate',env); run('stage',env,false);
  run('rollback',env);
  assert.equal((await db('control')).activeDatasetId,'old');
  assert.equal(JSON.parse(readFileSync(join(dir,readdirSync(dir).find(k=>k.startsWith('rollback-'))))).snapshot.users[first.uid].learning.batches[batch.batchId].rev,1);
  console.log('Migration, drift, interrupted staging, activation and rollback: OK');
} finally {rmSync(dir,{recursive:true,force:true});}
