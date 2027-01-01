const {
  getFilteredCards,
  buildVocabQueue,
  plainTerm,
  readNlCard,
  buildVocabTask,
  handleInputAnswer,
  renderVocabularyPrompt
} = (() => {
  function getFilteredCards(nowMs = Date.now(), track = getFsrsTrackForMode(state.mode), category = state.category, chooseExample = false) {
    let vocab = state.lang !== 'nl' ? [...getActiveVocab()] : getActiveVocab().filter(card => {
      const { text, example } = readNlCard(card);
      return text && (state.mode !== 'context' || example);
    });
    if (state.mode === 'context' && ['nl','en'].includes(state.lang)) {
      // Rotate through all examples for one sense without creating extra
      // schedules, exam entries or attempts for that sense.
      const forms=vocab.flatMap(contextCards).filter(card=>readNlCard(card).context);
      const pools=new Map();
      for(const row of forms){
        const {key}=readNlCard(row).context;
        if(!pools.has(key))pools.set(key,[]);
        pools.get(key).push(row);
      }
      const choices=forms.filter(row=>{
        const form=readNlCard(row).context;
        return contextAlternatives(row,form,pools.get(form.key)).length;
      });
      // If no choice exercise can be formed, allow typing, never show
      // the correct answer as the only option.
      vocab=choices.length ? choices : forms;
      if(chooseExample)vocab=shuffleArray(vocab);
    } else if (state.mode === 'context') {
      vocab = vocab.filter(card => maskVocabExample(card.example,card.word).length);
    }
    if(state.mode==='context'){
      const bySense=new Map();
      for(const row of vocab)if(!bySense.has(row.senseId || row.id))bySense.set(row.senseId || row.id,row);
      vocab=[...bySense.values()];
    }
    if(track==='spelling') {
      const seen=new Set();
      for(let i=vocab.length-1;i>=0;i--) {
        const key=vocab[i].targets?.spelling;
        if(key && seen.has(key))vocab.splice(i,1);
        if(key)seen.add(key);
      }
    }
    if(state.exam)return [...vocab];
    if (category === 'Вне курса' && state.lang === 'nl') return vocab.filter(c=>c.outsideCourse);
    if (category === 'К повтору сейчас') {
      return vocab.filter((c) => isCardDue(c, nowMs, track));
    }
    if (category === 'Сложные (FSRS)') {
      return vocab
        .filter((c) => isCardDifficult(c, track))
        .sort((a, b) => (getEntityFsrsContour(b, track).difficulty || 0) - (getEntityFsrsContour(a, track).difficulty || 0));
    }
    if (TOPIC_CATEGORIES.includes(category)) {
      return vocab.filter((c) => c.category === category);
    }
    return [...vocab];
  }

  function buildVocabQueue() {
    const now = Date.now();
    const track = getFsrsTrackForMode(state.mode);
    const pool = getFilteredCards(now, track, state.category, true);
    if(state.exam)return shuffleArray(pool);
    if (state.practiceAhead) {
      return pool
        .filter((c) => {
          const fsrs = getEntityFsrsContour(c, track, now);
          return fsrs.status !== 'new' && (fsrs.due || 0) > now;
        })
        .sort((a, b) => (getEntityFsrsContour(a, track, now).due || 0) - (getEntityFsrsContour(b, track, now).due || 0));
    }

    const dueOrLearning = pool
      .filter((c) => {
        const fsrs = getEntityFsrsContour(c, track, now);
        return fsrs.status !== 'new' && (fsrs.due || 0) <= now;
      })
      .sort((a, b) => (getEntityFsrsContour(a, track, now).due || 0) - (getEntityFsrsContour(b, track, now).due || 0));

    const newCards = shuffleArray(pool.filter((c) => getEntityFsrsContour(c, track, now).status === 'new'));
    return [...dueOrLearning, ...newCards];
  }

  function plainTerm(value) {
    return state.lang === 'nl' ? NlMarkup.clean(value) : value;
  }

  // Backend refreshes replace the cards. Keep derived views off those
  // objects so neither serialization nor FSRS updates can write them back.
  const nlCardViews = new WeakMap();
  const contextViews=new WeakMap();
  function contextCards(card) {
    if(!card.contextExamples?.length)return [card];
    if(!contextViews.has(card))contextViews.set(card,card.contextExamples.map(ex=>({
      ...card,example:ex.text || ex.nl,exampleRu:ex.ru,activeGroup:ex.activeGroup,exampleForm:ex.form
    })));
    return contextViews.get(card);
  }
  function readNlCard(card) {
    if (!nlCardViews.has(card)) {
      const parts = NlMarkup.displayParts(NlMarkup.parts(NlMarkup.read(card.word) || []));
      const example = NlMarkup.read(card.example);
      const text = parts.map(p => p.text).join('');
      nlCardViews.set(card, {
        text, parts, example,
        context: example && contextForm(card, example, text)
      });
    }
    return nlCardViews.get(card);
  }

  function buildVocabTask(card, mode) {
    const nl = state.lang === 'nl';
    const wordOf = c => nl ? readNlCard(c).text : c.word;
    const word = wordOf(card);
    if (!['en-ru', 'ru-en', 'context'].includes(mode)) {
      return { kind: 'input', card, mode, expectedText: word, speechText: card.word };
    }

    if ((nl || state.lang==='en') && mode === 'context') {
      const {example, context} = readNlCard(card);
      if (!context) return null;
      const alternatives = contextAlternatives(card, context, shuffleArray(getActiveVocab().flatMap(contextCards)));

      return {
        kind:'choices', card, speechText:nl ? card.example : context.plainText, exampleRu:card.exampleRu || card.ru,
        correctText:context.answer, fragments:context.fragments,
        options:shuffleArray([context.answer,...alternatives]).map(text=>({text})),
        maskedParts:NlMarkup.displayParts(context.masked),
        fullParts:NlMarkup.displayParts(NlMarkup.parts(example))
      };
    }
    const others = getFilteredCards().filter(c => c.id !== card.id && wordOf(c) !== word && c.ru !== card.ru && (!nl || wordOf(c)));
    const choices = shuffleArray([card, ...shuffleArray(others).slice(0, 3)]);
    const task = {
      kind: 'choices', card, speechText: card.word,
      correctText: mode === 'en-ru' ? card.ru : word,
      options: choices.map(c => ({
        text: mode === 'en-ru' ? c.ru : wordOf(c),
        parts: null
      }))
    };
    if (mode === 'context') {
      const masked = maskVocabExample(card.example, word);
      task.maskedParts = masked;
      task.exampleRu = card.exampleRu || card.ru;
      task.speechText = card.example || card.word;
    }
    return task;
  }

  async function handleChoiceAnswer(chosenOption, buttonEl) {
    if (state.answered || !state.currentTask || !state.currentItem) return;


    const card = state.currentItem;
    const isCorrect = Array.isArray(chosenOption) ? checkFragments(chosenOption, state.currentTask.fragments)
      : normalizeAnswer(chosenOption) === normalizeAnswer(state.currentTask.correctText);
    state.lastAnswerCorrect = isCorrect;

    if(!await gradeSingle(card,isCorrect))return;
    state.answered=true;
    document.getElementById('context-type')?.remove();
    revealContext();

    document.querySelectorAll('#choices-container button').forEach((btn) => {
      btn.disabled = true;
      const val = btn.getAttribute('data-option') || '';
      if (normalizeAnswer(val) === normalizeAnswer(state.currentTask.correctText)) {
        btn.classList.add('is-correct');
      } else if (btn === buttonEl && !isCorrect) {
        btn.classList.add('is-wrong');
      }
    });

    const statusEl = document.getElementById('status-banner');
    if (isCorrect) {
      if (statusEl) {
        statusEl.textContent = 'Верно!';
        statusEl.style.color = 'var(--ok-text)';
      }
      renderStats();
      scheduleAdvanceAfterSpeech(state.currentTask.speechText || card.word, state.lang);
    } else {
      if (statusEl) {
        statusEl.textContent = `Неверно. Правильно: ${state.currentTask.correctText}`;
        statusEl.style.color = 'var(--err-text)';
      }
      if (state.autoplay && state.currentTask.speechText) {
        speakText(state.currentTask.speechText, state.lang);
      }
      renderStats();
    }
  }

  async function handleInputAnswer() {
    if (state.answered || !state.currentTask || !state.currentItem) return;
    const inputEl = document.getElementById('answer-input');
    if (!inputEl) return;

    const userVal = inputEl.value.trim();
    if (!userVal) return;


    const card = state.currentItem;
    const expected = state.currentTask.expectedText;
    const isCorrect = normalizeAnswer(userVal) === normalizeAnswer(expected);
    state.lastAnswerCorrect = isCorrect;

    if(!await gradeSingle(card,isCorrect))return;
    state.answered=true;
    document.getElementById('context-type')?.remove();

    inputEl.disabled = true;
    const statusEl = document.getElementById('status-banner');

    if (isCorrect) {
      inputEl.style.borderColor = 'var(--ok-border)';
      if (statusEl) {
        statusEl.textContent = 'Верно!';
        statusEl.style.color = 'var(--ok-text)';
      }
      renderStats();
      scheduleAdvanceAfterSpeech(state.currentTask.speechText || card.word, state.lang);
    } else {
      inputEl.style.borderColor = 'var(--err-border)';
      renderCharDiff(userVal, expected);
      if (statusEl) {
        statusEl.textContent = `Неверно. Ожидалось: ${expected}`;
        statusEl.style.color = 'var(--err-text)';
      }
      if (state.autoplay && state.currentTask.speechText) {
        speakText(state.currentTask.speechText, state.lang);
      }
      renderStats();
    }
  }

  function renderVocabularyPrompt({ badgesWrap, metaEl, mainEl, subEl, scheduler, now, activeTrack, choicesEl, inputWrap }) {
    const card = state.currentItem;
    if (badgesWrap) {
      badgesWrap.innerHTML = `
        <span id="prompt-badge" class="text-xs font-semibold px-2.5 py-1 rounded-full"
              style="background-color: var(--accent-soft); color: var(--accent);">
          ${escapeHtml(card.emoji || '📘')} ${escapeHtml(card.category || 'Словарь')}
        </span>
      `;
    }
    if (metaEl) {
      metaEl.textContent = formatActiveContourHeader(card, activeTrack, scheduler, now);
    }

    if (state.mode === 'en-ru') {
      if (state.lang === 'nl') {
        const view = readNlCard(card);
        if (mainEl) mainEl.innerHTML = NlMarkup.html(view.parts);
        if (subEl) subEl.innerHTML = NlMarkup.html(NlMarkup.displayParts(NlMarkup.parts(view.example || [])));
      } else {
        if (mainEl) mainEl.textContent = card.word;
        if (subEl) subEl.textContent = state.lang==='en' ? NlMarkup.clean(card.example) : card.example || '';
      }
      if(card.cue && subEl)subEl.append(' · '+card.cue);
    } else if (state.mode === 'ru-en') {
      if (mainEl) mainEl.textContent = card.ru;
      if (subEl) subEl.textContent = card.exampleRu || '';
    } else if (state.mode === 'context') {
      if (mainEl) mainEl.innerHTML = NlMarkup.html(state.answered && state.currentTask.fullParts || state.currentTask.maskedParts);
      if (subEl) subEl.textContent = state.currentTask.exampleRu || card.ru;
    } else if (state.mode === 'listen-write') {
      if (mainEl) mainEl.textContent = plainTerm(card.word);
      if (subEl) subEl.textContent = card.ru;
    } else if (state.mode === 'dictation') {
      if (mainEl) mainEl.textContent = state.answered ? plainTerm(card.word) : '🎧 Прослушайте и запишите слово';
      if (subEl) subEl.textContent = card.ru;
    } else if (state.mode === 'spelling') {
      if (mainEl) mainEl.textContent = card.ru;
      if (subEl) subEl.textContent = card.exampleRu ? `Подсказка: ${card.exampleRu}` : 'Напишите слово на изучаемом языке';
    }

    if (state.currentTask.kind === 'choices' && choicesEl) {
      choicesEl.classList.remove('hidden');
      state.currentTask.options.forEach(({ text, parts }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-option', text);
        btn.className = 'option-card rounded-2xl p-3.5 text-left text-sm font-semibold cursor-pointer';
        if (parts) btn.innerHTML = NlMarkup.html(parts);
        else btn.textContent = text;
        btn.addEventListener('click', () => handleChoiceAnswer(text, btn));
        choicesEl.appendChild(btn);
      });
      offerFragmentInput(choicesEl, state.currentTask.fragments, handleChoiceAnswer);
    } else if (state.currentTask.kind === 'input' && inputWrap) {
      inputWrap.classList.remove('hidden');
      inputWrap.classList.add('flex');
      const inp = document.getElementById('answer-input');
      if (inp) {
        inp.disabled = false;
        inp.value = '';
        inp.style.borderColor = 'var(--border-subtle)';
        inp.placeholder = `Введите на ${getCurrentLangMeta().targetCode}...`;
        setTimeout(() => inp.focus(), 20);
      }
    }
  }

  return {
    getFilteredCards,
    buildVocabQueue,
    plainTerm,
    readNlCard,
    buildVocabTask,
    handleInputAnswer,
    renderVocabularyPrompt
  };
})();

function revealContext() {
  const task = state.currentTask;
  if (task?.fullParts) document.getElementById('prompt-main').innerHTML = NlMarkup.html(task.fullParts);
  document.querySelectorAll('#choices-container input').forEach(input => input.disabled = true);
}
