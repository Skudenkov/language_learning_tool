import { test, expect, openApp, seed, inlineWork } from './fixtures.js';

async function dictionary(page,uid='teacher'){
  await openApp(page,'/Dictionary%20app.html',uid);
  await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
}
const allSections=page=>page.locator('#work-head [role=tablist] button').first().click();

test('merging verbs remaps examples and nested links, retaining an unmatched form separately',async({page,mockBackend})=>{
  const forms={v1:'get',v2:'got',v3:'gotten'};
  seed(page,'Irregular_verbs_en',{verbs:[
    {id:'old',lemma:'get',ru:'получить',forms,examples:[{text:'I get it.',ru:'Я понял.'}]},
    {id:'main',lemma:'get',ru:'получить',forms:{...forms,v3:'got'}}
  ]});
  const c=mockBackend.dataset.languages.en.catalog;
  const from=c.lexemes.old,to=c.lexemes.main;
  const example=Object.values(from.examples)[0];
  const oldForm=from.grammar.slots.v3[0];
  c.sentences[example.sentenceId].targets={1:{lexemeId:'old',senseId:example.senseId}};
  await dictionary(page);
  await inlineWork(page,'review','Каталог');
  await allSections(page);
  const card=page.locator('#inbox-items details').filter({hasText:'get — получить'}).first();
  await card.locator('summary').click();
  await card.getByText('Объединить',{exact:true}).click();
  const dialog=page.locator('dialog.review-dialog');
  await dialog.getByText('Отмена',{exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(from.state).toBe('active');
  await page.evaluate(async()=>{
    const pending=CourseEditor.merge('en','old');
    const dialog=document.querySelector('dialog.review-dialog');
    const select=dialog.querySelector('select');
    select.value='0';
    select.onchange();
    for(const field of [...dialog.querySelectorAll('select')].slice(1))if(!field.value)field.value='+';
    dialog.close('confirm');
    await pending;
  });
  const result=c.lexemes.main;
  expect(c.lexemes.old.state).toBe('archived');
  expect(c.aliases.lexemes.old.toId).toBe('main');
  expect(result.grammar.slots.v3).toEqual([...to.grammar.slots.v3,oldForm]);
  expect(Object.values(result.examples)[0].senseId).toBe(Object.keys(to.senses)[0]);
  expect(c.sentences[example.sentenceId].targets[1]).toEqual({lexemeId:'main',senseId:Object.keys(to.senses)[0]});
});

test('cancelling a duplicate decision leaves a task pending; confirming maps every stage',async({page,mockBackend})=>{
  seed(page,'Sentence_tasks_nl',[{id:'main',build:{prompt:'Начни с Ik',answers:['Ik ga.']},write:{prompt:'Напиши',answers:['Ga!']}}]);
  const nl=mockBackend.dataset.languages.nl;
  nl.submissions={learner:{Q:{entityId:'copy',kind:'tasks',status:'pending',authorUid:'learner',createdAt:1,
    origin:'import',baseVersions:{tasks:{copy:0}},proposed:{tasks:{copy:structuredClone(nl.catalog.tasks.main)}}}}};
  await dictionary(page);
  await inlineWork(page,'review');
  await allSections(page);
  const inbox=page.locator('#inbox-items'),head=page.locator('#work-head');
  await expect(inbox.locator('summary')).toHaveCount(1);
  await head.getByLabel('Все заявки').selectOption({index:1});
  await expect(inbox).toContainText('Нет заявок');
  await head.getByLabel('Все заявки').selectOption('');
  await head.getByLabel('Автор',{exact:true}).selectOption({index:1});
  await head.getByLabel('Источник').selectOption('Импорт JSON');
  await inbox.locator('summary').click();
  const duplicate=inbox.getByText('Дубль',{exact:true});
  await duplicate.click();
  const dialog=page.locator('dialog.review-dialog');
  await dialog.getByText('Отмена').click();
  await expect(dialog).toHaveCount(0);
  expect(nl.submissions.learner.Q.status).toBe('pending');
  await duplicate.click();
  await dialog.locator('select').selectOption({index:1});
  await dialog.getByText('Отметить дублем').click();
  await expect(page.locator('#inbox-count')).toHaveText('0');
  expect(nl.submissions.learner.Q.decision.mapping).toEqual({toId:'main',targets:{
    'task:copy:build':'task:main:build','task:copy:write':'task:main:write'}});
  await head.getByText('Решения',{exact:true}).click();
  await allSections(page);
  await expect(inbox).toContainText('Основная запись');
});

test('catalog sorting, date bounds, filters, column visibility and speech act on the displayed rows',async({page,mockBackend})=>{
  await dictionary(page);
  await inlineWork(page,'review','Каталог');
  const head=page.locator('#work-head'),table=page.locator('#inbox-items');
  const rows=table.locator('tbody tr');
  await expect(rows).toHaveCount(4);
  const sort=head.getByLabel('Сортировка',{exact:true});
  for(const [value,word] of [['A → Z','apple'],['Z → A','water']]){
    await sort.selectOption(value);
    await expect(rows.first().locator('summary')).toContainText(word);
  }
  await page.evaluate(()=>{
    const r=Account.repo,c=r.catalog.nl.lexemes;
    const goal=k=>CourseCatalog.target('sense',Object.keys(c[k].senses)[0],'recognition');
    r.queue.local.nl={[goal('w2')]:{difficulty:10,stability:1}};
    window.spoken=[];
    speakText=(...args)=>window.spoken.push(args);
  });
  await sort.selectOption('Сложные сверху');
  await expect(rows.first().locator('summary')).toContainText('book');
  await rows.first().locator('[title=Озвучить]').click();
  expect(await page.evaluate(()=>window.spoken)).toEqual([['book','nl-NL']]);
  await sort.selectOption('Слабые сверху');
  await expect(rows).toHaveCount(4);
  const settings=page.locator('.wb-settings');
  await settings.locator('summary').click();
  const toggle=settings.locator('input:not(:disabled)').first();
  const headers=table.locator(':scope > thead th');
  const count=await headers.count();
  await toggle.click();
  await expect(headers).toHaveCount(count-1);
  await toggle.click();
  const second=await headers.nth(1).textContent();
  await settings.locator('.wb-col-item').nth(1).locator('button').click();
  await expect(headers.first()).toHaveText(second);
  for(const [label,value] of [['С','2099-01-01'],['По','1900-01-01']]){
    const date=head.getByLabel(label,{exact:true});
    await date.fill(value);
    await expect(table).toContainText('Нет записей');
    await date.fill('');
    await expect(rows).toHaveCount(4);
  }
  for(const [label,value] of [['Источник','Импорт JSON'],['Замечания','С замечаниями'],['Совпадения','Полные дубли']]){
    const filter=head.getByLabel(label,{exact:true});
    await filter.selectOption(value);
    await expect(table).toContainText('Нет записей');
    await filter.selectOption('');
  }
  await head.getByLabel('Совпадения',{exact:true}).selectOption('Нет совпадений');
  await expect(rows).toHaveCount(4);
  await head.getByLabel('Категория',{exact:true}).selectOption('Еда');
  await expect(rows).toHaveCount(2);
  await head.getByLabel('Урок',{exact:true}).selectOption({index:1});
  await head.getByLabel('Только отмеченные записи').click();
  await expect(table).toContainText('Нет записей');
  await head.getByLabel('Только отмеченные записи').click();
  await expect(rows).toHaveCount(2);
});

test('member workbench handles cancelled, malformed and valid JSON without enabling moderation',async({page,mockBackend})=>{
  await dictionary(page,'learner');
  expect(await page.evaluate(()=>{Workbench.open('review');return Workbench.attach();})).toBe(false);
  await expect(page.locator('#work-head')).toBeHidden();
  await inlineWork(page);
  await allSections(page);
  const files=page.locator('#work-head input[type=file]'),status=page.locator('#work-status');
  const upload=(i,data)=>files.nth(i).setInputFiles({name:'input.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  for(const i of [0,1]){
    await files.nth(i).dispatchEvent('change');
    await upload(i,{lang:'unknown'});
    await expect(status).toContainText('Нужен JSON');
    await expect(files.nth(i)).toBeEnabled();
  }
  await upload(1,{lang:'en',words:['apple','absent']});
  await expect(status).toContainText('Сверка завершена');
  const batch=Object.entries(mockBackend.dataset.users.learner.exports).find(([,v])=>v.mode==='generate')[0];
  await upload(0,{lang:'en',batch,entries:[{kind:'vocab',markup:'EN-2',word:'absent',ru:'отсутствующий'}]});
  await expect(status).toContainText('Обновлено: 1 · Пропущено: 0 · Ошибок: 0');
  await page.locator('#work-head').getByText('Отправленные',{exact:true}).click();
  await allSections(page);
  await expect(page.locator('#my-items')).toContainText('absent');
});

test('linked task edits preserve sibling senses, inherited lessons, grammar and distinct example IDs',async({page,mockBackend})=>{
  await dictionary(page,'learner');
  const proposal=await page.evaluate(()=>{
    const catalog=Account.repo.catalog.nl,verb=catalog.lexemes.nl1;
    const [{sentenceId}]=Object.values(verb.examples);
    verb.senses.extra={ru:['приезжать'],lessonId:'M21_02'};
    catalog.tasks={linked:{order:2,stages:{build:{prompt:'Kom',sentenceId},write:{prompt:'Schrijf',answers:['Kom!']}}},
      hidden:{state:'archived'},unrelated:{stages:{write:{links:[{lexemeId:'w1'}]}}}};
    openEditModal(0,null,'irr-nl');
    const root=document.querySelector('#modal-fields');
    function change(target,value){
      target.value=value;
      target.dispatchEvent(new Event(target.tagName==='SELECT'?'change':'input',{bubbles:true}));
    }
    const input=(label,value)=>change(root.querySelector('[aria-label="'+label+'"]'),value);
    const section=name=>[...root.querySelectorAll('summary')].find(el=>el.textContent.startsWith(name)).parentElement;
    change(section('Значение').querySelector('select'),'');
    change(section('Формы и варианты').querySelector('select'),'M21_02');
    change(section('Связанное задание').querySelector('select'),'M21_01');
    input('Порядок задания','8');
    input('Неверные варианты · по одному на строку','kam\n\n kwamde ');
    const linked=section('Связанное задание');
    for(const [name,value] of [['Время','OTT'],['Формы · по одной на строку','komen\nkom'],['Ответы · по одному на строку','Kom!\n\nKom hier!']])
      change(linked.querySelector('[aria-label="'+name+'"]'),value);
    const add=[...root.querySelectorAll('button')].find(b=>b.textContent==='Добавить пример');
    add.click();
    const detail=section('Новый пример');
    change(detail.querySelector('textarea'),'Wij [verb:komen].');
    change(detail.querySelectorAll('textarea')[1],'Мы приходим.');
    const slot=[...root.querySelectorAll('[data-slot-nl]')].find(el=>!el.value);
    slot.value='Ik [verb:kwam].';
    root.querySelector('[data-slot-ru="'+slot.dataset.slotNl+'"]').value='Я пришёл.';
    const proposed={lexemes:{nl1:structuredClone(verb)}};
    state.applyRecordEdits(proposed,{});
    return proposed;
  });
  const verb=proposal.lexemes.nl1;
  expect(verb.grammar.distractors).toEqual(['kam','kwamde']);
  expect(verb.senses.extra).toMatchObject({outsideCourse:true});
  expect(verb.senses.extra.lessonId).toBeUndefined();
  expect(proposal.tasks.linked).toMatchObject({order:8,lessonId:'M21_01',stages:{
    build:{answers:['Kom!','Kom hier!'],grammar:['OTT',['komen','kom'],'']}}});
  expect(Object.keys(proposal.tasks)).toEqual(['linked']);
  expect(Object.values(verb.examples).map(v=>v.order).sort()).toEqual([0,1,2,3]);
  expect(Object.values(proposal.sentences).map(v=>v.text)).toEqual(expect.arrayContaining(['Wij [verb:komen].','Ik [verb:kwam].']));
});

test('a review card compares standalone sentences once and includes secondary task changes',async({page,mockBackend})=>{
  await dictionary(page);
  const result=await page.evaluate(()=>{
    const c=Account.repo.catalog.nl;
    c.sentences.extra={text:'Oud',ru:'Старое'};
    const lex=structuredClone(c.lexemes.nl1);
    lex.grammar.conjugation={past:'kwam',present:{ik:'kom'},other:null};
    lex.grammar.hasPerfectum=false;
    lex.grammar.slots.custom=[lex.lemmaFormId];
    delete lex.grammar.auxiliary;
    lex.examples.broken={sentenceId:'gone',order:3};
    const entry={kind:'lexemes',entityId:'nl1',origin:'editor: другая форма',status:'pending',
      proposed:{lexemes:{nl1:lex},sentences:{extra:{text:'Nieuw',ru:'Новое'},fresh:{text:'Ook',ru:'Тоже'}},
        tasks:{linked:{topic:'Тема',lessonId:'basic',stages:{build:{prompt:'Ik ga.'}}}}}};
    const card=DictionaryReview.card(document.createElement('div'),'nl',entry,c);
    card.open=true;card.ontoggle();card.ontoggle();
    return {text:card.textContent,tables:card.querySelectorAll('table').length};
  });
  expect(result.tables).toBe(4);
  for(const text of ['другая форма','Также изменится','Oud','Nieuw','Тоже','Нет текста примера','present · ik'])expect(result.text).toContain(text);
});
