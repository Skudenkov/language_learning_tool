// Files are private operator inputs. Never load these files from a browser.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
globalThis.window = globalThis;
for (const name of ['shared','nl-markup','catalog','learning']) await import('../js/shared/'+name+'.js');
const C = CourseCatalog;
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])) : v;
const hash = v => createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const read = file => JSON.parse(readFileSync(file,'utf8'));
const write = (file,data,flag='w') => writeFileSync(file,JSON.stringify(data,null,2)+'\n',{mode:0o600,flag});
const nodes = Object.fromEntries(C.languages.flatMap(lang=>[
  [lang[0].toUpperCase()+lang.slice(1)+'_vocab_trainer',[lang,'vocab']],['Irregular_verbs_'+lang,[lang,'verbs']]
]).concat([['Sentence_tasks_nl',['nl','sentences']]]));
const check = C.check;
export function inspect(tree) {
  const sources = [], inventory = {}, used = new Set(), occurrences=new Map();
  for (const [prefix,user] of [['',tree],...Object.entries(tree.users || {}).map(([uid,u])=>['users/'+uid+'/',u])]) {
    for (const [name,[lang,kind]] of Object.entries(nodes)) {
      if (!prefix && kind === 'sentences') continue;
      const branch = prefix+name, node = user?.[name];
      const wrapper = ['words','cards','verbs'].find(k=>Object.hasOwn(node || {},k));
      const rows = wrapper ? node[wrapper] : node;
      inventory[branch] = {state:node === undefined?'missing':rows == null?'empty':'present',count:0,holes:0};
      if (rows == null) continue;
      check(typeof rows === 'object','Неизвестный формат: '+branch);
      for (const [key,row] of Object.entries(rows)) {
        if (['updatedAt','meta','lang','userId'].includes(key)) continue;
        if (row == null) { inventory[branch].holes++; continue; }
        const path = branch+'/'+(wrapper?wrapper+'/':'')+key;
        check(typeof row === 'object' && !Array.isArray(row),'Неизвестная запись: '+path);
        const sourceId = row.id ?? (!Array.isArray(rows) ? key : null);
        const sourceHash = hash(row);
        const origin=[branch,sourceId ?? sourceHash].join('|');
        const sourceKey=origin+'|'+(occurrences.get(origin) || 0);
        occurrences.set(origin,(occurrences.get(origin) || 0)+1);
        const entityId = C.valid(sourceId) && !used.has(lang+'/'+sourceId) ? sourceId : C.id(kind==='sentences'?'T':'L');
        used.add(lang+'/'+entityId);
        sources.push({sourceKey,sourceId,sourceHash,path,originalLesson:row.lesson ?? row.source ?? null,ownerUid:prefix.split('/')[1] || null,lang,kind,entityId,order:inventory[branch].count++});
      }
      if (!inventory[branch].count) inventory[branch].state='empty';
    }
  }
  return {version:2,runId:C.id('R'),datasetId:C.id('D'),createdAt:Date.now(),inventory,sources};
}
const metrics = ['status','due','lastReview','reps','lapses','stability','difficulty'];
function contour(value) {
  const v = Object.fromEntries(metrics.filter(k=>value[k]!=null).map(k=>[k,value[k]]));
  check(['new','learning','review','relearning'].includes(v.status) && ['due','reps','lapses'].every(k=>Number.isSafeInteger(v[k]) && v[k]>=0) &&
    Number.isFinite(v.stability) && v.stability>=0 && v.difficulty>=1 && v.difficulty<=10 && Number.isFinite(v.difficulty) &&
    (v.status==='new' && v.lastReview==null || Number.isSafeInteger(v.lastReview) && v.lastReview>=0),'Неполное состояние FSRS');
  return {...v,legacySnapshot:true};
}
function migrateProgress(row,lex,key,decision,user,lang,targets,snapshots) {
  const store = (name,defaultTarget,value) => {
    if (!value || !Object.keys(value).length) return;
    const target = decision.targets?.[name] || defaultTarget;
    check(C.valid(target),'Укажите сопоставление навыка '+name);
    const seeds = (user.learning.seeds[lang] ||= {});
    const progress = (user.learning.progress[lang] ||= {});
    const snapshot=contour(value);
    snapshots[name]=snapshot;
    const selected = Learning.seed([seeds[target],snapshot]);
    seeds[target] = selected;
    progress[target] = {...selected,rev:0,aliasRev:0};
    targets[name]=target;
  };
  if (typeof row.flagged === 'boolean') {
    const flags = user.flags[lang] ||= {};
    flags[key]={value:row.flagged || flags[key]?.value === true,version:1,updatedAt:decision.timestamp};
  }
  if (!lex || decision.kind==='sentences') return;
  const f = row.fsrs || {};
  const senses = Object.keys(lex.senses);
  for (const skill of ['recognition','spelling']) {
    const t = decision.kind==='verbs' || senses.length !== 1 ? C.target('lex',key,skill) : skill==='recognition'
      ? C.target('sense',senses[0],skill) : C.target('form',lex.lemmaFormId,skill);
    store(skill,t,f[skill]);
    for (const [code,pair] of Object.entries(f.forms || {})) if (pair[skill])
      store(code+'/'+skill,decision.targets?.[code+'/'+skill] || C.groupTarget(lex,code,skill),pair[skill]);
  }
  for (const [name,value] of [['flat',row],['fsrs',f]]) if (metrics.some(k=>Object.hasOwn(value,k))) store(name,null,value);
}
export function plan(tree,m,decisions) {
  const dataset = {meta:{schemaVersion:2,state:'staging',runId:m.runId,createdAt:m.createdAt},languages:{},users:{}};
  const used=new Set(), published=new Map();
  const mapping = [],conflicts=[],counts={}, fingerprints = new Map();
  for (const lang of C.languages) dataset.languages[lang]={catalog:{head:{rev:0,updatedAt:m.createdAt},...lang==='nl' && {lessons:C.lessons()}}};
  const byKey = new Map(decisions.map(d=>[d.sourceKey,d]));
  check(byKey.size===decisions.length && decisions.length===m.sources.length,'Повтор решения');
  for (const src of m.sources) {
    const {lang,kind,sourceKey,path,sourceHash}=src;
    const d=byKey.get(sourceKey);
    const row=path.split('/').reduce((obj,k)=>obj?.[k],tree);
    const report={...src,targets:{},snapshots:{}};
    const known=new Set(['id','flagged','fsrs','word','lemma','ru','translation','category','emoji','lesson','example','exampleRu','forms','conjugation',
      'examples','auxiliary','hasPerfectum','separablePrefix','distractors','source','topic','build','write','rule','cue','v1','v2','v3','pres3sg',
      ...Object.values(C.groups).flat(),...metrics]);
    report.archivedFields=Object.keys(row || {}).filter(k=>!known.has(k));
    try {
      check(d && d.sourceHash===sourceHash && hash(row)===sourceHash && d.reason?.trim(),'Нужно актуальное решение с причиной');
      const {action,ownerUid:uid}=d;
      check(['publish','draft','merge','hold'].includes(action),'Выберите действие');
      if(d.lessonPending===true) {
        check(action==='draft' && lang==='nl' && kind!=='sentences' && !d.lessonId && !row.lesson && !row.source && !row.lessonId,
          'Без урока можно оставить только личный черновик NL без исходного урока');
        report.lessonPending=true;
      }
      const group = [lang,kind,src.ownerUid || 'root',uid || 'unknown'].join('/');
      const totals = counts[group] ||= {input:0,publish:0,draft:0,merge:0,hold:0};
      totals.input++; totals[action]++;
      Object.assign(report,{action,ownerUid:uid,reason:d.reason});
      if(action==='hold') { mapping.push(report); continue; }
      check(C.valid(uid),'Неизвестный владелец');
      check(action==='draft' || d.moderatorConfirmed===true,'Не подтверждено модератором');
      const key=d.entityId || src.entityId;
      check(C.valid(key),'Некорректный ID');
      const user = dataset.users[uid] ||= {learning:{seeds:{},progress:{},head:{rev:0}},flags:{},drafts:{}};
      const catalog=dataset.languages[lang].catalog;
      const collection=kind==='sentences'?'tasks':'lexemes';
      const existing=catalog[collection]?.[key];
      const identity=lang+'/'+key;
      const {id:legacyId,fsrs,flagged,updatedAt,...material}=row;
      const fingerprint=hash(C.content(material));
      let lex=existing;
      if (action==='merge') {
        check(existing && d.entityId && d.targets && published.get(identity)===fingerprint,
          'Для merge нужна идентичная запись с подтверждённым ID. Различия разберите отдельно.');
        const primary=mapping.find(v=>v.lang===lang && v.entityId===key && v.action==='publish');
        for(const field of ['forms','senses','examples','sentences'])if(primary[field])report[field]=primary[field];
      } else {
        check(!used.has(identity),'Повтор ID');
        used.add(identity);
        if(action==='publish')published.set(identity,fingerprint);
        let serial=0;
        const make = prefix=>prefix+'_'+hash([m.runId,sourceKey,serial++]).slice(0,32);
        const proposed=C.proposal({...row,entityId:key,senseId:undefined,order:src.order,lessonId:d.lessonId,lessonPending:d.lessonPending},kind,lang,catalog,make);
        lex=proposed.lexemes?.[key];
        if(lex) {
          const fingerprint=lang+'/'+C.normalize(lex.forms[lex.lemmaFormId].text);
          check(!fingerprints.has(fingerprint) || d.distinct===true,'Совпадение леммы: подтвердите различие или объедините');
          fingerprints.set(fingerprint,key);
          report.forms=Object.keys(lex.forms); report.senses=Object.keys(lex.senses);
          report.examples=Object.keys(lex.examples || {}); report.sentences=Object.keys(proposed.sentences || {});
        }
        if (action==='draft') {
          (user.drafts[lang] ||= {})[key]={entityId:key,kind:collection,origin:'migration',baseVersions:Object.fromEntries(Object.entries(proposed).map(([field,items])=>[field,Object.fromEntries(Object.keys(items).map(k=>[k,0]))])),version:1,updatedAt:m.createdAt,proposed};
        } else for(const [type,records] of Object.entries(proposed)) for(const [k,v] of Object.entries(records)) {
          (catalog[type] ||= {})[k]={...v,authorUid:uid,updatedAt:m.createdAt,version:1,state:'active'};
        }
      }
      migrateProgress(row,lex,key,{...d,kind,timestamp:m.createdAt},user,lang,report.targets,report.snapshots);
      mapping.push({...report,entityId:key});
    } catch(error) { conflicts.push({path,reason:error.message}); }
  }
  return {dataset:C.compact(dataset),mapping,conflicts,report:{counts,conflicts:conflicts.length,records:mapping.length}};
}
// Independent reverse lookup: every mapped source must be readable by the intended owner.
export function audit(tree,dataset,mapping) {
  const targets={},states=new Map(),flags=new Map(),totals={};
  for(const lang of C.languages) {
    const catalog=dataset.languages[lang].catalog;
    C.validate(catalog,lang);
    check(!/"(?:fsrs|flagged|reps|stability|progress|settings|password|ownerUid|userId|idToken|refreshToken)":/.test(JSON.stringify(catalog)),'Личные поля в каталоге');
    for(const [uid,user] of Object.entries(dataset.users || {})) {
      const key=uid+'/'+lang;
      targets[key]=C.validate(C.overlay(catalog,user.drafts?.[lang],{}),lang,{privateDrafts:true});
      totals[key]={flags:0,seeds:0,skills:{}};
    }
  }
  for(const item of mapping) {
    const {action,ownerUid:uid,lang,entityId:key,path,kind}=item;
    const raw=path.split('/').reduce((obj,k)=>obj?.[k],tree);
    check(raw && hash(raw)===item.sourceHash,'Изменён источник: '+path);
    if(action==='hold')continue;
    const user=dataset.users[uid],catalog=dataset.languages[lang].catalog;
    const view=action==='draft'?user.drafts[lang][key].proposed:catalog;
    if(kind==='sentences') {
      const task=view.tasks[key];
      check(task && (action==='merge' || task.order===item.order),'Порядок задания: '+path);
      for(const stage of ['build','write','rule'])if(raw[stage]) {
        for(const field of Object.keys(raw[stage]))check(hash(raw[stage][field])===hash(task.stages[stage][field] ?? null),'Потеря поля: '+path+'/'+stage+'/'+field);
      }
    } else {
      const lex=view.lexemes[key],text=raw.word || raw.lemma || raw.forms?.v1 || raw.v1;
      check(lex.forms[lex.lemmaFormId].text===text && (action==='draft' || action==='merge' || lex.authorUid===uid),'Неверный владелец или лемма: '+path);
      const ru=raw.ru || raw.translation;
      check(lex.senses[item.senses[0]].lessonPending===item.lessonPending,'Неверный статус урока: '+path);
      check(hash(lex.senses[item.senses[0]].ru)===hash(Array.isArray(ru)?ru:[ru]),'Перевод: '+path);
      const examples=kind==='verbs'?raw.examples || []:raw.example?[{text:raw.example,ru:raw.exampleRu}]:[];
      for(const [i,ex] of examples.entries())if(ex) {
        const phrase=ex.text?.trim()?ex.text:ex.nl || ex[lang];
        if(!phrase)continue;
        const ref=Object.values(lex.examples || {}).find(v=>v.order===i),saved=view.sentences?.[ref?.sentenceId];
        check(saved?.text===phrase && saved.ru===ex.ru,'Пример: '+path+'/'+i);
      }
      for(const [slot,value] of Object.entries(raw.forms || {}))if(value) {
        const saved=lex.grammar.slots[slot].map(fid=>lex.forms[fid].text);
        check(hash(saved)===hash(Array.isArray(value)?value:[value]),'Форма: '+path+'/'+slot);
      }
    }
    const group=uid+'/'+lang;
    if(typeof raw.flagged==='boolean')flags.set(group+'/'+key,raw.flagged || flags.get(group+'/'+key)===true);
    for(const [name,target] of Object.entries(item.targets)) {
      check(targets[group].has(target),'Неизвестная цель: '+target);
      const address=group+'/'+target;
      if(!states.has(address))states.set(address,[]);
      states.get(address).push(item.snapshots[name]);
    }
  }
  for(const [group,counts] of Object.entries(totals)) {
    const [uid,lang]=group.split('/'),user=dataset.users[uid];
    const seeds=user.learning.seeds?.[lang] || {},progress=user.learning.progress?.[lang] || {};
    for(const [target,seed] of Object.entries(seeds)) {
      const candidates=states.get(group+'/'+target);
      check(candidates && hash(Learning.seed(candidates))===hash(seed) && hash({...seed,rev:0,aliasRev:0})===hash(progress[target]),'Сверка FSRS: '+group);
      const skill=target.split(':').at(-1);
      counts.skills[skill]=(counts.skills[skill] || 0)+1;
      counts.seeds++;
    }
    check(Object.keys(progress).length===counts.seeds,'Лишняя проекция');
    for(const [k,v] of Object.entries(user.flags?.[lang] || {})) {
      check(flags.get(group+'/'+k)===v.value,'Сверка флагов: '+group);
      counts.flags++;
    }
  }
  check(Object.values(totals).reduce((n,v)=>n+v.seeds,0)===states.size && Object.values(totals).reduce((n,v)=>n+v.flags,0)===flags.size,'Потеря личных данных');
  return totals;
}
function drift(before,after) {
  const left=inspect(before), right=inspect(after);
  const map = m=>Object.fromEntries(m.sources.map(v=>[v.path,v.sourceHash]));
  const a=map(left), b=map(right);
  return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>a[k]!==b[k]);
}
async function operate(command,opt,m,file) {
  const {project,emulator,production}=opt;
  check(/^[a-z][a-z0-9-]+$/.test(project || '') && !!emulator !== !!production,'Укажите проект и окружение');
  const host=process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  const token=emulator?'owner':process.env.FIREBASE_ACCESS_TOKEN;
  const base=emulator?'http://'+host:process.env.FIREBASE_DATABASE_URL;
  if(emulator) check(/^127\.0\.0\.1:\d+$/.test(host || '') && project.startsWith('demo-'),'Нужен локальный эмулятор');
  else check(token && !host && project===opt['confirm-project'] && m.project===project && base===m.databaseURL &&
    new RegExp('^https://'+project+'-default-rtdb(?:[.][a-z0-9-]+[.]firebasedatabase[.]app|[.]firebaseio[.]com)$').test(base),'Проверьте проект, БД и окружение');
  const request = async (path,body,etag) => {
    const url=base+'/'+path+'.json'+(emulator?'?ns='+project+'-default-rtdb':'');
    const r=await fetch(url,{method:body===undefined?'GET':'PUT',redirect:'error',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json',...etag?{'If-Match':etag}:{'X-Firebase-ETag':'true'}
    },body:JSON.stringify(body)});
    check(r.ok,'RTDB HTTP '+r.status);
    return {data:await r.json(),etag:r.headers.get('etag')};
  };
  check(C.valid(m.datasetId) && C.valid(m.runId),'Проверьте манифест');
  const D='datasets/'+m.datasetId, log='migrationRuns/'+m.runId;
  const control=await request('control');
  const active=control.data?.activeDatasetId===m.datasetId;
  check(control.etag,'Нет ETag управления');
  if(command==='rollback') {
    check(active,'Набор не активен');
    const prior=(await request(log)).data;
    check(prior?.datasetId===m.datasetId,'Неизвестный запуск');
    await request('control',{...control.data,mode:'maintenance'},control.etag);
    const stopped=await request('control');
    check(stopped.data.mode==='maintenance' && stopped.data.activeDatasetId===m.datasetId,'Изменилось управление');
    const snapshot=(await request(D)).data;
    write(file('rollback-'+Date.now()+'.json'),{snapshot,control:control.data,mapping:read(file('mapping.json'))},'wx');
    if(prior.previous?.activeDatasetId) {
      check((await request('datasets/'+prior.previous.activeDatasetId+'/meta')).data?.state==='ready','Предыдущий набор не готов');
      await request('control',prior.previous,stopped.etag);
    }
    return;
  }
  if(active && command==='activate') return;
  check(!active,'Нельзя изменять активный набор');
  const dataset=read(file('dataset.json')),verified=read(file('verified.json'));
  check(hash(dataset)===verified.hash && verified.runId===m.runId && dataset.meta.runId===m.runId,'Сначала verify');
  const source=read(file('source.json')),mapping=read(file('mapping.json'));
  check(hash(mapping)===verified.mappingHash && hash(source)===verified.sourceHash,'Изменились файлы сверки');
  const compareLive=async()=>{
    const latest={users:(await request('users')).data || {}};
    for(const key of Object.keys(nodes))if(key!=='Sentence_tasks_nl')latest[key]=(await request(key)).data;
    const paths=drift(source,latest);
    write(file('live-drift.json'),{paths});
    check(!paths.length,'Изменились источники: см. live-drift.json');
  };
  if(command==='stage' || command==='activate')await compareLive();
  const once=async (path,value)=>{
    if(Buffer.byteLength(JSON.stringify(value))>524288 && !Array.isArray(value) && typeof value==='object') {
      for(const [k,v] of Object.entries(value))await once(path+'/'+encodeURIComponent(k),v);
      return;
    }
    const old=await request(path);
    if(old.data===null) await request(path,value,old.etag);
    else check(hash(value)===hash(old.data),'Расхождение при повторе: '+path);
  };
  if(command==='stage') {
    await once(log,{datasetId:m.datasetId,hash:verified.hash,previous:control.data || {mode:'maintenance'}});
    const meta=await request(D+'/meta');
    if(!meta.data)check((await request(D)).data===null,'Набор уже занят');
    await once(D+'/meta',dataset.meta);
    for(const [field,items] of Object.entries(dataset)) if(field!=='meta')
      for(const [key,value] of Object.entries(items)) await once(D+'/'+field+'/'+key,value);
    return;
  }
  const staged=await request(D);
  check(staged.data?.meta?.runId===m.runId,'Неверный запуск');
  const ready=staged.data.meta.state==='ready';
  staged.data.meta.state='staging';
  check(hash(staged.data)===verified.hash,'Сверка staging не прошла');
  audit(source,staged.data,mapping);
  if(command==='check-stage') {
    const probe=await fetch(base+'/'+D+'/languages/nl/catalog/head.json'+(emulator?'?ns='+project+'-default-rtdb':''),{redirect:'error'});
    check([401,403].includes(probe.status),'Проверьте доступ к staging');
    if(!ready) {
      const state=await request(D+'/meta/state');
      check(state.data==='staging','Статус изменился');
      await request(D+'/meta/state','ready',state.etag);
    }
    return;
  }
  check(command==='activate' && ready && control.data?.mode==='maintenance','Нужны ready и maintenance');
  const prior=(await request(log)).data;
  check(prior?.hash===verified.hash && prior.previous?.activeDatasetId===control.data.activeDatasetId,'Изменился исходный набор');
  await request('control',{activeDatasetId:m.datasetId,mode:'live',schemaVersion:2,minClientVersion:2,switchedAt:Date.now()},control.etag);
}
async function main() {
  const {positionals:[cmd],values:opt}=parseArgs({allowPositionals:true,options:{
    ...Object.fromEntries(['input','out','run','latest','decisions','project','confirm-project'].map(k=>[k,{type:'string'}])),
    emulator:{type:'boolean'},production:{type:'boolean'}
  }});
  const dir=resolve(cmd==='inspect'?opt.out:opt.run),file=name=>join(dir,name);
  try {
    if(cmd==='inspect') {
      const tree=read(opt.input),m=inspect(tree);
      mkdirSync(dir,{recursive:true,mode:0o700});
      check(!existsSync(file('manifest.json')),'Каталог занят');
      write(file('source.json'),tree,'wx');
      write(file('manifest.json'),m,'wx');
      write(file('decisions.template.json'),m.sources.map(({sourceKey,sourceHash,ownerUid,entityId,path})=>({
        sourceKey,sourceHash,ownerUid,entityId,path,action:null,reason:'',moderatorConfirmed:false
      })),'wx');
    } else {
      const m=read(file('manifest.json'));
      if (cmd==='plan' || cmd==='verify') {
        const tree=read(file('source.json'));
        const decisions=read(cmd==='plan'?opt.decisions:file('decisions.json'));
        const output=plan(tree,m,decisions);
        if(cmd==='plan') {
          write(file('verified.json'),{});
          write(file('decisions.json'),decisions);
          console.table(output.report.counts);
          console.log('Записей:',output.report.records,'Конфликтов:',output.report.conflicts);
          for(const [k,v] of Object.entries(output)) write(file(k+'.json'),v);
        } else {
          const paths=drift(tree,read(opt.latest));
          write(file('verified.json'),{paths});
          check(!paths.length,'Изменились источники');
          check(!output.conflicts.length && output.mapping.length===m.sources.length && hash(output.dataset)===hash(read(file('dataset.json'))) &&
            hash(output.mapping)===hash(read(file('mapping.json'))),'План не совпадает');
          const totals=audit(tree,output.dataset,output.mapping);
          write(file('verified.json'),{hash:hash(output.dataset),mappingHash:hash(output.mapping),sourceHash:hash(tree),runId:m.runId,totals});
        }
        check(!output.conflicts.length,'См. conflicts.json');
      } else await operate(cmd,opt,m,file);
    }
    console.log(cmd+': OK · '+dir);
  } catch(e) {console.error(cmd+': '+e.message+' · '+dir);process.exitCode=1;}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
