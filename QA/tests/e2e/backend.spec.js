import { test, expect, openApp, login } from './fixtures.js';

test('MU-01: successful Auth followed by an RTDB rules denial identifies the blocked step',async({page,mockBackend})=>{
  await page.route('**/members/learner.json*',r=>r.fulfill({status:401,json:{error:'Permission denied'}}));
  await page.goto('/trainer.html');
  await page.locator('#auth-email').fill('learner@example.invalid');
  await page.locator('#auth-password').fill('mock');
  await page.locator('#btn-auth-submit').click();
  await expect(page.locator('#auth-error')).toContainText('проверить членство в группе (HTTP 401)');
  await expect(page.locator('#auth-password')).toHaveValue('');
  expect(mockBackend.requests).toHaveLength(0);
});

test('MU-01: no membership, no fallback to root or cached credentials',async({page,mockBackend})=>{
  mockBackend.tree.members.learner.active=false;
  await page.addInitScript(()=>localStorage.setItem('language_learning_trainer_preferences_v1',JSON.stringify({backendUrl:'https://example.invalid',firebasePassword:'obsolete',custom:123})));
  await page.goto('/trainer.html');
  await expect(page.locator('#auth-password')).toHaveValue('');
  await page.locator('#auth-email').fill('learner@example.invalid');
  await page.locator('#auth-password').fill('mock');
  await page.locator('#btn-auth-submit').click();
  await expect(page.locator('#auth-error')).toContainText('закрыт');
  expect(mockBackend.requests.map(r=>r.path)).toEqual(['members/learner']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('language_learning_trainer_preferences_v1')))).toEqual({custom:123});
});

test('MU-03: disabling access hides loaded data; same UID regains local answers',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  await page.locator('#btn-dont-know').click();
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
  mockBackend.tree.members.learner.active=false;
  await page.route('**/flags.json*',r=>r.fulfill({status:403,json:{}}),{times:1});
  await page.locator('#btn-fb-pull').dispatchEvent('click');
  await expect(page.locator('#auth-screen')).toBeVisible();
  await expect(page.locator('#prompt-main')).not.toContainText('apple');
  mockBackend.tree.members.learner.active=true;
  await login(page);
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 1');
});

test('MU-13: lost HTTP confirmation; offline 45; no double review',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  mockBackend.offline=true;
  await page.evaluate(async()=>{
    const r=Account.repo,c=r.view('en').vocab[0];
    for(let i=0;i<45;i++)await r.record({eventId:'E_'+i,presentationId:'P_'+i,lang:'en',mode:'en-ru',sessionKind:'normal',entityId:c.entityId,
      entityVersion:1,occurredAt:Date.now()+i,schedulerVersion:1,requestRetention:0.9,effects:{[c.targets.recognition]:{rating:3,correct:true}}});
    await r.flush();
  });
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 45');
  mockBackend.offline=false;
  mockBackend.loseConfirmation=true;
  await page.evaluate(()=>Account.repo.flush());
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 45');
  await openApp(page);
  await expect(page.locator('#mu-status')).toContainText('Ответы, сохраненные локально и не загруженные в Облако: 5');
  const h=mockBackend.dataset.users.learner.learning;
  expect(Object.keys(h.batches)).toHaveLength(2);
  expect(Object.keys(h.eventIds)).toHaveLength(40);
  expect(Object.values(h.progress.en)[0].reps).toBe(40);
  expect(await page.evaluate(()=>Account.repo.view('en').vocab[0].fsrs.recognition.reps)).toBe(45);
  await expect(page.locator('#stat-correct')).toHaveText('45');
  await expect(page.locator('#stat-accuracy')).toHaveText('100%');
});

test('MU-17: failed IndexedDB probe prevents training',async({page,mockBackend})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'indexedDB',{value:null}));
  await page.goto('/trainer.html');
  await page.locator('#auth-email').fill('learner@example.invalid');
  await page.locator('#auth-password').fill('mock');
  await page.locator('#btn-auth-submit').click();
  await expect(page.locator('#auth-error')).toContainText('IndexedDB');
  expect(mockBackend.requests.some(r=>r.method!=='GET')).toBe(false);
});

test('MU-11: single change downloads only one lexeme; visible question remains frozen',async({page,mockBackend})=>{
  await openApp(page,'/trainer.html');
  const [key,original]=await page.evaluate(()=>[state.currentItem.entityId,state.currentTask.correctText]);
  mockBackend.requests.length=0;
  const c=mockBackend.dataset.languages.en.catalog;
  Object.values(c.lexemes[key].senses)[0].ru=['<b>исправлено</b>'];
  c.head.rev++;
  c.changes={O_1:{rev:c.head.rev,paths:{lexemes:{[key]:true}}}};
  await page.evaluate(()=>pullFromBackend());
  console.log('one change: requests/bytes',mockBackend.requests.length,mockBackend.requests.reduce((sum,r)=>sum+r.bytes,0));
  expect(await page.evaluate(()=>state.currentTask.correctText)).toBe(original);
  expect(mockBackend.requests.filter(r=>r.path.includes('/lexemes')).map(r=>r.path)).toEqual(['datasets/test/languages/en/catalog/lexemes/'+key]);
  expect(mockBackend.requests.every(r=>r.method==='GET')).toBe(true);
  await openApp(page,'/Dictionary%20app.html');
  await page.locator('[data-tab=en-ru]').click();
  await expect(page.locator('#table-body')).toContainText('<b>исправлено</b>');
  await expect(page.locator('#table-body b')).toHaveCount(0);
});
