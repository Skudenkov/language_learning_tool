import { expect, it, vi } from 'vitest';
import { trainer } from './classic.js';

function element(value = '') {
  return {
    value, setAttribute(k,v) {this[k]=v;}, after:vi.fn(), append(...items){this.children.push(...items);}, contains:()=>true, focus:vi.fn(), remove:vi.fn(), dataset: {}, style: {}, children: [], options: [],
    classList: { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() },
    appendChild(child) { this.children.push(child); },
    add(option) { this.options.push(option); },
    replaceChildren(...options) { this.options = options; },
    addEventListener(type, fn) { this[type] = fn; },
    getAttribute() { return this.value; },
    querySelector: () => null
  };
}

function screen(ids = [], groups = {}) {
  const nodes = Object.fromEntries(ids.map(id => [id, element()]));
  const document = { ...element(), cookie: '', documentElement: element(),
    getElementById: id => nodes[id] || null, createElement: () => element(),
    querySelectorAll: selector => groups[selector] || [], querySelector: () => element() };
  return { document, nodes, Account: { status: vi.fn() } };
}

it('normalizes invalid sessions, limits cookie path, and uses secure cookies only for HTTPS', () => {
  const a = trainer([], screen());
  a.writeLastSession();
  expect(a.document.cookie).toContain('Path=/');
  a.location = { protocol: 'https:', pathname: '/study/trainer.html' };
  a.writeLastSession('fr', 'sentences');
  expect(a.document.cookie).toContain('Path=/study/; Secure');
  expect(a.readLastSession()).toEqual({ lang: 'nl', mode: 'sentences' });
  a.location = { protocol: 'http:', pathname: 'index.html' };
  a.writeLastSession('unknown', 'unknown');
  expect(a.document.cookie).toMatch(/Path=\/$/);
  expect(a.readLastSession()).toEqual({ lang: 'en', mode: 'en-ru' });
  a.document.cookie = 'trainer_last_session=null';
  expect(a.readLastSession()).toEqual({ lang: 'en', mode: 'en-ru' });
  a.loadTrainerPreferences(null);
  for (const [old, current] of [['u','jij'], ['jullie','wij'], ['zij_pl','wij']]) {
    a.loadTrainerPreferences({ nlPronounFilter: old });
    expect(a.state.nlPronounFilter).toBe(current);
  }
  a.Account.repo = { setting: vi.fn().mockRejectedValue(new Error('offline')) };
  a.saveTrainerPreferences();
  return Promise.resolve().then(() => expect(a.Account.status).toHaveBeenCalledWith('offline'));
});

it('applies filters before launch without rebuilding, ignores invalid controls and previews the current voice', () => {
  const person = element(), tense = element(), mask = element();
  person.dataset.contextPerson = 'ik';
  const dom = screen(['nlGrammarHighlight','btn-fb-pull','btn-fb-push','voice-select','retention-slider','nl-pronoun-filter'], {
    '[data-context-person], [data-verb-difficulty]': [person],
    '#nl-tense-filter-group button[data-tense-filter]': [tense],
    '#mask-target-group button[data-mask-target]': [mask]
  });
  const a = trainer([], { ...dom, renderAll: vi.fn(), rebuildQueueAndNext: vi.fn() });
  a.bindSettingsEvents();
  const change = { target: { value: '' } };
  dom.nodes['nl-pronoun-filter'].change(change);
  person.click(); person.click();
  tense.click(); mask.click();
  tense.value = 'ovt'; mask.value = 'aux';
  tense.click(); mask.click();
  dom.nodes['retention-slider'].input(change);
  expect(a.state).toMatchObject({ nlPronounFilter: 'all', nlContextPerson: 'ik', nlTenseFilter: 'ovt', maskTargetMode: 'aux', requestRetention: 0.9 });
  expect(a.renderAll).toHaveBeenCalledTimes(3);
  expect(a.rebuildQueueAndNext).not.toHaveBeenCalled();
  for (const item of [null, {}, { word: 'cat' }, { lemma: 'go' }]) {
    a.state.currentItem = item;
    dom.nodes['voice-select'].change(change);
    expect(a.state.selectedVoices.en).toBe('');
  }
});

it('speech button falls back to the sentence, lemma or word and stays silent without material', () => {
  const spoken = [];
  const a = trainer([], { ...screen(['btn-speak','voice-select']),
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { cancel() {}, speak: u => spoken.push(u.text), getVoices: () => [{ lang:'en-US', name:'Anna' }] } });
  a.bindSpeechEvents();
  a.renderVoiceControls();
  expect(a.nodes['voice-select'].children[0].selected).toBe(true);
  a.speakText('test');
  for (const [mode, currentTask, currentItem] of [
    ['irregular-context', { sentence: 'I go.' }], ['irregular', { verb: { lemma: 'go' } }],
    ['en-ru', {}, { word: 'cat' }], ['en-ru', null, {}], ['en-ru', null, null]
  ]) {
    Object.assign(a.state, { mode, currentTask, currentItem });
    a.nodes['btn-speak'].click();
  }
  expect(spoken).toEqual(['test','I go.','go','cat']);
  expect(a.sanitizeTextForSpeech('  hello  ')).toBe('hello');
});

it('supports startup without optional panels and switches languages before training begins', async () => {
  const auth = element(), lang = element(), mode = element();
  const dom = screen(['auth-form','sentences','nl-pronoun-filter-wrap','mode-switcher'], {
    '#auth-lang-switcher button[data-auth-lang]': [auth],
    '#lang-switcher button[data-lang]': [lang], '#mode-switcher button[data-mode]': [mode]
  });
  const redraw = vi.fn();
  const a = trainer(['core/router'], { ...dom, exitExam: vi.fn(), pullFromBackend: async () => ({ ok:false }),
    rebuildQueueAndNext: vi.fn(), setDrawerOpen: vi.fn(),
    ...Object.fromEntries(['Course','NlGrammarSetting','DrawerSectionOrder','LanguageButtons','Stats','Categories','Modes',
      'NlPronounFilter','NlContextControls','PromptAndOptions','VerbDictionary'].map(k => ['render'+k, redraw])) });
  a.bindAuthEvents(); a.bindNavigationEvents();
  for (const b of [auth,lang,mode]) b.click();
  expect(redraw).not.toHaveBeenCalled();
  const submit = () => dom.nodes['auth-form'].submit({ preventDefault() {} });
  await submit();
  expect(a.state.backendError).toContain('Email');
  Object.assign(a.state, { firebaseEmail:'user', firebasePassword:'mock', exam:{}, mode:'sentences', lang:'nl' });
  await submit();
  expect(a.state.backendError).toBe('');
  auth.value='fr'; auth.click();
  expect(a.state).toMatchObject({ lang:'fr', mode:'en-ru' });
  lang.value='nl'; lang.click();
  mode.value='irregular'; mode.click();
  expect(a.state).toMatchObject({ lang:'nl', mode:'irregular', startupStage:'ready' });
  expect(a.exitExam).toHaveBeenCalledTimes(3);
  expect(a.rebuildQueueAndNext).toHaveBeenCalledOnce();
});

it('empty exams restore filters on cancel and never count attempts outside a live presentation', async () => {
  const dom = screen(['course-selector','drawer-sec-exam','position-Mond','position-Schrif','exam-start','exam-lesson',
    'exam-score','exam-exit','exam-result','sentence-status','status-banner','auth-password']);
  const repo = { catalog:{nl:{}}, positions:{}, view: () => ({vocab:[],verbs:[],sentences:[]}),
    refresh:vi.fn(), flush:vi.fn(), record:vi.fn().mockResolvedValue(true), settings:{trainer:{value:'{"mode":"sentences"}'}} };
  const a = trainer(['core/dictionary'], { ...dom, Option:class {constructor(label,value){this.value=value;}},
    launchTrainingWithMode:vi.fn(), setDrawerOpen:vi.fn(), rebuildQueueAndNext:vi.fn() });
  a.Account.login=async () => a.Account.repo=repo;
  a.Account.mount=vi.fn();
  expect(await a.pullFromBackend()).toEqual({ok:true});
  expect(a.state.mode).toBe('en-ru');
  await a.pullFromBackend();
  expect(a.rebuildQueueAndNext).toHaveBeenCalledOnce();
  Object.assign(a.state,{ lang:'nl', practiceAhead:true });
  a.exitExam(); a.renderCourse();
  const n=dom.nodes;
  n['exam-result'].close=vi.fn(); n['exam-result'].showModal=vi.fn();
  n['exam-start'].onclick();
  expect(a.state.exam).toBeFalsy();
  n['exam-lesson'].value='M21_01';
  n['exam-start'].onclick();
  expect(n['exam-score'].textContent).toContain('нет зачётных');
  await a.pullFromBackend();
  expect(a.rebuildQueueAndNext).toHaveBeenCalledOnce();
  const preventDefault=vi.fn();
  n['exam-result'].oncancel({preventDefault});
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(a.state.practiceAhead).toBe(true);
  n['exam-start'].onclick();
  expect(await a.commitAnswer({}, {}, null)).toBe(false);
  a.state.presentation='new';
  expect(await a.commitAnswer({}, {}, 'old')).toBe(false);
  expect(await a.commitAnswer({}, {a:{correct:false}})).toBe(true);
  expect(a.state.exam).toMatchObject({total:1,correct:0});
  n['exam-start'].onclick();
  expect(a.state.exam).toBeNull();
  for (const [mode,id] of [['sentences','sentence-status'],['en-ru','status-banner']]) {
    a.state.mode=mode;
    repo.record.mockRejectedValueOnce(new Error('quota'));
    expect(await a.gradeSingle({targets:{}},true)).toBe(false);
    expect(n[id].textContent).toContain('quota');
    expect(a.state.saving).toBe(false);
  }
});

it('keeps pending and rejected answers open; skips empty queues and reveals legacy fallbacks', async () => {
  const a = trainer(['core/session'], { ...screen(['prompt-main']), renderAll:vi.fn(), renderStats:vi.fn(),
    gradeSingle:vi.fn().mockResolvedValue(false) });
  const s=a.state;
  Object.assign(s,{saving:true,presentation:'first'});
  a.rebuildQueueAndNext(); a.goToNextCard(); await a.handleDontKnow();
  expect(s.presentation).toBe('first');
  Object.assign(s,{saving:false,mode:'irregular'});
  a.rebuildQueueAndNext(); a.goToNextCard();
  expect(s.currentTask).toBeNull();
  await a.handleDontKnow();
  for(const [mode,task] of [['irregular-context',{verb:{},sentence:'I go.',tense:'present'}],['spelling',{kind:'input'}]]) {
    Object.assign(s,{mode,currentItem:{word:'cat'},currentTask:task,answered:false,autoplay:true,queue:[]});
    await a.handleDontKnow();
    expect(s.answered).toBe(false);
    a.gradeSingle.mockResolvedValueOnce(true);
    await a.handleDontKnow();
    expect(s.answered).toBe(true);
  }
  expect(a.renderStats).toHaveBeenCalledTimes(2);
  Object.assign(s,{exam:{},mode:'irregular-context',queue:[{}, {verb:{id:'next'},id:'task'}]});
  a.goToNextCard();
  expect(s.currentTask.id).toBe('task');
  Object.assign(s,{mode:'irregular',queue:[{}, {id:'go',forms:{v1:'go',v2:'went',v3:'gone'}}]});
  a.goToNextCard();
  expect(s.currentItem.id).toBe('go');
});

it('handles incomplete review contours and unknown language preferences', () => {
  const a=trainer();
  a.state.lang='missing';
  expect(a.getCurrentLangMeta()).toBe(a.LANG_META.en);
  expect(a.getVerbDictConfig()).toBe(a.getVerbDictConfig('en'));
  expect(a.ensureValidVerbDictTabForLang()).toBe(a.getVerbDictConfig().defaultTab);
  a.state.lang='en';
  const verb={fsrs:{forms:{v1:{recognition:{status:'review'}}}}};
  expect(a.getVerbAggregateDue(verb)).toMatchObject({hasNew:true,isDueNow:true});
  a.state.promptShownAt=0;
  expect(a.applyFsrsReviewToCard({},true)).toBe(4);
  a.applyFsrsReviewToVerbForm(verb,'v2',true,'spelling');
  expect(verb.fsrs.forms.v2.spelling.reps).toBe(1);
  expect(a.computeRatingFromElapsed(true,2000)).toBe(3);
  expect(a.getVerbFormSpecs().length).toBeGreaterThan(0);
  expect(a.resolvePhrase('Ik ga.')[0]).toMatchObject({text:'Ik ga.'});
});

it('renders a compact trainer without optional drawer, dictionary, stats or prompt panels', async () => {
  const a=trainer(['ui/dictionaries','ui/drawer','ui/stats','ui/feedback','ui/prompt','ui/keyboard'], {
    ...screen(['count-total-label','btn-flag','answer-input','irregular-actions','btn-check-irregular','btn-next']),
    goToNextCard:vi.fn()
  });
  const s=a.state;
  a.nodes['btn-flag'].querySelector=()=>element();
  a.setDrawerOpen(true); a.bindKeyboardEvents();
  a.document.keydown({key:'Escape'}); a.document.keydown({key:'Escape'});
  expect(s.drawerOpen).toBe(false);
  s.answered=true;
  const event={key:'Enter',preventDefault:vi.fn()};
  a.nodes['answer-input'].keydown({key:'a'});
  a.nodes['answer-input'].keydown(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(a.goToNextCard).toHaveBeenCalledOnce();
  a.renderDrawerSectionOrder(); a.renderCategories(); a.renderLanguageButtons();
  a.renderNlPronounFilter(); a.renderNlContextControls(); a.renderVerbDictionary();
  a.renderCharDiff('x',''); a.renderCardGrammarBadges(null);
  a.renderStats(); a.renderPromptAndOptions();
  expect(a.nodes['count-total-label'].textContent).toBe('Всего в базе');
  await a.flagCurrentItem();
  a.nodes['drawer-sections-container']=element();
  a.nodes['drawer-sec-mode']=element();
  a.renderDrawerSectionOrder();
  expect(a.nodes['drawer-sections-container'].children).toEqual([a.nodes['drawer-sec-mode']]);
  s.lang='nl'; s.mode='irregular-context';
  a.renderPromptAndOptions();
  s.currentItem={word:'kat',entityId:'cat',cue:'dier'};
  s.currentTask={kind:'input'};
  a.Account.repo={flag:async()=>{s.currentItem={word:'hond'};}};
  const old=s.currentItem;
  await a.flagCurrentItem();
  expect(old.flagged).toBe(true);
  expect(s.currentItem.flagged).toBeUndefined();
  s.answered=false;
  for(const lang of ['en','nl']) {
    s.lang=lang;
    for(const mode of ['en-ru','ru-en','spelling','context','dictation','listen-write']) {
      s.mode=mode;
      a.renderPromptAndOptions();
      expect(s.currentItem.word).toBe('hond');
    }
  }
});

it('formats incomplete history and optional grammar labels without NaN', () => {
  const a=trainer(['ui/dictionaries','ui/drawer','ui/prompt','ui/feedback'], screen([
    'verb-pronoun-table-body','card-grammar-badges','char-diff-preview','nl-pronoun-filter-wrap','nl-pronoun-filter'
  ]));
  const scheduler={retrievability:()=>0.5};
  const sparse={status:'review',reps:1};
  const verb={fsrs:{recognition:{status:'review'}, forms:{v1:{recognition:sparse,spelling:{status:'review'}}}}};
  expect(a.formatActiveContourHeader(verb,'recognition',scheduler,100)).toContain('Новое');
  expect(a.formatActiveVerbFormContourHeader(verb,'v1','recognition',scheduler,100)).toContain('S: 0.0д · D: 5.0 · R: 50%');
  expect(a.formatActiveVerbFormContourHeader(verb,'v1','spelling',scheduler,100)).toContain('Новое');
  for(const lang of ['en','fr','nl']) {
    a.state.lang=lang;
    a.state.irregularByLang[lang]=[verb];
    verb.conjugation={perfectum:{ik:'ben gegaan'}};
    a.renderVerbDictionary();
    const row=a.nodes['verb-pronoun-table-body'].children.at(-1);
    expect(row.innerHTML).toContain('—');
    expect(row.innerHTML).not.toContain('undefined');
  }
  a.state.nlPronounFilter='';
  a.renderNlPronounFilter();
  expect(a.nodes['nl-pronoun-filter'].value).toBe('all');
  expect(a.mapNlTenseDisplay()).toBe('');
  expect(a.mapNlTenseDisplay('future')).toBe('future');
  a.state.mode='irregular';
  for(const slot of ['ik','custom'])a.renderCardGrammarBadges({auxiliary:'zijn'},{slot,tense:'ovt'});
  expect(a.nodes['card-grammar-badges'].children.map(v=>v.textContent)).toContain('custom');
  a.renderCharDiff('<',null);
  expect(a.nodes['char-diff-preview'].innerHTML).toContain('&lt;');
});

it('shows only the earliest future form when new and later examples coexist', () => {
  const a=trainer(['ui/prompt'],{...screen(['empty-next-review-text']),renderFlag:vi.fn()});
  const now=Date.now();
  const task=(lemma,due)=>[{formKey:'ott:ik',verb:{lemma,fsrs:{forms:{'ott:ik':{recognition:{status:'review',reps:1,due}}}}}}];
  Object.assign(a.state,{mode:'irregular-context',lang:'nl',nlContextForms:[
    task('komen',0),task('gaan',now+600000),task('eten',now+720000)
  ]});
  a.renderPromptAndOptions();
  expect(a.nodes['empty-next-review-text'].textContent).toContain('10 мин (gaan');
});

it('deduplicates spelling targets and offers at most three distinct alternatives of the same kind', () => {
  const a=trainer();
  const s=a.state;
  s.lang='nl';
  const pool=s.vocabByLang.nl=['kat','kat','hond','vis','kip','koe'].map((word,i)=>({
    word,id:String(i),ru:String(i),pos:'noun',outsideCourse:i===1,targets:{spelling:word},example:'Een [target:'+word+'].'
  }));
  pool.push({word:'los'});
  expect(a.getFilteredCards(0,'spelling','Вне курса')).toEqual([pool[1]]);
  expect(a.getFilteredCards(0,'spelling')).toHaveLength(6);
  s.mode='context';
  const form=a.readNlCard(pool[0]).context;
  expect(a.contextAlternatives(pool[0],form,pool)).toEqual(['hond','vis','kip']);
  pool[0].contextExamples=[{nl:'Mijn [target:kat].'}];
  expect(a.getFilteredCards().find(c=>c.id==='0').example).toBe('Mijn [target:kat].');
  expect(a.readNlCard({word:'[invalid'}).text).toBe('');
  expect(a.maskVocabExample('kat','kat')).toEqual([{text:'______'}]);
  expect(a.maskVocabExample('kat','kat',a.NlMarkup.read('kat'))).toEqual([]);
});

function practice(ids=[],groups={}) {
  return trainer(['ui/prompt','ui/feedback'], { ...screen(ids,groups), renderStats:vi.fn(),
    gradeSingle:vi.fn().mockResolvedValue(true), commitAnswer:vi.fn().mockResolvedValue(true),
    setTimeout:vi.fn(), goToNextCard:vi.fn() });
}

it('does not lock input or choices on a rejected save and does not grade an answered card twice', async () => {
  const input=element('cat');
  const a=practice(['prompt-main'],{'#choices-container input':[input],'#choices-container button':[element()]});
  const s=a.state;
  await a.handleInputAnswer();
  Object.assign(s,{currentItem:{word:'cat',ru:'кот',cue:'animal'},currentTask:{kind:'input',expectedText:'cat'},autoplay:false});
  await a.handleInputAnswer();
  a.renderVocabularyPrompt({inputWrap:element()});
  a.nodes['answer-input']=input;
  a.gradeSingle.mockResolvedValueOnce(false);
  await a.handleInputAnswer();
  expect(input.disabled).toBeFalsy();
  for(const value of ['cat','dog']) {
    s.answered=false; input.value=value;
    await a.handleInputAnswer();
    expect(s.lastAnswerCorrect).toBe(value==='cat');
    expect(input.disabled).toBe(true);
  }
  s.mode='dictation';
  const mainEl=element(), subEl=element();
  a.renderVocabularyPrompt({mainEl});
  expect(mainEl.textContent).toBe('cat');
  s.mode='context'; s.currentTask.fullParts=[{text:'cat'}];
  a.renderVocabularyPrompt({mainEl,subEl});
  expect(subEl.textContent).toBe('кот');
  s.mode='en-ru'; s.lang='nl';
  s.currentItem.example='[broken';
  s.currentTask={kind:'choices',correctText:'cat',options:[{text:'cat',parts:[{text:'cat'}]},{text:'dog'}]};
  const choicesEl=element();
  a.renderVocabularyPrompt({choicesEl,subEl});
  expect(subEl.children).toContain(' · animal');
  const [yes,no]=choicesEl.children;
  expect(yes.innerHTML).toContain('cat');
  await yes.click();
  expect(a.gradeSingle).toHaveBeenCalledTimes(3);
  s.answered=false;
  a.gradeSingle.mockResolvedValueOnce(false);
  await no.click();
  expect(s.answered).toBe(false);
  await no.click();
  expect(s.lastAnswerCorrect).toBe(false);
  s.answered=false;
  await yes.click();
  expect(s.lastAnswerCorrect).toBe(true);
  expect(input.disabled).toBe(true);
});

it('offers comparable split verbs as whole answers and rejects unrelated forms', () => {
  const a=practice();
  Object.assign(a.state,{lang:'nl',mode:'irregular-context'});
  a.state.irregularByLang.nl=['bel op','doe aan','kom'].map((pair,id)=>{
    const [stem,particle]=pair.split(' ');
    return {id,lemma:stem+'en',examples:[{tense:'ott',slot:'ik',text:particle
      ? 'Ik [verb#1:'+stem+'] iets [verb#1:'+particle+'].' : 'Ik [verb:kom].'}]};
  });
  const tasks=a.collectIrregularContextTasks();
  a.state.currentTask=tasks[0];
  const choicesEl=element();
  choicesEl.childElementCount=2;
  a.renderIrregularContextPrompt({choicesEl});
  expect(choicesEl.children.map(n=>n.textContent).sort()).toEqual([tasks[0].answer,tasks[1].answer].sort());
  expect(choicesEl.after).toHaveBeenCalledOnce();
});

it('falls back to legacy sentences and never commits a second context answer', async () => {
  const a=practice(['prompt-main']);
  const task={verb:{lemma:'go',forms:{v2:'went',v3:''}},sentence:'I went.',answer:'went',tense:'past'};
  Object.assign(a.state,{currentTask:task,mode:'irregular-context',queue:[],autoplay:true});
  a.state.irregularByLang.en=[{id:'alt',forms:{v2:'ran',v3:''}},{id:'empty'}];
  const choicesEl=element(), subEl=element();
  a.renderIrregularContextPrompt({choicesEl,subEl});
  expect(subEl.innerHTML).toContain('verb');
  const answer=choicesEl.children.find(n=>n.textContent==='went');
  const wrong=choicesEl.children.find(n=>n.textContent==='ran');
  a.gradeSingle.mockResolvedValueOnce(false);
  await wrong.click();
  expect(a.state.answered).toBe(false);
  await wrong.click(); await answer.click();
  expect(a.gradeSingle).toHaveBeenCalledTimes(2);
  expect(a.nodes['prompt-main'].innerHTML).toContain('I went.');
  a.state.answered=false;
  await answer.click();
  expect(a.state.lastAnswerCorrect).toBe(true);
  a.state.lang='nl'; task.tense='';
  a.renderIrregularContextPrompt({subEl});
  expect(subEl.innerHTML).not.toContain('Время');
});

it('infers Dutch auxiliaries, filters unanswerable verbs and handles absent examples and hints', () => {
  const a=practice();
  const s=a.state;
  Object.assign(s,{lang:'nl',nlPronounFilter:'ik',exam:{}});
  s.irregularByLang.nl=[{}, {lemma:'zijn'}, {forms:{v1:'gaan',presIk:'ga'}}];
  expect(a.buildIrregularVerbQueue('spelling')).toEqual([s.irregularByLang.nl[2]]);
  for(const [participle,expected] of [['heeft gewerkt','heb gewerkt'],['is gegaan','ben gegaan']])
    expect(a.nlPerfectumForms({forms:{participle}},'ik').expected).toBe(expected);
  const mainEl=element(),subEl=element(),metaEl=element();
  s.currentTask={verb:{forms:{v1:'[broken'},examples:[null,{error:true},{}],ru:'идти'},fields:[]};
  a.renderIrregularPrompt({});
  a.renderIrregularPrompt({mainEl,subEl,metaEl});
  expect(subEl.textContent).toContain('Введите');
  expect(metaEl.textContent).toContain('Новое');
  s.lang='en'; s.enHintVisible=true;
  s.currentTask.verb={lemma:'go',examples:[{}]};
  a.nodes['en-forms-hint-box']=element();
  a.renderIrregularPrompt({subEl,metaEl});
  expect(a.nodes['en-forms-hint-box'].innerHTML).not.toContain('undefined');
  a.nodes['btn-speak-3-forms']=element();
  delete s.currentTask.verb.examples;
  a.renderIrregularPrompt({subEl});
  a.nodes['btn-speak-3-forms'].click();
  expect(subEl.textContent).toContain('Введите');
});

it('grades a shared verb target only once at its worst rating, ignoring empty fields', async () => {
  const a=practice(['irr-input-a','irregular-actions','btn-check-irregular','btn-next','prompt-feedback-detail']);
  const verb={lemma:'go',targets:{v1:{spelling:'shared'}},fsrs:{forms:{v1:{}}}};
  a.Account.repo={queue:{local:{en:{shared:{reps:1}}}}};
  await a.handleIrregularCheck();
  const fields=[{key:'missing',expected:''}];
  Object.assign(a.state,{currentTask:{lang:'en',verb,fields},currentItem:verb,autoplay:false});
  await a.handleIrregularCheck();
  expect(a.commitAnswer).not.toHaveBeenCalled();
  a.nodes['irr-input-a'].value='go';
  const right={key:'a',expected:'go',formKeys:['v1']};
  fields.push(right,{...right,key:'b'},right);
  await a.handleIrregularCheck();
  expect(a.commitAnswer).toHaveBeenCalledWith(verb,{shared:{rating:1,correct:false}});
  expect(a.nodes['prompt-feedback-detail'].innerHTML).not.toContain('undefined');
  a.state.answered=false;
  fields.splice(0,fields.length,right);
  await a.handleIrregularCheck();
  expect(a.state.lastAnswerCorrect).toBe(true);
  expect(verb.fsrs.forms.v1.spelling.reps).toBe(1);
});

it('matches Dutch distractors by tense and person, discarding missing and duplicate lemmas', () => {
  const a=practice();
  const s=a.state;
  Object.assign(s,{lang:'nl',mode:'irregular-context',nlContextDifficulty:'easy'});
  s.irregularByLang.nl=[{}, {lemma:'gaan'}, {lemma:'komen',forms:{v1:'komen',presJij:'komt'},
    conjugation:{imperfectum:{u:'kwam'},perfectum:{ik:'ben gekomen'}}}];
  for(const [formKey,expected] of [['ott:jij_u','komt'],['ovt:sg','kwam'],['ott:wij_jullie_zij','komen'],['perfectum:perfectum','gekomen']]){
    s.currentTask={verb:{forms:{v1:'gaan'}},pronoun:'u',rawText:'Ik [verb:ga].',answer:'ga',formKey};
    const choicesEl=element();
    a.renderIrregularContextPrompt({choicesEl});
    expect(choicesEl.children.map(n=>n.textContent).sort()).toEqual(['ga',expected].sort());
  }
  s.nlContextDifficulty='hard';
  s.currentTask={verb:{lemma:'gaan',distractors:['','ging']},answer:'ga'};
  const choicesEl=element();
  a.renderIrregularContextPrompt({choicesEl});
  expect(choicesEl.children.map(n=>n.textContent)).toContain('ging');
  s.irregularByLang.nl=[{lemma:'gaan',examples:[{}, {text:'[broken'}, {text:'Zij [aux#2:zijn] [verb#1:gegaan].',tense:'perfectum'}]}];
  expect(a.collectIrregularContextTasks()).toHaveLength(1);
  s.lang='en';
  expect(a.buildIrregularContextTasks()).toEqual([]);
});

it('accepts a split word via typing, disables both inputs and records a single grade', async () => {
  const a=practice(['prompt-main']);
  a.state.currentItem={word:'opbellen'};
  a.state.currentTask={kind:'choices',options:[],fragments:['bel','op'],correctText:'bel … op'};
  const choicesEl=element();
  a.document.createElement=()=>({...element(), click(){this.onclick();}});
  a.renderVocabularyPrompt({choicesEl});
  const [form]=choicesEl.options;
  const [first,second]=form.children;
  first.value='Bel'; second.value='op';
  a.document.querySelectorAll=sel=>sel.endsWith('input')?[first,second]:[];
  form.onsubmit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  expect(a.gradeSingle).toHaveBeenCalledWith(a.state.currentItem,true);
  expect(first.disabled && second.disabled).toBe(true);
});

it('reconstructs incomplete Dutch fields without revealing an invented solution', () => {
  const a=practice(['irregular-inputs-grid','irr-result-past']);
  a.document.createElement=()=>({...element(),getAttribute(k){return this[k];}});
  const verb={lemma:'gaan',fsrs:{forms:{v1:{spelling:{status:'review',reps:1}}}}};
  Object.assign(a.state,{lang:'nl',answered:true,currentTask:{lang:'nl',verb,fields:[{key:'past',answer:'ging',correct:false}]}});
  a.renderIrregularPrompt({});
  const [label,input]=a.nodes['irregular-inputs-grid'].children[0].children;
  expect(label.innerHTML).toContain('S:0.0 D:5.0');
  expect(input.value).toBe('ging');
  expect(input.disabled).toBe(true);
  input.keydown({key:'Tab'});
  expect(a.nodes['irr-result-past'].innerHTML).toContain('—');
});
