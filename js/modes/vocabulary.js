const {
  getFilteredCards,
  buildVocabQueue,
  plainTerm,
  readNlCard,
  buildVocabTask,
  handleInputAnswer,
  renderVocabularyPrompt
} = (() => {
  function getFilteredCards(nowMs = Date.now(), track = getFsrsTrackForMode(state.mode), category = state.category) {
    const vocab = state.lang !== 'nl' ? [...getActiveVocab()] : getActiveVocab().filter(card => {
      const { text, example } = readNlCard(card);
      return text && (state.mode !== 'context' || example);
    });
    if(track==='spelling') {
      const seen=new Set();
      for(let i=vocab.length-1;i>=0;i--) {
        const key=vocab[i].targets?.spelling;
        if(key && seen.has(key))vocab.splice(i,1);
        if(key)seen.add(key);
      }
    }
    if(state.exam)return [...vocab];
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
    const pool = getFilteredCards(now, track);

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
  function readNlCard(card) {
    if (!nlCardViews.has(card)) {
      const parts = NlMarkup.displayParts(NlMarkup.parts(NlMarkup.read(card.word) || []));
      nlCardViews.set(card, {
        text: parts.map(p => p.text).join(''),
        parts,
        example: NlMarkup.read(card.example, { vocab: true, word: card.word })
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

    const others = getFilteredCards().filter(c => c.id !== card.id && wordOf(c) !== word && c.ru !== card.ru && (!nl || wordOf(c)));
    const choices = shuffleArray([card, ...shuffleArray(others).slice(0, 3)]);
    const task = {
      kind: 'choices', card, speechText: card.word,
      correctText: mode === 'en-ru' ? card.ru : word,
      options: choices.map(c => ({
        text: mode === 'en-ru' ? c.ru : wordOf(c),
        parts: nl && mode === 'context' ? readNlCard(c).parts : null
      }))
    };
    if (mode === 'context') {
      const masked = maskVocabExample(card.example, word, nl ? readNlCard(card).example : null);
      task.maskedParts = nl ? NlMarkup.displayParts(masked) : masked;
      task.exampleRu = card.exampleRu || card.ru;
      task.speechText = card.example || card.word;
    }
    return task;
  }

  async function handleChoiceAnswer(chosenOption, buttonEl) {
    if (state.answered || !state.currentTask || !state.currentItem) return;


    const card = state.currentItem;
    const isCorrect = normalizeAnswer(chosenOption) === normalizeAnswer(state.currentTask.correctText);
    state.lastAnswerCorrect = isCorrect;

    if(!await gradeSingle(card,isCorrect))return;
    state.answered=true;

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
        if (subEl) subEl.textContent = card.example || '';
      }
      if(card.cue && subEl)subEl.append(' · '+card.cue);
    } else if (state.mode === 'ru-en') {
      if (mainEl) mainEl.textContent = card.ru;
      if (subEl) subEl.textContent = card.exampleRu || '';
    } else if (state.mode === 'context') {
      if (mainEl) mainEl.innerHTML = NlMarkup.html(state.currentTask.maskedParts);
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
