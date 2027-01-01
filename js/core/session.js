function rebuildQueueAndNext() {
  if(state.saving)return;
  state.presentation=CourseCatalog.id('P');
  clearAutoAdvance();
  if (state.mode === 'sentences') {
    state.currentItem = state.currentTask = null;
    state.queue = [];
    renderAll();
    return;
  }
  state.answered = false;
  state.lastAnswerCorrect = false;
  state.enHintVisible = false;
  state.promptShownAt = Date.now();

  if (state.mode === 'irregular-context') {
    if (state.lang === 'nl') {
      state.nlContextForms = groupNlContextForms(collectIrregularContextTasks());
    }
    const tasks = buildIrregularContextTasks();
    state.queue = tasks;
    state.currentTask = tasks[0] || null;
    state.currentItem = state.currentTask ? state.currentTask.verb : null;
  } else if (state.mode === 'irregular') {
    const verbs = buildIrregularVerbQueue('spelling');
    state.queue = verbs;
    state.currentItem = verbs[0] || null;
    state.currentTask = state.currentItem ? buildIrregularFormsTask(state.currentItem) : null;
  } else {
    const q = buildVocabQueue();
    state.queue = q;
    state.currentItem = q[0] || null;
    state.currentTask = state.currentItem ? buildVocabTask(state.currentItem, state.mode) : null;
  }

  renderAll();

  if (state.startupStage === 'ready' && !state.settingsOpen && state.currentItem && state.autoplay) {
    if (state.mode === 'dictation' && state.currentItem.word) {
      speakText(state.currentItem.word, state.lang);
    } else if (state.mode === 'listen-write' && state.currentItem.word) {
      speakText(state.currentItem.word, state.lang);
    } else if (state.mode === 'en-ru' && state.currentItem.word) {
      speakText(state.currentItem.word, state.lang);
    }
  }
}

function goToNextCard() {
  if(state.saving)return;
  state.presentation=CourseCatalog.id('P');
  clearAutoAdvance();
  const skipped = !state.answered && state.currentItem;
  state.answered = false;
  state.lastAnswerCorrect = false;
  state.enHintVisible = false;
  state.promptShownAt = Date.now();

  if (state.exam) {
    state.queue.shift();
    const next=state.queue[0];
    if(!next)return finishExam();
    state.currentItem=next.verb || next;
    state.currentTask=state.mode==='irregular-context'?next:state.mode==='irregular'?buildIrregularFormsTask(next):buildVocabTask(next,state.mode);
  } else   if (state.mode === 'irregular-context') {
    if (state.lang === 'nl') {
      state.queue = buildIrregularContextTasks();
      if (state.queue.length > 1 && state.queue[0].id === state.currentTask?.id) {
        state.queue.push(state.queue.shift());
      }
    } else if (state.queue.length > 1) {
      state.queue.shift();
    } else {
      state.queue = buildIrregularContextTasks();
    }
    state.currentTask = state.queue[0] || null;
    state.currentItem = state.currentTask ? state.currentTask.verb : null;
  } else if (state.mode === 'irregular') {
    const nextQueue = buildIrregularVerbQueue('spelling');
    if (state.currentItem && nextQueue.length > 1 && nextQueue[0].id === state.currentItem.id) {
      nextQueue.push(nextQueue.shift());
    }
    state.queue = nextQueue;
    state.currentItem = nextQueue[0] || null;
    state.currentTask = state.currentItem ? buildIrregularFormsTask(state.currentItem) : null;
  } else {
    // An unanswered due card would otherwise sort first again.
    if (skipped && state.queue.length > 1 && state.queue[0] === skipped) {
      state.queue.push(state.queue.shift());
    } else {
      state.queue = buildVocabQueue();
    }
    state.currentItem = state.queue[0] || null;
    state.currentTask = state.currentItem ? buildVocabTask(state.currentItem, state.mode) : null;
  }

  renderAll();

  if (state.startupStage === 'ready' && !state.settingsOpen && state.currentItem && state.autoplay) {
    if ((state.mode === 'dictation' || state.mode === 'listen-write' || state.mode === 'en-ru') && state.currentItem.word) {
      speakText(state.currentItem.word, state.lang);
    }
  }
}

async function handleDontKnow() {
  if(state.saving)return;
  if (state.answered) {
    goToNextCard();
    return;
  }

  if (state.mode === 'irregular-context' && state.currentTask) {

    state.lastAnswerCorrect = false;
    const task = state.currentTask;
    const verbs = getActiveIrregularVerbs();
    const targetVerb = task.verb;
    const allTaskIds = (state.queue && state.queue.length > 0 ? state.queue : [task]).map((t) => t.id);
    const formKey = task.formKey || getVerbFormKeyFromTenseSlot(task.tense, task.slot, state.lang);

    if(!await gradeSingle(targetVerb,false,formKey))return;
    state.answered=true;
    document.getElementById('context-type')?.remove();
    revealContext();

    document.querySelectorAll('#choices-container button').forEach((btn) => {
      btn.disabled = true;
      if (normalizeAnswer(btn.getAttribute('data-option')) === normalizeAnswer(task.answer)) {
        btn.classList.add('is-correct');
      }
    });
    revealVerbPhrase(task);

    const statusEl = document.getElementById('status-banner');
    if (statusEl) {
      statusEl.textContent = `Правильная форма: ${task.answer}`;
      statusEl.style.color = 'var(--err-text)';
    }
    if (state.autoplay && (task.rawText || task.sentence)) {
      speakText(task.rawText || task.sentence, state.lang, null, {
        pronoun: task.pronoun || '',
        number: task.slot || ''
      });
    }
    renderStats();
    return;
  }

  if (state.mode === 'irregular' && state.currentTask) {
    handleIrregularCheck(true);
    return;
  }

  if (state.currentItem && state.currentTask) {

    state.lastAnswerCorrect = false;
    if(!await gradeSingle(state.currentItem,false))return;
    state.answered=true;
    document.getElementById('context-type')?.remove();
    revealContext();

    document.querySelectorAll('#choices-container button').forEach((btn) => {
      btn.disabled = true;
      if (normalizeAnswer(btn.getAttribute('data-option')) === normalizeAnswer(state.currentTask.correctText)) {
        btn.classList.add('is-correct');
      }
    });

    const ansText = state.currentTask.correctText || state.currentTask.expectedText || plainTerm(state.currentItem.word);
    if (state.currentTask.kind === 'input') {
      const inp = document.getElementById('answer-input');
      if (inp) {
        inp.disabled = true;
        renderCharDiff(inp.value || '', ansText);
      }
    }

    const statusEl = document.getElementById('status-banner');
    if (statusEl) {
      statusEl.textContent = `Ответ: ${ansText}`;
      statusEl.style.color = 'var(--err-text)';
    }
    if (state.autoplay && state.currentTask.speechText) {
      speakText(state.currentTask.speechText, state.lang);
    }
    renderStats();
  }
}
