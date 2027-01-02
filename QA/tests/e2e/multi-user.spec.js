import {inlineWork} from './fixtures.js';
import {test,expect,openApp,login,seed} from './fixtures.js';

test('MU-12/13: 19 answers survive logout; five atomic writes for 100 answers',async({page,mockBackend})=>{
  const writes=()=>mockBackend.requests.filter(r=>r.method==='PATCH' && r.path.endsWith('/learning'));
  await openApp(page,'/trainer.html');
  const cold=mockBackend.requests.splice(0);
  const bytes=async()=>[await page.evaluate(()=>new Promise(resolve=>{
    const req=Account.repo.db.transaction('records').objectStore('records').getAll();
    req.onsuccess=()=>resolve(new TextEncoder().encode(JSON.stringify(req.result)).length);
  })),Buffer.byteLength(JSON.stringify(mockBackend.dataset.users.learner.learning))];
  const before=await bytes();
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
  async function answer(n) {
    await page.evaluate(async n=>{
      for(let i=0;i<n;i++) {
        const lang=i%2?'fr':'en',card=Account.repo.view(lang).vocab[0];
        await Account.repo.record({eventId:CourseCatalog.id('E'),presentationId:CourseCatalog.id('P'),lang,
          mode:'en-ru',sessionKind:'normal',entityId:card.entityId,entityVersion:1,occurredAt:Date.now()+i,
          schedulerVersion:1,requestRetention:0.9,effects:{[card.targets.recognition]:{rating:3,correct:true}}});
      }
      await Account.repo.flush();
    },n);
  }
  await answer(18);
  await page.locator('#btn-open-drawer').click();
  await expect(page.locator('#nav-drawer #account-panel')).toHaveCount(0);
  await page.locator('#btn-open-settings').click();
  const account=page.locator('#settings-screen #account-panel');
  await expect(account.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 19');
  await expect(account.getByRole('heading')).toHaveText('Аккаунт - learner');
  await expect(account.locator('#mu-status')).not.toContainText('learner');
  await expect(account.getByRole('button',{name:'Сохранить вручную'})).toBeVisible();
  await expect(account.locator('#mu-clear')).toHaveCount(0);
  await page.locator('#mu-logout').click();
  await login(page,'other');
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 0');
  mockBackend.requests.length=0;
  await openApp(page);
  const warm=mockBackend.requests.splice(0);
  expect(warm.filter(r=>r.path.includes('/catalog/lexemes'))).toHaveLength(0);
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 19');
  expect(writes()).toHaveLength(0);
  await answer(81);
  await expect.poll(()=>writes().length).toBe(5);
  for(const {body} of writes())expect(Object.keys(body['batches/'+body.head.batchId].answers)).toHaveLength(20);
  const metrics=list=>[list.length,list.reduce((a,b)=>a+b.bytes,0)];
  console.log('IndexedDB and RTDB JSON growth',(await bytes()).map((n,i)=>n-before[i]));
  console.log('requests/json bytes: cold, warm, progress',metrics(cold),metrics(warm),metrics(writes()));
});

test('MU-04/07: choose track and sit one lesson once',async({page,mockBackend})=>{
  delete mockBackend.dataset.users.learner.positions;
  seed(page,'Nl_vocab_trainer',{words:[{word:'de kat',ru:'кошка',lesson:'1 Mond (2.1)'},{word:'de hond',ru:'собака',lesson:'2 Mond (2.1)'}]});
  await openApp(page,'/trainer.html');
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-lang=nl]').click();
  await expect(page.locator('#exam-start')).toBeDisabled();
  await expect(page.locator('#drawer-sec-mode + #drawer-sec-exam label')).toHaveText('Подготовка к контрольной');
  await page.locator('#btn-open-settings').click();
  await expect(page.locator('#settings-screen #position-Schrif')).toBeVisible();
  await page.locator('#settings-screen #position-Mond').selectOption('M21_01');
  await expect(page.locator('#exam-start')).toBeEnabled();
  await page.locator('#btn-settings-back').click();
  await page.locator('#btn-open-drawer').click();
  await expect(page.locator('#exam-lesson')).toHaveValue('M21_01');
  await page.locator('#exam-start').click();
  await expect(page.locator('#prompt-main')).toHaveText('de kat');
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#status-banner')).toContainText('кошка');
  await page.locator('#btn-next').click();
  await expect(page.locator('#exam-result')).toBeVisible();
  await page.locator('#exam-exit').click();
  expect(mockBackend.dataset.users.learner.positions.nl.Mond.lessonId).toBe('M21_01');
});

test('MU-06/09: author draft → moderation → published EN without personal fields',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('garden');
  await page.locator('#f-ru').fill('сад');
  await page.locator('#edit-form [type=submit]').click();
  await inlineWork(page,'mine','Отправленные');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#my-items summary').first().click();
  await expect(page.locator('#my-items summary')).toContainText('На проверке');
  await openApp(page,'/Dictionary%20app.html','teacher');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#inbox-items summary').click();
  await page.getByText('Одобрить',{exact:true}).click();
  await expect(page.locator('#inbox-count')).toHaveText('0');
  const catalog=mockBackend.dataset.languages.en.catalog;
  expect(JSON.stringify(catalog)).toContain('garden');
  expect(JSON.stringify(catalog)).not.toMatch(/flagged|fsrs/);
  await openApp(page,'/trainer.html','other');
  expect(await page.evaluate(()=>getActiveVocab().map(v=>v.word))).toContain('garden');
});

test('MU-17: table shares course visibility and no stored password',async({page,mockBackend})=>{
  await openApp(page,'/Irreguliere%20verba.html');
  await expect(page.locator('#rows')).toContainText('komen');
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('mock-credentials');
});

async function events(tab,start,count) {
  return tab.evaluate(async({start,count})=>{
    const r=Account.repo,c=r.view('en').vocab[0];
    for(let i=start;i<start+count;i++)await r.record({eventId:'E_'+i,presentationId:'P_'+i,lang:'en',mode:'en-ru',sessionKind:'normal',entityId:c.entityId,
      entityVersion:1,occurredAt:1800000000000+i*60000,schedulerVersion:1,requestRetention:0.9,effects:{[c.targets.recognition]:{rating:i%3===0?1:3,correct:i%3!==0}}});
    await r.flush();
  },{start,count});
}
test('Статистика: 19 локальных ответов, пакет из 20 и восстановление без кэша',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  await expect(page.locator('#stat-cycle')).toHaveCount(0);
  await events(page,0,19);
  await openApp(page);
  await expect(page.locator('#stat-correct')).toHaveText('12');
  await expect(page.locator('#stat-accuracy')).toHaveText('63%');
  const history=mockBackend.dataset.users.learner.learning;
  expect(history.batches).toBeUndefined();
  await events(page,19,1);
  expect(Object.keys(history.batches)).toHaveLength(1);
  await page.evaluate(()=>renderStats());
  await expect(page.locator('#stat-correct')).toHaveText('13');
  await expect(page.locator('#stat-accuracy')).toHaveText('65%');
  await page.evaluate(()=>Account.repo.clearCache());
  await openApp(page);
  await expect(page.locator('#stat-correct')).toHaveText('13');
  await expect(page.locator('#stat-accuracy')).toHaveText('65%');
});

test('MU-13: parallel tabs, independent device, stale revision, late replay',async({page,context,mockBackend})=>{
  const tab=await context.newPage(),device=await context.newPage();
  await mockBackend.attach(tab);await mockBackend.attach(device);
  await device.addInitScript(()=>{
    const open=indexedDB.open.bind(indexedDB);
    indexedDB.open=(name,version)=>open('second-device:'+name,version);
  });
  await Promise.all([page,tab,device].map(p=>openApp(p,'/trainer.html')));
  await Promise.all([events(page,20,10),events(tab,30,10)]);
  const h=mockBackend.dataset.users.learner.learning;
  expect(h.head.rev).toBe(1);
  await events(device,0,20);
  expect(h.head.rev).toBe(2);
  expect(Object.keys(h.eventIds)).toHaveLength(40);
  const projected=await page.evaluate(async()=>{
    const r=Account.repo;
    await r.refresh();
    const card=r.view('en').vocab[0],key=card.targets.recognition;
    const batches=await r.request(r.learning+'/batches');
    const events=Object.values(batches).flatMap(b=>Object.values(b.answers));
    return [card.fsrs.recognition,Learning.project({},events,{},r.catalog.en.head.rev)[key]];
  });
  expect(projected[0]).toEqual({...projected[1],rev:2});
  await openApp(page);
  await expect(page.locator('#stat-correct')).toHaveText('26');
  await expect(page.locator('#stat-accuracy')).toHaveText('65%');
});

test('MU-10: offline edit survives reload; optimistic conflict requires comparison',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  mockBackend.offline=true;
  await page.evaluate(()=>Account.repo.flag('en','w1',true).catch(()=>{}));
  mockBackend.offline=false;
  mockBackend.dataset.users.learner.flags.en={w1:{value:false,version:1,updatedAt:1}};
  await openApp(page);
  await expect(page.locator('#mu-status')).toContainText('Конфликт версий');
  expect(mockBackend.dataset.users.learner.flags.en.w1.value).toBe(false);
  page.once('dialog',d=>d.accept());
  await page.evaluate(()=>Account.repo.retryWrites(true));
  expect(mockBackend.dataset.users.learner.flags.en.w1).toMatchObject({value:true,version:2});
});

test('MU-10: merge keeps queued answers and combines flags only until explicit removal',async({page,mockBackend})=>{
  const c=mockBackend.dataset.languages.en.catalog;
  const [from,to]=['w1','w2'].map(k=>'sense:'+Object.keys(c.lexemes[k].senses)[0]+':recognition');
  mockBackend.dataset.users.learner.flags.en={w1:{value:true,version:1}};
  await openApp(page,'/trainer.html');
  await events(page,0,1);
  c.lexemes.w1.state='archived';
  c.aliases={lexemes:{w1:{kind:'lexemes',toId:'w2',rev:3}},targets:{[from]:{kind:'targets',toId:to,rev:3}}};
  c.head.rev++;
  c.changes={O_merge:{rev:c.head.rev,paths:{lexemes:{w1:true},aliases:{lexemes:true,targets:true}}}};
  await page.evaluate(()=>Account.repo.refresh());
  const main=()=>page.evaluate(()=>Account.repo.view('en').vocab.find(v=>v.entityId==='w2'));
  expect(await main()).toMatchObject({flagged:true,fsrs:{recognition:{reps:1}}});
  await page.evaluate(()=>Account.repo.flag('en','w2',false));
  await events(page,1,19);
  await openApp(page);
  expect(await main()).toMatchObject({flagged:false,fsrs:{recognition:{reps:20}}});
  expect(mockBackend.dataset.users.learner.learning.progress.en[to].reps).toBe(20);
});
test('MU-07: control ignores difficult-only filter, includes future and overdue exactly once',async({page,mockBackend})=>{
  const now=Date.now();
  seed(page,'Nl_vocab_trainer',[0,now-2000,now+86400000,0].map((due,i)=>({
    word:'woord '+i,ru:'слово '+i,lesson:(i===3?2:1)+' Mond (2.1)',
    ...due && {fsrs:{recognition:{status:'review',reps:2,due,lastReview:now-86400000,difficulty:3,stability:4,lapses:0}}}
  })));
  await openApp(page,'/trainer.html');
  await page.locator('#btn-open-drawer').click();
  await page.locator('[data-lang=nl]').click();
  await page.locator('#btn-open-settings').click();
  await page.locator('#category-list button').filter({hasText:'Сложные'}).click();
  await page.locator('#btn-settings-back').click();
  await page.locator('#btn-open-drawer').click();
  await page.locator('#exam-lesson').selectOption('M21_01');
  await page.locator('#exam-start').click();
  const shown=[];
  for(let i=0;i<3;i++) {
    shown.push(await page.locator('#prompt-main').innerText());
    await page.locator('#btn-dont-know').click();
    await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: '+(i+1));
    await page.locator('#btn-next').click();
  }
  expect(shown.sort()).toEqual(['woord 0','woord 1','woord 2']);
  await expect(page.locator('#exam-score')).toContainText('0 из 3');
  await page.locator('#exam-exit').click();
  expect(await page.evaluate(()=>state.category)).toContain('Сложные');
  expect(await page.evaluate(()=>Account.repo.queue.events.every(e=>e.sessionKind==='control'))).toBe(true);
});

test('MU-17: owner-confirmed browser transfer, no credentials, no repeated import',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await expect(page.locator('#legacy-transfer')).toBeHidden();
  await openApp(page,'/Dictionary%20app.html?migration=1');
  await expect(page.locator('#legacy-owner-file')).toBeVisible();
  const projectId=await page.evaluate(()=>FirebaseClient.project.projectId);
  const c=mockBackend.dataset.languages.en.catalog;
  const target='sense:'+Object.keys(c.lexemes.w1.senses)[0]+':recognition';
  const data={projectId,datasetId:'test',importId:'I_test',ownerUid:'other',
    settings:{trainer:{autoplay:false,firebasePassword:'obsolete'}},
    edits:[{tab:'en-ru',entityId:'L_transfer',row:{word:'plum',ru:'слива',fsrs:{reps:100}}}],
    targets:{en:{old:target}},events:[{eventId:'E_local',presentationId:'P_local',lang:'en',mode:'en-ru',sessionKind:'normal',entityId:'w1',
      entityVersion:1,occurredAt:1800000000000,schedulerVersion:1,requestRetention:0.9,effects:{old:{rating:3,correct:true}}}]};
  const upload=()=>page.locator('#legacy-owner-file').setInputFiles({name:'owner.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await upload();
  await expect(page.locator('#conn-status')).toContainText('владелец');
  expect(mockBackend.dataset.users.learner.drafts).toBeUndefined();
  data.ownerUid='learner';
  page.once('dialog',d=>d.accept());
  await upload();
  await expect(page.locator('#conn-status')).toContainText('перенесены');
  const user=mockBackend.dataset.users.learner;
  expect(JSON.stringify(user.settings)).not.toContain('obsolete');
  expect(JSON.stringify(user.drafts)).not.toContain('fsrs');
  expect(user.drafts.en.L_transfer.version).toBe(1);
  await upload();
  await expect(page.locator('#conn-status')).toContainText('уже завершён');
  await openApp(page,'/trainer.html');
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
  expect(await page.evaluate(()=>Account.repo.queue.events[0].eventId)).toBe('E_local');
});

test('Сравнение публикации, комментарий и исправление из личной заявки',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await expect(page.locator('#inbox')).toBeHidden();
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await page.locator('#f-ru').fill('яблочко');
  const save=page.locator('#edit-form [type=submit]');
  await save.click();
  const mine=page.locator('#my-items');
  await inlineWork(page,'mine','Отправленные');
  await page.locator('#work-head [role=tablist] button').first().click();
  await mine.locator('summary').click();
  await expect(mine.locator('summary')).toContainText('На проверке');
  await openApp(page,url,'teacher');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  const inbox=page.locator('#inbox-items');
  await inbox.locator('summary').click();
  await expect(inbox.locator('summary')).toContainText('Изменение');
  await expect(inbox.locator('.review-change').filter({hasText:'яблочко'}).locator('td')).toHaveText(['яблоко','яблочко']);
  await expect(inbox).toContainText('I eat an apple.');
  await expect(inbox).toContainText(mockBackend.tree.members.learner.displayName);
  await expect(inbox).not.toContainText(/lemmaFormId|w1|\[object Object\]/);
  page.once('dialog',dialog=>dialog.accept('Добавьте основной перевод'));
  await inbox.getByText('На исправление',{exact:true}).click();
  await expect(inbox).toContainText('Нет заявок');
  await openApp(page,url);
  await page.locator('[data-tab=fr-ru]').click();
  await inlineWork(page,'mine','История');
  await page.locator('#work-head [role=tablist] button').first().click();
  await mine.locator('summary').click();
  await expect(mine).toContainText('Добавьте основной перевод');
  await mine.getByText('Исправить',{exact:true}).click();
  await expect(page.locator('#f-ru')).toHaveValue('яблочко');
  await page.locator('#f-ru').fill('яблоко, яблочко');
  await save.click();
  await page.getByText('Отправленные',{exact:true}).click();
  await page.locator('#work-head [role=tablist] button').first().click();
  await expect(mine.locator('summary').first()).toContainText('На проверке');
  expect(Object.values(mockBackend.dataset.languages.en.submissions.learner).map(s=>s.status)).toEqual(['changes','pending']);
});

test('Модератор выбирает дубль по слову и переводу без ввода ID',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('apples');
  await page.locator('#f-ru').fill('яблоко');
  await page.locator('#edit-form [type=submit]').click();
  await inlineWork(page,'mine','Отправленные');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#my-items summary').click();
  await expect(page.locator('#my-items summary')).toContainText('На проверке');
  await openApp(page,url,'teacher');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#inbox-items summary').click();
  await page.getByText('Дубль',{exact:true}).click();
  const dialog=page.locator('.review-dialog');
  await dialog.getByRole('searchbox').fill('яблоко');
  await dialog.locator('select').first().selectOption({label:'apple — яблоко'});
  await dialog.locator('select').last().selectOption({label:'apple'});
  await dialog.getByText('Отметить дублем').click();
  await expect(page.locator('#inbox-count')).toHaveText('0');
  const [entry]=Object.values(mockBackend.dataset.languages.en.submissions.learner);
  expect(entry.decision.mapping.toId).toBe('w1');
  expect(Object.keys(entry.decision.mapping.targets)).toHaveLength(3);
});

test('directPublish: moderator edits an existing record, preserves author and recovers lost acknowledgement', async ({page,mockBackend})=>{
  const catalog=mockBackend.dataset.languages.en.catalog;
  catalog.lexemes.w1.authorUid='other';
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await page.locator('#f-ru').fill('яблоко новое');
  mockBackend.loseConfirmation=true;
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  expect(catalog.lexemes.w1).toMatchObject({version:2,authorUid:'other',markup:'EN-2'});
  expect(Object.values(catalog.changes)).toMatchObject([{action:'directPublish',moderatorUid:'teacher',
    authorUid:'teacher',resultVersions:{lexemes:{w1:2}}}]);
  expect(mockBackend.dataset.languages.en.submissions).toBeUndefined();
  expect(mockBackend.dataset.users.teacher.drafts).toBeUndefined();
});

test('directPublish: publishing an edited draft leaves only the final shared version',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=en-ru]').click();
  const row=page.locator('#table-body tr').filter({hasText:'apple'});
  await row.locator('[data-action=edit]').click();
  await page.locator('#f-ru').fill('черновая версия');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-drafts').click();
  await expect(row).toContainText('черновая версия');
  await row.locator('[data-action=edit]').click();
  await page.locator('#f-ru').fill('окончательная версия');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await expect(page.locator('#badge-all')).toHaveText('(0)');
  await page.evaluate(()=>pullAllFromFirebase());
  await expect(row).toHaveCount(0);
  await page.locator('#btn-work-published').click();
  await expect(row).toContainText('окончательная версия');
});

test('directPublish: stale editor cannot overwrite another revision',async({page,mockBackend})=>{
  const catalog=mockBackend.dataset.languages.en.catalog;
  await openApp(page,'/Dictionary%20app.html','teacher');
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await page.locator('#f-ru').fill('устарело');
  catalog.lexemes.w1.version++;
  catalog.head.rev++;
  const message=page.waitForEvent('dialog').then(async d=>{const text=d.message();await d.accept();return text;});
  await page.locator('#edit-form [type=submit]').click();
  expect(await message).toContain('Конфликт версий');
  await expect(page.locator('#edit-modal')).toBeVisible();
  expect(JSON.stringify(catalog)).not.toContain('устарело');
});

test('NL outside course: incomplete draft is private, completed submission is immediately trainable only by author',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de krant');
  await page.locator('#f-ru').fill('газета');
  const dialog=page.waitForEvent('dialog').then(async d=>{const message=d.message();await d.accept();return message;});
  await page.locator('#edit-form [type=submit]').click();
  expect(await dialog).toContain('пример и его перевод');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const contains=()=>page.evaluate(()=>Account.repo.view('nl').vocab.some(c=>c.word==='de krant'));
  expect(await contains()).toBe(false);
  await page.locator('#btn-work-drafts').click();
  await page.locator('#table-body tr').filter({hasText:'de krant'}).locator('[data-action=edit]').click();
  await page.locator('#f-example').fill('{Subject:Ik} {IrregularVerb:lees} [target:de krant].');
  await page.locator('#f-example-ru').fill('Я читаю газету.');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  expect(await contains()).toBe(true);
  expect(await page.evaluate(()=>Account.repo.view('nl',{lessonId:'M21_01'}).vocab.some(c=>c.word==='de krant'))).toBe(false);
  expect(Object.values(mockBackend.dataset.languages.nl.submissions.learner)).toHaveLength(1);
  await openApp(page,'/trainer.html','other');
  expect(await contains()).toBe(false);
});

test('moderator corrects a proposal in place; original snapshot and authorship survive',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('stone');
  await page.locator('#f-ru').fill('камень!');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const lang=mockBackend.dataset.languages.en;
  const [id,entry]=Object.entries(lang.submissions.learner)[0];
  const snapshot=structuredClone(entry.proposed);
  await expect(page.locator('#table-body')).not.toContainText('stone');
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#table-body')).toContainText('Отправлено');
  await expect(page.locator('#table-body')).toContainText('камень!');
  await openApp(page,url,'teacher');
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#badge-all')).toHaveText('(0)');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#inbox-items summary').click();
  await page.getByText('✎ Исправить и опубликовать').click();
  await expect(page.locator('#f-ru')).toHaveValue('камень!');
  await page.locator('#f-ru').fill('камень');
  await page.getByRole('button',{name:'Сохранить и опубликовать',exact:true}).click();
  await expect(page.locator('#inbox-count')).toHaveText('0');
  expect(entry.proposed).toEqual(snapshot);
  expect(entry.status).toBe('approved');
  expect(lang.submissions.teacher).toBeUndefined();
  const value=lang.catalog.lexemes[entry.entityId];
  expect(value.authorUid).toBe('learner');
  expect(Object.values(value.senses)[0].ru).toEqual(['камень']);
  expect(lang.catalog.changes[entry.decision.operationId]).toMatchObject({action:'publish',
    submissionId:id,authorUid:'learner',moderatorUid:'teacher'});
  await openApp(page,url,'learner');
  await page.locator('[data-tab=en-ru]').click();
  await expect(page.locator('#table-body')).toContainText('камень');
  await expect(page.locator('#table-body')).not.toContainText('камень!');
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#badge-all')).toHaveText('(0)');
});

test('Workbench switches in place between Опубликованные, Пополнить and Ревью',async({page,mockBackend})=>{
  await openApp(page,'/Dictionary%20app.html');
  await expect(page.locator('#btn-work-published')).toHaveClass(/is-active/);
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('stone');
  await page.locator('#f-ru').fill('камень');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-work-mine').click();
  expect(page.context().pages()).toHaveLength(1);
  await expect(page).toHaveURL('/Dictionary%20app.html?mode=contribute');
  await expect(page.locator('#published-panel')).toBeHidden();
  await expect(page.locator('#work-head')).toBeVisible();
  await page.locator('#work-head [role=tablist] button').first().click();
  await page.locator('#work-head').getByPlaceholder('Поиск').fill('StOne');
  await expect(page.locator('#my-items summary')).toHaveCount(1);
  await page.locator('#btn-work-mine').click();
  expect(page.context().pages()).toHaveLength(1);
  await expect(page.locator('#work-head').getByPlaceholder('Поиск')).toHaveValue('StOne');
  await page.locator('#my-items summary').click();
  await page.locator('#my-items').getByText('Изменить',{exact:true}).click();
  await page.locator('#f-ru').fill('камешек');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await expect(page.locator('#work-head').getByPlaceholder('Поиск')).toHaveValue('StOne');
  await page.locator('#work-head').getByText('Отправленные',{exact:true}).click();
  await page.locator('#work-head [role=tablist] button').first().click();
  await expect(page.locator('#my-items summary')).toContainText('камешек');
  await page.reload();
  await expect(page.locator('#auth-form')).toBeVisible();
  await login(page,'learner');
  await expect(page.locator('#my-items')).toBeVisible();
});

test('Workbench URLs support direct login and restrict review to moderators',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url+'?mode=contribute');
  await expect(page.locator('#btn-work-mine')).toHaveClass(/is-active/);
  await expect(page.locator('#work-head').getByRole('button',{name:'Отправить на ревью (0)'})).toBeDisabled();
  await openApp(page,url+'?mode=review');
  await expect(page).toHaveURL(url);
  await expect(page.locator('#btn-work-published')).toHaveClass(/is-active/);
  await expect(page.locator('#conn-status')).toContainText('только модераторам');
  await openApp(page,url+'?mode=review','teacher');
  await expect(page.locator('#inbox')).toHaveClass(/is-active/);
  await page.locator('#btn-work-published').click();
  await expect(page).toHaveURL(url);
  await expect(page.locator('#published-panel')).toBeVisible();
  await page.locator('#inbox').click();
  expect(page.context().pages()).toHaveLength(1);
  await expect(page).toHaveURL(url+'?mode=review');
  await expect(page.locator('#work-head')).toBeVisible();
  await page.locator('#btn-work-mine').click();
  await expect(page).toHaveURL(url+'?mode=contribute');
  await expect(page.locator('#work-head').getByRole('button',{name:'Опубликовать (0)'})).toBeDisabled();
});

test('Contribute drafts expose Отправить на ревью for ready filtered drafts only',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=en-ru]').click();
  for(const [word,ru] of [['stone','камень'],['river','река']]){
    await page.locator('#btn-add-row').click();
    await page.locator('#f-word').fill(word);
    await page.locator('#f-ru').fill(ru);
    await page.locator('#btn-save-draft').click();
    await expect(page.locator('#edit-modal')).toBeHidden();
  }
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de fiets');
  await page.locator('#f-ru').fill('велосипед');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await openApp(page,url+'?mode=contribute');
  const work=page.locator('#dictionary-main');
  await expect(work.locator('header.card-surface #work-head')).toBeVisible();
  await expect(work.locator('section.card-surface#work-inline')).toBeVisible();
  await work.locator('#work-head [role=tablist] button').first().click();
  await expect(work.getByRole('button',{name:'Отправить на ревью (2)'})).toBeEnabled();
  await work.locator('#work-head').getByPlaceholder('Поиск по слову, переводу, формам или примеру...',{exact:true}).fill('stone');
  const send=work.getByRole('button',{name:'Отправить на ревью (1)'});
  await expect(send).toBeEnabled();
  await send.click();
  await expect(work.locator('#work-status')).toContainText('Отправлено на ревью: 1 · Ошибок: 0');
  await expect(work.getByRole('button',{name:'Отправить на ревью (0)'})).toBeDisabled();
  await work.locator('#work-head').getByPlaceholder('Поиск по слову, переводу, формам или примеру...',{exact:true}).fill('');
  await expect(work.getByRole('button',{name:'Отправить на ревью (1)'})).toBeEnabled();
  await work.locator('#my-items summary').filter({hasText:'river'}).click();
  await work.locator('#my-items').getByRole('button',{name:'Отправить на ревью',exact:true}).click();
  await expect(work.getByRole('button',{name:'Отправить на ревью (0)'})).toBeDisabled();
  await work.locator('#work-head').getByRole('button',{name:'Отправленные',exact:true}).click();
  await work.locator('#work-head [role=tablist] button').first().click();
  await expect(work.getByRole('button',{name:/Отправить на ревью/})).toHaveCount(0);
  await expect(work.locator('#my-items summary')).toHaveCount(2);
});

test('Edit modal shows source badge for catalog, draft, and submission records',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Общая БД');
  await expect(page.locator('#modal-source-note')).toContainText('Опубликованная запись из Общей БД');
  await page.locator('#f-ru').fill('яблоко черновик');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  const table=page.locator('#table-body');
  await expect(table).not.toContainText('яблоко черновик');
  await table.locator('tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await expect(page.locator('#f-ru')).toHaveValue('яблоко');
  await expect(page.locator('#modal-source-badge')).toHaveText('Общая БД');
  await page.locator('#btn-cancel-modal').click();
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#btn-work-drafts')).toHaveClass(/is-active/);
  await expect(page.locator('#badge-all')).toHaveText('(1)');
  await expect(table).toContainText('яблоко черновик');
  await table.locator('[data-action=edit]').click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Черновик (есть в Общей БД)');
  await page.locator('#edit-form [type=submit]').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Отправлено (есть в Общей БД)');
  await expect(table).toContainText('Отправлено');
  await page.locator('#f-ru').fill('ещё одна правка');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await expect(table).toContainText('ещё одна правка');
  await expect(table).not.toContainText('Отправлено');
  await expect(page.locator('#badge-all')).toHaveText('(1)');
  await page.locator('#btn-add-row').click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Новая запись');
  await page.locator('#btn-cancel-modal').click();
  await openApp(page,url+'?mode=review','teacher');
  const review=page.locator('#dictionary-main');
  await expect(review.locator('header.card-surface #work-head')).toBeVisible();
  await expect(review.locator('section.card-surface#work-inline')).toBeVisible();
  await review.locator('#work-head [role=tablist] button').first().click();
  await review.locator('#inbox-items summary').click();
  await review.getByText('✎ Исправить и опубликовать').click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Заявка на ревью (есть в Общей БД)');
  await page.locator('#btn-cancel-modal').click();
  await review.locator('#work-head').getByRole('button',{name:'Каталог',exact:true}).click();
  await review.locator('#inbox-items summary').first().click();
  await review.locator('#inbox-items').getByRole('button',{name:'✎ Изменить'}).first().click();
  await expect(page.locator('#modal-source-badge')).toHaveText('Общая БД');
});

test('catalog: archive and restore preserve IDs and author, pending count ignores catalog',async({page,mockBackend})=>{
  const c=mockBackend.dataset.languages.en.catalog;
  const original=structuredClone(c.lexemes.w1);
  await openApp(page,'/Dictionary%20app.html','teacher');
  await inlineWork(page,'review');
  const work=page.locator('#dictionary-main');
  await work.locator('#work-head').getByText('Каталог',{exact:true}).click();
  await work.locator('#work-head').getByPlaceholder('Поиск').fill('apple');
  await work.locator('#work-head').getByText(/^🇬🇧 EN /).click();
  const summary=work.locator('#inbox-items .review-card summary');
  await summary.click();
  await work.locator('#inbox-items').getByText('В архив',{exact:true}).click();
  await expect(summary).toHaveCount(0);
  expect(c.lexemes.w1.state).toBe('archived');
  await work.locator('#work-head').getByLabel('Активные').selectOption('Архив');
  await summary.click();
  await work.locator('#inbox-items').getByText('Восстановить',{exact:true}).click();
  await expect(summary).toHaveCount(0);
  await expect(page.locator('#inbox-count')).toHaveText('0');
  expect(c.lexemes.w1).toMatchObject({state:'active',version:3,authorUid:original.authorUid,senses:original.senses,forms:original.forms});
});

test('Review note autosave blocks bulk actions; filtered approval consumes only the displayed revision',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await page.locator('[data-tab=en-ru]').click();
  for(const name of ['garden','tree']){
    await page.locator('#btn-add-row').click();
    await page.locator('#f-word').fill(name);
    await page.locator('#f-ru').fill(name==='tree'?'дерево':'сад');
    await page.locator('#edit-form [type=submit]').click();
    await expect(page.locator('#edit-modal')).toBeHidden();
  }
  await openApp(page,url,'teacher');
  await inlineWork(page,'review');
  await page.locator('#work-head [role=tablist] button').first().click();
  const work=page.locator('#dictionary-main');
  const bulk=work.getByRole('button',{name:/Опубликовать без замечаний/});
  await expect(bulk).toContainText('(2)');
  const field=work.locator('.wb-table>tbody>tr').filter({hasText:'garden'}).getByLabel('Комментарий к записи');
  await field.fill('Уточнить пример');
  await expect(bulk).toBeDisabled();
  await expect(bulk).toBeEnabled();
  await expect(bulk).toContainText('(1)');
  const lang=mockBackend.dataset.languages.en;
  const [id,entry]=Object.entries(lang.submissions.learner)[0];
  expect(lang.reviewNotes.submission.learner[id].text).toBe('Уточнить пример');
  await work.locator('#work-head').getByPlaceholder('Поиск по слову, переводу, формам или примеру...',{exact:true}).fill('garden');
  await expect(bulk).toBeDisabled();
  await field.fill('');
  await field.blur();
  await expect(bulk).toBeEnabled();
  await bulk.click();
  await expect(page.locator('#inbox-count')).toHaveText('1');
  expect(entry.status).toBe('approved');
  expect(lang.reviewNotes.submission.learner[id]).toMatchObject({text:'',version:3});
});

test('Client 3: migrated private practice remains owner-only, and never shadows a later publication',async({page,mockBackend})=>{
  const lang=mockBackend.dataset.languages.nl,c=lang.catalog;
  const {authorUid,updatedAt,version,state,...lex}=c.lexemes.w1;
  const proposed={lexemes:{w1:lex}};
  delete c.lexemes.w1;
  mockBackend.dataset.users.learner.drafts={nl:{w1:{privatePractice:true,version:2,entityId:'w1',
    kind:'lexemes',baseVersions:{lexemes:{w1:0}},proposed,origin:'migration',updatedAt:1}}};
  const get=()=>page.evaluate(()=>Account.repo.view('nl').vocab.find(row=>row.entityId==='w1')?.ru);
  await openApp(page,'/trainer.html');
  expect(await get()).toBe('яблоко');
  await openApp(page,'/trainer.html','other');
  expect(await get()).toBeUndefined();
  const published=structuredClone(lex);
  Object.values(published.senses)[0].ru=['опубликовано'];
  c.lexemes.w1={...published,version:1,state:'active',authorUid:'teacher',updatedAt:2};
  c.head.rev++;
  await openApp(page,'/trainer.html','learner');
  expect(await get()).toBe('опубликовано');
});

test('Workbench filters and section tabs match Опубликованные; Глаголы and language select removed',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url,'teacher');
  await page.locator('[data-tab=nl-ru]').click();
  const readPubControls=()=>page.locator('#published-controls .flex-wrap').first().evaluate(row=>
    [...row.children].map(el=>({tag:el.tagName,cls:el.className,placeholder:el.getAttribute('placeholder'),label:el.getAttribute('aria-label')}))
  );
  const pubRow=await readPubControls();
  const pubTabs=await page.locator('#tabs-bar button[data-tab]').evaluateAll(els=>
    els.map(el=>({text:el.textContent.replace(/\s*\(\d+[^)]*\)/,'').trim(),cls:el.className.replace(/\bis-active\b/g,'').trim().replace(/\s+/g,' ')}))
  );
  expect(pubTabs.map(t=>t.text)).toEqual([
    'Все','🇬🇧 EN','🇳🇱 NL','🇫🇷 FR','🇬🇧 Глаголы EN','🇳🇱 Глаголы NL','🇫🇷 Глаголы FR','Фразы NL'
  ]);
  const pubFlag=pubRow[1];

  // Проверка вкладки «Все» и кнопки «Сбросить» в «Опубликованные».
  await expect(page.locator('#btn-reset-filters')).toHaveText('Сбросить');
  await page.locator('[data-tab=all]').click();
  await expect(page.locator('#btn-add-row')).toBeDisabled();
  await expect(page.locator('#btn-export-json')).toBeDisabled();
  const allTotal=Number(await page.locator('#total-count').textContent());
  expect(allTotal).toBeGreaterThan(10);
  await page.locator('#search-input').fill('apple');
  await expect(page.locator('#table-body tr')).toHaveCount(3);
  await page.locator('#btn-reset-filters').click();
  await expect(page.locator('#search-input')).toHaveValue('');
  await expect(page.locator('#visible-count')).toHaveText(String(allTotal));

  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de lamp');
  await page.locator('#f-ru').fill('лампа');
  await page.locator('#f-flagged').check();
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de stoel');
  await page.locator('#f-ru').fill('стул');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();

  for(const mode of ['mine','review']){
    await inlineWork(page,mode);
    const head=page.locator('#work-head');
    await expect(head.getByLabel('Язык файла')).toHaveCount(0);
    await expect(head.getByRole('combobox',{name:'Глаголы'})).toHaveCount(0);
    await expect(head.locator('.wb-label')).toHaveText(['Фильтры','Действия','Статус']);
    await expect(head.locator('[role=tablist] button').filter({hasText:/^🇳🇱 NL /})).toHaveClass(/\bis-active\b/);
    await expect(head.locator('.wb-filter-head .wb-label')).toHaveText('Фильтры');
    await expect(head.locator('.wb-filter-head').getByRole('button',{name:'Сбросить',exact:true})).toBeVisible();
    const wbTabs=await head.locator('[role=tablist] button').evaluateAll(els=>
      els.map(el=>({text:el.textContent.replace(/\s*\(\d+\)/,'').trim(),cls:el.className.replace(/\bis-active\b/g,'').trim().replace(/\s+/g,' ')}))
    );
    expect(wbTabs).toEqual(pubTabs);

    const rows=head.locator('.wb-filters');
    await expect(rows).toHaveCount(mode==='review'?2:1);
    const row1=await rows.nth(0).evaluate(row=>
      [...row.children].map(el=>({tag:el.tagName,type:el.getAttribute('type'),placeholder:el.getAttribute('placeholder'),label:el.getAttribute('aria-label'),cls:el.className}))
    );
    expect(row1.map(c=>c.tag)).toEqual(['INPUT','BUTTON','SELECT','SELECT','SELECT']);
    expect(row1[0].placeholder).toBe(pubRow[0].placeholder);
    expect(row1[1]).toMatchObject({label:pubFlag.label,cls:pubFlag.cls});
    expect(row1.slice(2).map(c=>c.label)).toEqual(['Категория','Урок','Сортировка']);
    expect(row1.slice(2).map(c=>c.cls)).toEqual([pubRow[2].cls,pubRow[3].cls,pubRow[4].cls]);

    if(mode==='mine'){
      await expect(page.locator('#my-items summary')).toHaveCount(2);
      await rows.nth(0).getByRole('button',{name:'Только отмеченные записи'}).click();
      await expect(rows.nth(0).getByRole('button',{name:'Только отмеченные записи'})).toHaveAttribute('aria-pressed','true');
      await expect(page.locator('#my-items summary')).toHaveCount(1);
      await expect(page.locator('#my-items summary')).toContainText('de lamp');
      await head.locator('.wb-filter-head').getByRole('button',{name:'Сбросить',exact:true}).click();
      await expect(page.locator('#my-items summary')).toHaveCount(2);
      await expect(rows.nth(0).getByRole('button',{name:'Только отмеченные записи'})).toHaveAttribute('aria-pressed','false');
    } else {
      await expect(rows.nth(1).getByRole('combobox',{name:'Автор'})).toBeVisible();
      await expect(rows.nth(1).getByLabel('С',{exact:true})).toBeVisible();
      await expect(rows.nth(1).getByLabel('По',{exact:true})).toBeVisible();
    }
  }
});

test('Выгрузить в БД retries offline outbox writes and submits/publishes ready drafts after confirm',async({page,mockBackend})=>{
  const url='/Dictionary%20app.html';
  await openApp(page,url);
  await expect(page.locator('#btn-upload-db')).toHaveText('⬆ Выгрузить в БД');
  await page.locator('#btn-upload-db').click();
  await expect(page.locator('#conn-status')).toContainText('Локальных изменений для отправки нет');

  // 1) Offline flag write stays in IndexedDB outbox until «Выгрузить в БД».
  await page.locator('[data-tab=en-ru]').click();
  mockBackend.offline=true;
  await page.locator('#table-body tr').filter({hasText:'apple'}).locator('[data-action=edit]').click();
  await page.locator('#f-flagged').check();
  const offlineAlert=page.waitForEvent('dialog').then(async d=>{const m=d.message();await d.accept();return m;});
  await page.locator('#btn-save-draft').click();
  expect(await offlineAlert).not.toContain('Запись');
  await page.locator('#btn-cancel-modal').click();
  expect(mockBackend.dataset.users.learner.flags.en?.w1?.value).toBeUndefined();
  mockBackend.offline=false;
  await page.locator('#btn-upload-db').click();
  await expect.poll(()=>mockBackend.dataset.users.learner.flags.en?.w1?.value).toBe(true);
  await expect(page.locator('#conn-status')).toContainText('Локальных изменений для отправки нет');

  // 2) Ready draft + incomplete draft: cancel leaves draft, confirm submits ready only.
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('cloud');
  await page.locator('#f-ru').fill('облако');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  await page.locator('[data-tab=nl-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('de wolk');
  await page.locator('#f-ru').fill('туча');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  expect(mockBackend.dataset.languages.en.submissions).toBeUndefined();

  page.once('dialog',d=>d.dismiss());
  await page.locator('#btn-upload-db').click();
  await expect(page.locator('#conn-status')).toContainText('Отправка черновиков отменена (готовых: 1)');
  await expect(page.locator('#conn-status')).toContainText('Не готово (остались черновиками): 1');
  expect(mockBackend.dataset.languages.en.submissions).toBeUndefined();

  page.once('dialog',d=>d.accept());
  await page.locator('#btn-upload-db').click();
  await expect(page.locator('#conn-status')).toContainText('Отправлено на ревью: 1');
  await expect(page.locator('#conn-status')).toContainText('Не готово (остались черновиками): 1');
  expect(Object.values(mockBackend.dataset.languages.en.submissions.learner)).toHaveLength(1);

  // 3) Moderator confirms publishing a ready draft directly into the shared catalog.
  await openApp(page,url,'teacher');
  await page.locator('[data-tab=en-ru]').click();
  await page.locator('#btn-add-row').click();
  await page.locator('#f-word').fill('sun');
  await page.locator('#f-ru').fill('солнце');
  await page.locator('#btn-save-draft').click();
  await expect(page.locator('#edit-modal')).toBeHidden();
  expect(JSON.stringify(mockBackend.dataset.languages.en.catalog)).not.toContain('sun');
  page.once('dialog',d=>d.accept());
  await page.locator('#btn-upload-db').click();
  await expect(page.locator('#conn-status')).toContainText('Опубликовано: 1');
  expect(JSON.stringify(mockBackend.dataset.languages.en.catalog)).toContain('sun');
  await expect(page.locator('#table-body')).toContainText('солнце');
  await page.locator('#btn-work-drafts').click();
  await expect(page.locator('#table-body')).not.toContainText('солнце');
  await expect(page.locator('#badge-all')).toHaveText('(0)');
});
