import {inlineWork} from './fixtures.js';
import {seed,openApp} from './fixtures.js';
import { test, expect } from './fixtures.js';

function jsonFile(data) {
  return { name: 'items.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) };
}

test.describe('dictionary UI/E2E', () => {
  test.beforeEach(async ({ page, mockBackend }) => {
    await openApp(page,'/Dictionary%20app.html');
    await page.addStyleTag({ content: '.hidden { display: none !important; }' });
    await expect(page.locator('#tabs-bar')).toBeVisible();
  });

  test('вкладки слов, глаголов и предложений, поиск, фильтр и сортировка', async ({ page }) => {
    await expect(page.locator('#tabs-bar [data-tab]')).toHaveCount(8);
    await page.locator('#search-input').fill('apple');
    await expect(page.locator('#search-input')).toHaveValue('apple');
    await page.locator('#search-input').fill('');
    await expect(page.locator('#filter-select')).toBeVisible();
    await page.locator('#sort-select').selectOption('default');
    for (const tab of ['all', 'en-ru', 'nl-ru', 'fr-ru', 'irr-en', 'irr-nl', 'irr-fr', 'sentences-nl']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await expect(page.locator(`[data-tab="${tab}"]`)).toHaveClass(/is-active/);
    }
  });

  test('«Все» и каждая вкладка отделяют личные версии от общих без повторной загрузки', async ({page,mockBackend}) => {
    const task={prompt:'Мы идём.',answers:['Wij gaan.']};
    seed(page,'Sentence_tasks_nl',[{topic:'Урок',build:task,write:task}]);
    const drafts=mockBackend.dataset.users.learner.drafts={};
    for(const [lang,{catalog}] of Object.entries(mockBackend.dataset.languages)) {
      drafts[lang]={};
      for(const irregular of [false,true]) {
        const [entityId,original]=Object.entries(catalog.lexemes).find(([,v])=>!!v.grammar.irregular===irregular);
        const item=structuredClone(original);
        Object.values(item.senses)[0].ru=['Личная версия '+lang];
        drafts[lang][entityId]={entityId,kind:'lexemes',version:1,baseVersions:{lexemes:{[entityId]:1}},
          proposed:{lexemes:{[entityId]:item}}};
      }
    }
    const [entityId,original]=Object.entries(mockBackend.dataset.languages.nl.catalog.tasks)[0];
    drafts.nl[entityId]={entityId,kind:'tasks',version:1,baseVersions:{tasks:{[entityId]:1}},
      proposed:{tasks:{[entityId]:{...original,topic:'Личная версия задания'}}}};
    await page.evaluate(()=>pullAllFromFirebase());
    const before=mockBackend.requests.length;
    await page.locator('[data-tab=all]').click();
    const rows=page.locator('#table-body tr').filter({hasText:'Личная версия'});
    await expect(rows).toHaveCount(0);
    await page.locator('#btn-work-drafts').click();
    await expect(page.locator('#badge-all')).toHaveText('(7)');
    await expect(rows).toHaveCount(7);
    await page.locator('#search-input').fill('Личная версия fr');
    await expect(rows).toHaveCount(2);
    await page.locator('#btn-reset-filters').click();
    for(const tab of ['en-ru','nl-ru','fr-ru','irr-en','irr-nl','irr-fr','sentences-nl']) {
      await page.locator('[data-tab="'+tab+'"]').click();
      await expect(page.locator('#badge-'+tab)).toHaveText('(1)');
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('Черновик');
    }
    await page.locator('#btn-work-published').click();
    await expect(page.locator('#table-body')).toContainText('Урок');
    await expect(rows).toHaveCount(0);
    expect(mockBackend.requests).toHaveLength(before);
  });

  test('добавление, редактирование и изоляция черновика', async ({ page }) => {
    await page.locator('[data-tab="en-ru"]').click();
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#edit-modal')).toBeVisible();
    await expect(page.locator('#f-word')).toBeVisible();
    await page.locator('#f-word').fill('tree');
    await page.locator('#f-ru').fill('дерево');
    const save = page.locator('#btn-save-draft');
    await save.click();
    const row = page.locator('#table-body tr').filter({ hasText: 'tree' });
    await expect(page.locator('#edit-modal')).toBeHidden();
    await expect(row).toHaveCount(0);
    await page.locator('#btn-work-drafts').click();
    await expect(row).toContainText('дерево');
    await row.locator('[data-action=edit]').click();
    await page.locator('#f-ru').fill('древо');
    await save.click();
    await expect(row).toContainText('древо');
    await expect(row.locator('[data-action=delete],[data-action=archive]')).toHaveCount(0);
    await openApp(page);
    await page.locator('[data-tab=en-ru]').click();
    await expect(row).toHaveCount(0);
    await page.locator('#btn-work-drafts').click();
    await expect(row).toContainText('древо');
  });

  for (const [tab,field,word] of [['nl-ru','word','de zeilboot'],['irr-nl','lemma','wegvaren']]) {
    test(tab+': «Без урока» — фильтр, сохранение и назначение урока позже', async ({ page }) => {
      await page.locator('[data-tab="'+tab+'"]').click();
      await page.locator('#btn-add-row').click();
      await page.locator('#f-'+field).fill(word);
      await page.locator('#f-ru').fill('перевод');
      const save=page.locator('#btn-save-draft');
      await save.click();
      await expect(page.locator('#conn-status')).toContainText('Сохранено без урока');
      await page.locator('#btn-work-drafts').click();
      await page.locator('#filter-select').selectOption({label:'Без урока'});
      const row=page.locator('#table-body tr').filter({hasText:word});
      await expect(row).toContainText('Без урока');
      await row.locator('[data-action=edit]').click();
      await expect(page.locator('#modal-source-badge')).toHaveText('Черновик');
      await page.locator('#btn-cancel-modal').click();
      const draft=page.locator('#my-items details').filter({hasText:word});
      await expect(draft.locator('button').filter({hasText:'Отправить на ревью'})).toHaveCount(0);
      await inlineWork(page);
      await page.locator('#work-head [role=tablist] button').first().click();
      await draft.locator('summary').click();
      await expect(draft).toContainText('Укажите урок');
      await draft.getByText('Изменить',{exact:true}).click();
      await page.locator('#f-lesson').selectOption('1 Mond (2.1)');
      await save.click();
      await expect(row).toHaveCount(0);
      await expect(draft.locator('button').filter({hasText:'Отправить на ревью'})).toHaveCount(0);
      await page.locator('#btn-work-drafts').click();
      await page.locator('#filter-select').selectOption('all');
      await expect(row).toContainText('1 Mond (2.1)');
    });
  }

  test('урок 274 слов NL загружается из БД, снятие затрагивает одно значение', async ({ page }) => {
    const words = Array.from({ length: 274 }, (_, i) => ({
      id: 'nl-' + i, word: 'woord ' + i, ru: 'слово ' + i, lesson: '1 Mond (2.1)',
      fsrs: { recognition: { reps: i }, spelling: { reps: 2 } }
    }));
    seed(page,'Nl_vocab_trainer',{words});
    await page.locator('#btn-pull-all').click();
    await expect(page.locator('#badge-nl-ru')).toHaveText('(274)');
    await page.locator('[data-tab="nl-ru"]').click();
    await expect(page.getByRole('cell', { name: '1 Mond (2.1)', exact: true })).toHaveCount(274);
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('#f-lesson')).toHaveValue('1 Mond (2.1)');
    await page.locator('#f-lesson').selectOption('');
    await page.locator('#edit-form button[type=submit]').click();
    await expect(page.locator('#edit-modal')).toBeHidden();
    await expect(page.getByRole('cell',{name:'1 Mond (2.1)',exact:true})).toHaveCount(274);
    await page.locator('#btn-work-drafts').click();
    await expect(page.locator('#badge-nl-ru')).toHaveText('(1)');
    await expect(page.locator('#table-body')).toContainText('Отправлено');
    await expect(page.getByRole('cell',{name:'Вне курса',exact:true})).toHaveCount(1);
    await page.locator('#btn-add-row').click();
    await expect(page.locator('#f-lesson')).toHaveValue('');
  });

  test('общий список из 24 уроков, перенос старых названий и выбор урока без заданий', async ({ page }) => {
    const titles = ['Mond', 'Schrif'].flatMap(track =>
      Array.from({ length: 12 }, (_, i) => `${i + 1} ${track} (2.1)`));
    await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
    await page.locator('[data-tab="nl-ru"]').click();
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('select#f-lesson option')).toHaveText(['Вне курса', ...titles]);
    await page.locator('#f-lesson').selectOption('12 Schrif (2.1)');
    await page.locator('#edit-form button[type=submit]').click();
    await expect(page.locator('#edit-modal')).toBeHidden();
    await page.locator('#btn-work-drafts').click();
    await expect(page.locator('#table-body tr').first()).toContainText('12 Schrif (2.1)');
    await page.locator('#btn-work-published').click();

    await page.locator('[data-tab="sentences-nl"]').click();
    const sources = ['Scr3 · Een dag uit mijn leven', undefined, 'Scr4 · Wie was dat?',
      'M4 · Helemaal zen', 'M6 · Artiesten in beeld', 'Hoofdstuk 7 · De dag van een vrijwilliger'];
    const tasks = sources.map((source, i) => {
      const task = { prompt: 'Я читаю ' + i, answers: ['Ik lees.'], hint: '' };
      return { markup:'NL-2', source, build: task, write: task, topic: 'Тема ' + i };
    });
  seed(page,'Sentence_tasks_nl',tasks);
    await page.evaluate(()=>pullAllFromFirebase());
    await expect(page.locator('#filter-select option')).toHaveText([
      'Все уроки', '4 Mond (2.1)', '6 Mond (2.1)', '3 Schrif (2.1)', '4 Schrif (2.1)', 'Базовые конструкции'
    ]);
    await page.locator('#filter-select').selectOption('3 Schrif (2.1)');
    await expect(page.locator('#table-body tr')).toHaveText([/Тема 0/, /Тема 5/]);
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('select#f-source option')).toHaveText(['Базовые конструкции', ...titles]);
    await expect(page.locator('#f-source')).toHaveValue('3 Schrif (2.1)');
    await page.locator('#btn-edit-meta-names').click();
    await expect(page.locator('select#meta-edit-source option')).toHaveText(['Базовые конструкции', ...titles]);
    await page.locator('#meta-edit-source').selectOption('7 Mond (2.1)');
    await page.locator('#btn-save-meta-modal').click();
    await page.locator('#btn-cancel-modal').click();
    await page.locator('#table-body [data-action="edit"]').first().click();
    await expect(page.locator('#f-source')).toHaveValue('3 Schrif (2.1)');
    await page.locator('#f-source').selectOption('12 Mond (2.1)');
    await page.locator('#edit-form button[type=submit]').click();
    await expect(page.locator('#edit-modal')).toBeHidden();
    await expect(page.locator('#table-body tr')).toHaveText([/Тема 0/, /Тема 5/]);
    await page.locator('#btn-work-drafts').click();
    await expect(page.locator('#table-body tr')).toHaveText([/Тема 0/]);
    const saved = await page.evaluate(() => state.data['sentences-nl']);
    expect(saved.map(item => item.source)).toEqual([
      '12 Mond (2.1)'
    ]);
  });

  test('старый обмен отклоняется без записи',async({page,mockBackend})=>{
    for(const data of [[{word:'x'}],{words:[{word:'x'}]},{build:{}}]){
      await page.setInputFiles('#file-import',jsonFile(data));
      await expect(page.locator('#import-status')).toContainText('Нужен JSON нового формата');
    }
    expect(mockBackend.dataset.users.learner.drafts).toBeUndefined();
  });

  test('локальный кэш и pull/push backend', async ({ page }) => {
    await page.locator('#search-input').fill('apple');
    await openApp(page);
    await expect(page.locator('#search-input')).toHaveValue('');
    await page.locator('#btn-pull-all').click();
    await expect(page.locator('#conn-status')).toContainText('Данные обновлены');
    await expect(page.locator('#btn-push-tab')).toHaveCount(0);
  });
});
