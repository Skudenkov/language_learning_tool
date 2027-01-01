import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
const context=vm.createContext({crypto:{randomUUID},structuredClone});
context.window=context;
for(const name of ['shared','nl-markup','catalog'])vm.runInContext(readFileSync('js/shared/'+name+'.js','utf8'),context);
const C=context.CourseCatalog;
const mocks=new WeakMap();
export async function login(page,uid='learner') {
  await page.locator('#auth-email').fill(uid+'@example.invalid');
  await page.locator('#auth-password').fill('mock-credentials');
  await page.locator('#btn-auth-submit').click();
  await expect(page.locator('#auth-screen, dialog:has(#auth-form)')).toBeHidden();
  const identity=await page.locator('#mu-name').count()?'#mu-name':'#mu-status';
  await expect(page.locator(identity)).toContainText(uid);
}
export async function openApp(page,url,uid) {
  if(url)await page.goto(url);else await page.reload();
  await page.addStyleTag({content:'.hidden {display:none!important}'});
  await login(page,uid);
}
export function seed(page,name,payload) {
  const mock=mocks.get(page);
  const lang=name==='Sentence_tasks_nl'?'nl':name.endsWith('_trainer')?name.slice(0,2).toLowerCase():name.slice(-2);
  const kind=name.startsWith('Irregular')?'verbs':name.startsWith('Sentence')?'sentences':'vocab';
  const catalog=mock.dataset.languages[lang].catalog;
  const progress=mock.dataset.users.learner.learning.progress[lang];
  if(kind==='sentences')catalog.tasks={};
  else for(const [key,v] of Object.entries(catalog.lexemes))if(!!v.grammar.irregular===(kind==='verbs'))delete catalog.lexemes[key];
  const rows=payload?.words || payload?.verbs || payload?.cards || payload || [];
  for(const [index,row] of Object.entries(rows)) {
    if(!row || typeof row!=='object' || row.meta)continue;
    const entityId=C.valid(row.id) && !catalog.lexemes[row.id]?row.id:C.id(kind==='sentences'?'T':'L');
    const label=context.LessonCatalog.normalize(row.lesson || row.source);
    const lessonId=lang==='nl'?(Object.keys(catalog.lessons).find(k=>catalog.lessons[k].label===label) || (kind==='sentences'?'basic':'M21_01')):undefined;
    // Raw examples deliberately include damaged legacy markers in renderer tests.
    const input={...row,entityId,lessonId,order:Number(index)||0,ru:row.ru || row.translation || 'перевод'};
    let proposed;
    try { proposed=C.proposal(input,kind,lang,catalog); }
    catch(e) {
      if(e.name!=='SyntaxError')throw e;
      proposed=C.proposal({...input,example:'placeholder'},kind,'en',catalog);
      if(kind==='vocab')Object.values(proposed.sentences)[0].text=input.example;
      const lex=proposed.lexemes[entityId];
      if(lang==='nl'){
        lex.markup='NL-2';
        for(const sentence of Object.values(proposed.sentences || {}))sentence.markup='NL-2';
      }
      Object.values(lex.senses)[0].lessonId=lessonId;
      if(kind==='verbs')lex.groups=Object.fromEntries(Object.entries(C.groups).map(([code,slots])=>[C.id('G'),{code,slots}]));
    }
    for(const [type,items] of Object.entries(proposed))for(const [key,item] of Object.entries(items))
      (catalog[type] ||= {})[key]={...item,authorUid:'teacher',version:1,state:'active',updatedAt:1};
    const lex=proposed.lexemes?.[entityId];
    if(lex)for(const skill of ['spelling','recognition']) {
      const key=skill==='spelling'?C.target('form',lex.lemmaFormId,skill):C.target('sense',Object.keys(lex.senses)[0],skill);
      if(row.fsrs?.[skill])progress[key]=row.fsrs[skill];
      for(const [code,pair] of Object.entries(row.fsrs?.forms || {}))if(pair[skill] && (C.groups[code] || ['v1','v2','v3'].includes(code)))
        progress[C.groupTarget(lex,code,skill)]=pair[skill];
    }
    if(row.flagged)(mock.dataset.users.learner.flags[lang] ||= {})[entityId]={value:true,version:1};
  }
  catalog.head.rev++;
  const h=mock.dataset.users.learner.learning;
  if(Object.keys(progress).length) {
    h.head={rev:(h.head?.rev || 0)+1};
    for(const [k,v] of Object.entries(progress))progress[k]={...v,rev:h.head.rev};
  }
}
export async function backend(page,{vocab,verbs,nlVerbs}) {
  const dataset={meta:{state:'ready',schemaVersion:2},languages:{},users:{
    learner:{flags:{},positions:{nl:{Mond:{lessonId:'M21_12',version:1},Schrif:{lessonId:'S21_12',version:1}}},learning:{progress:{nl:{},en:{},fr:{}}}},
    teacher:{},other:{}
  }};
  const tree={control:{mode:'live',schemaVersion:2,minClientVersion:3,activeDatasetId:'test'},members:{},datasets:{test:dataset}};
  for(const uid of Object.keys(dataset.users))tree.members[uid]={displayName:uid,active:true,role:uid==='teacher'?'moderator':'member'};
  const mock={tree,dataset,requests:[],page};
  mocks.set(page,mock);
  for(const lang of C.languages) {
    dataset.languages[lang]={catalog:{lessons:lang==='nl'?C.lessons():{},head:{rev:0},lexemes:{}}};
    seed(page,lang[0].toUpperCase()+lang.slice(1)+'_vocab_trainer',vocab);
    seed(page,'Irregular_verbs_'+lang,lang==='nl'?nlVerbs:verbs);
  }
  mock.attach=async tab=>{
    mocks.set(tab,mock);
    await tab.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname==='127.0.0.1' || url.protocol==='file:')return route.continue();
    if(url.hostname==='identitytoolkit.googleapis.com') {
      const uid=req.postDataJSON().email.split('@')[0];
      return route.fulfill({json:{localId:uid,idToken:'test-'+uid,expiresIn:'3600'}});
    }
    if(!url.hostname.endsWith('firebasedatabase.app'))return route.abort();
    const path=decodeURIComponent(url.pathname.slice(1,-5)),segments=path.split('/'),method=req.method();
    const get=()=>segments.reduce((obj,k)=>obj?.[k],tree) ?? null;
    const put=(keys,value)=>{
      const last=keys.pop(),parent=keys.reduce((obj,k)=>obj[k] ||= {},tree);
      parent[last]=value;
    };
    let value=get();
    const body=req.postData()?req.postDataJSON():null;
    if(url.searchParams.has('startAt'))value=Object.fromEntries(Object.entries(value || {}).filter(([,v])=>v.rev>=Number(url.searchParams.get('startAt'))));
    mock.requests.push({path,method,body,bytes:Buffer.byteLength(JSON.stringify(method==='GET'?value:body))});
    if(mock.offline)return route.abort();
    if(method==='PATCH' && path.endsWith('/learning') && body.head.rev!==(value?.head?.rev || 0)+1)return route.fulfill({status:403});
    if(method==='PUT' && req.headers()['if-match'] && req.headers()['if-match']!=='"v'+(value?.version || 0)+'"')return route.fulfill({status:412});
    if(method==='PATCH')for(const [k,v] of Object.entries(body))put([...segments,...k.split('/')],v);
    if(method==='PATCH' && mock.loseConfirmation) {mock.loseConfirmation=false;return route.abort();}
    if(method==='PUT')put([...segments],body);
    if(method!=='GET')return route.fulfill({status:204});
    return route.fulfill({body:JSON.stringify(value),contentType:'application/json',headers:{'Access-Control-Expose-Headers':'ETag',ETag:'"v'+(value?.version || 0)+'"'}});
  });
  };
  await mock.attach(page);
  return mock;
}
