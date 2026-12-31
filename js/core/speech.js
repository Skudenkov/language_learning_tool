const {
  sanitizeTextForSpeech,
  clearAutoAdvance,
  speakText,
  scheduleAdvanceAfterSpeech,
  renderVoiceControls,
  bindSpeechEvents
} = (() => {
  let autoAdvanceTimer = null, activePoll = null, advanceGeneration=0;

  function sanitizeTextForSpeech(rawText, options = {}) {
    const stripped = stripMarkup(rawText, options);
    if (!options.legacy && (options.lang || state.lang) === 'nl') return stripped.trim();
    return stripped.replace(/[\[\]{}()]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function clearAutoAdvance() {
    advanceGeneration++;
    if(activePoll!==null)clearInterval(activePoll);
    activePoll=null;
    if (autoAdvanceTimer !== null) {
      clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = null;
    }
  }

  function getAvailableVoicesForLang(langCode) {
    if (!('speechSynthesis' in window)) return [];
    const meta = LANG_META[langCode] || LANG_META.en;
    const all = window.speechSynthesis.getVoices() || [];
    return all.filter((v) => {
      const vLang = (v.lang || '').toLowerCase();
      return meta.speechPrefixes.some((p) => vLang.startsWith(p.toLowerCase()));
    });
  }

  function pickBestVoice(langCode) {
    const voices = getAvailableVoicesForLang(langCode);
    const savedName = state.selectedVoices[langCode];
    if (savedName) {
      const found = voices.find((v) => v.name === savedName);
      if (found) return found;
    }
    if (langCode === 'nl') {
      const nlBe = voices.find((v) => (v.lang || '').toLowerCase().startsWith('nl-be'));
      if (nlBe) return nlBe;
      const nlNl = voices.find((v) => (v.lang || '').toLowerCase().startsWith('nl-nl'));
      if (nlNl) return nlNl;
    }
    return voices[0] || null;
  }

  function speakText(text, langCode = state.lang, onDone = null, markupOptions = {}) {
    const clean = sanitizeTextForSpeech(text, { ...markupOptions, lang: langCode });
    if (!clean || !('speechSynthesis' in window)) {
      if (typeof onDone === 'function') onDone();
      return null;
    }

    try {
      window.speechSynthesis.cancel();
    } catch (_) {}

    const meta = LANG_META[langCode] || LANG_META.en;
    const utterance = new SpeechSynthesisUtterance(clean);
    const voice = pickBestVoice(langCode);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = meta.speechLang;
    }
    utterance.rate = 0.96;

    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      if (typeof onDone === 'function') onDone();
    };

    utterance.onend = finishOnce;
    utterance.onerror = finishOnce;

    try {
      window.speechSynthesis.speak(utterance);
    } catch (_) {
      finishOnce();
      return null;
    }

    return utterance;
  }

  function scheduleAdvanceAfterSpeech(speechText, langCode = state.lang, markupOptions = {}) {
    clearAutoAdvance();
    const generation=advanceGeneration;
    let speechEnded = false;
    let timerStarted = false;
    let pollInterval = null;

    const startPostSpeechDelay = () => {
      if (timerStarted || generation!==advanceGeneration) return;
      timerStarted = true;
      if (pollInterval !== null) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
      autoAdvanceTimer = setTimeout(() => {
        autoAdvanceTimer = null;
        goToNextCard();
      }, 1000);
    };

    const onSpeechComplete = () => {
      if (speechEnded) return;
      speechEnded = true;
      startPostSpeechDelay();
    };

    const utterance = speakText(speechText, langCode, onSpeechComplete, markupOptions);
    if (!utterance) {
      onSpeechComplete();
      return;
    }

    const startedAt = Date.now();
    if(!speechEnded)activePoll=pollInterval=setInterval(() => {
      if (speechEnded || timerStarted) {
        clearInterval(pollInterval);
        pollInterval = null;
        return;
      }
      const syn = window.speechSynthesis;
      const stillSpeaking = syn && (syn.speaking || syn.pending);
      if (!stillSpeaking && Date.now() - startedAt > 250) {
        onSpeechComplete();
      } else if (Date.now() - startedAt > 12000) {
        onSpeechComplete();
      }
    }, 120);
  }

  function renderVoiceControls() {
    const select = document.getElementById('voice-select');
    const hint = document.getElementById('voice-hint');
    if (!select) return;

    const voices = getAvailableVoicesForLang(state.lang);
    const activeVoice = pickBestVoice(state.lang);
    select.innerHTML = '';

    if (voices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Системный голос по умолчанию';
      select.appendChild(opt);
      if (hint) hint.textContent = 'Голоса этого языка в браузере пока не найдены — используется системный синтез.';
      return;
    }

    voices.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      if (activeVoice && v.name === activeVoice.name) {
        opt.selected = true;
      }
      select.appendChild(opt);
    });

    if (hint) {
      hint.textContent = activeVoice
        ? `Выбран голос: ${activeVoice.name} (${activeVoice.lang})`
        : 'Используется голос по умолчанию.';
    }
  }

  function bindSpeechEvents() {
    document.getElementById('btn-speak')?.addEventListener('click', () => {
      if (state.mode === 'irregular-context' && state.currentTask) {
        speakText(state.currentTask.rawText || state.currentTask.sentence, state.lang, null, {
          pronoun: state.currentTask.pronoun || '',
          number: state.currentTask.slot || ''
        });
        return;
      }
      if (state.mode === 'irregular' && state.currentTask) {
        speakText(state.currentTask.speechText || state.currentTask.verb.lemma, state.lang);
        return;
      }
      if (state.currentTask && state.currentTask.speechText) {
        speakText(state.currentTask.speechText, state.lang);
      } else if (state.currentItem && state.currentItem.word) {
        speakText(state.currentItem.word, state.lang);
      }
    });
  }

  return {
    sanitizeTextForSpeech,
    clearAutoAdvance,
    speakText,
    scheduleAdvanceAfterSpeech,
    renderVoiceControls,
    bindSpeechEvents
  };
})();
