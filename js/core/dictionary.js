// UI adapter: never write a hydrated card back to the catalogue.
function hydrateTraining() {
  const repo=Account.repo;
  for(const lang of CourseCatalog.languages) {
    const view=repo.view(lang,{lessonId:lang==='nl'?state.exam?.lessonId:null});
    state.vocabByLang[lang]=view.vocab;
    state.irregularByLang[lang]=view.verbs;
    if(lang==='nl')state.sentences=view.sentences;
  }
  renderCourse();
}
async function pullFromBackend() {
  try {
    if(!Account.repo) {
      const session=Account.login(state.firebaseEmail,state.firebasePassword);
      state.firebasePassword='';
      document.getElementById('auth-password').value='';
      const repo=await session;
      const lang=state.lang;
      loadTrainerPreferences(JSON.parse(repo.settings.trainer?.value || '{}'));
      state.lang=lang;
      if(lang!=='nl' && state.mode==='sentences')state.mode='en-ru';
      Account.mount(document.getElementById('account-panel'));
      hydrateTraining();
    } else {
      await Account.repo.refresh();
      await Account.repo.flush();
      if(!state.exam) {
        hydrateTraining();
        if(!state.currentItem || state.answered) rebuildQueueAndNext();
      }
    }
    state.backendError='';
    return {ok:true};
  } catch(e) {
    state.backendError=e instanceof TypeError?'ошибка связи с БД: '+e.message:e.message;
    Account.status(e.message);
    return {ok:false};
  }
}
function renderCourse() {
  const repo=Account.repo, node=document.getElementById('course-selector');
  node.hidden=state.lang!=='nl' || !repo;
  document.getElementById('drawer-sec-exam').hidden=node.hidden;
  if(node.hidden)return;
  const catalog=repo.catalog.nl;
  const lessons=Object.entries(catalog.lessons || {}).sort(([,a],[,b])=>a.levelOrder-b.levelOrder || a.number-b.number);
  for(const track of ['Mond','Schrif']) {
    const select=document.getElementById('position-'+track);
    select.replaceChildren(new Option('Ещё не начал',''));
    for(const [key,v] of lessons) if(v.track===track) select.add(new Option(v.label,key));
    select.value=repo.positions[track]?.lessonId || '';
    select.disabled=!!state.exam;
    select.onchange=async()=>{
      select.disabled=true;
      try {
        await repo.position(track,select.value);
        hydrateTraining();
        launchTrainingWithMode(state.mode);
      } catch(e) {Account.status(e.message);renderCourse();}
    };
  }
  const exam=document.getElementById('exam-lesson'),start=document.getElementById('exam-start');
  const selectedLesson=state.exam?.lessonId || exam.value;
  exam.replaceChildren();
  for(const [key,v] of lessons) if(CourseCatalog.eligible(catalog,repo.positions,key)) exam.add(new Option(v.label,key));
  if([...exam.options].some(option=>option.value===selectedLesson)) exam.value=selectedLesson;
  exam.disabled=!!state.exam || !exam.options.length;
  start.disabled=!state.exam && !exam.options.length;
  if(!exam.options.length) exam.add(new Option('Выберите курс в настройках',''));
  start.textContent=state.exam?'Выйти из контрольной':'Начать';
  start.onclick=()=>{
    if(state.exam) return exitExam();
    if(!exam.value)return;
    const filters={};
    for(const key of ['category','practiceAhead','nlContextDifficulty','nlContextPerson','nlPronounFilter','nlTenseFilter'])filters[key]=state[key];
    state.exam={lessonId:exam.value,filters,correct:0,total:0};
    state.nlContextPerson=state.nlPronounFilter=state.nlTenseFilter='all';
    state.category='Все слова';
    state.practiceAhead=false;
    hydrateTraining();
    setDrawerOpen(false);
    launchTrainingWithMode(state.mode);
    if(!state.currentItem && state.mode!=='sentences')finishExam();
  };
}
function exitExam() {
  if(!state.exam)return;
  const {filters}=state.exam;
  state.exam=null;
  Object.assign(state,filters);
  document.getElementById('exam-result').close();
  hydrateTraining();
  launchTrainingWithMode(state.mode);
}
function finishExam() {
  const {correct,total}=state.exam;
  document.getElementById('exam-score').textContent=total?'Верно: '+correct+' из '+total:'В уроке нет зачётных ответов для этого упражнения.';
  const result=document.getElementById('exam-result');
  result.oncancel=e=>{e.preventDefault();exitExam();};
  document.getElementById('exam-exit').onclick=exitExam;
  result.showModal();
}
async function commitAnswer(item,effects,presentation=state.presentation,note=false) {
  if(state.saving || !presentation)return false;
  const repo=Account.repo;
  state.saving=true;
  const event={eventId:CourseCatalog.id('E'),presentationId:presentation,lang:state.lang,mode:state.mode,
    sessionKind:state.exam?'control':'normal',entityId:item.entityId,entityVersion:item.version,
    occurredAt:Date.now(),schedulerVersion:1,requestRetention:state.requestRetention,effects};
  try {
    const accepted=await repo.record(event,note);
    if(Account.repo!==repo || presentation!==state.presentation)return false;
    if(accepted && state.exam) {
      state.exam.total++;
      if(Object.values(effects).every(f=>f.correct))state.exam.correct++;
    }
    return accepted || note;
  } catch(e) {
    const message='Ответ не сохранён. Повторите проверку: '+e.message;
    document.getElementById(state.mode==='sentences'?'sentence-status':'status-banner').textContent=message;
    Account.status(message);
    return false;
  } finally {state.saving=false;}
}
async function gradeSingle(item,correct,key) {
  const track=getFsrsTrackForMode(state.mode);
  const target=key?item.targets[key][track]:item.targets[track];
  const rating=computeRatingFromElapsed(correct,Date.now()-state.promptShownAt,!!key);
  if(!await commitAnswer(item,{[target]:{rating,correct}}))return false;
  const value=Account.repo.queue.local[state.lang][target];
  if(key) {
    item.fsrs.forms[key][track]=value;
    for(const verb of getActiveIrregularVerbs())if(verb.targets[key]?.[track]===target)verb.fsrs.forms[key][track]=value;
  }
  else {
    item.fsrs[track]=value;
    for(const row of getActiveVocab())if(row.targets[track]===target)row.fsrs[track]=value;
  }
  recordCycleAttempt(state.currentTask.id || item.id,state.queue.map(v=>v.id),correct);
  return true;
}
