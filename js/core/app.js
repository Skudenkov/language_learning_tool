(() => {
  let startupTimer = null;
  let authRequestId = 0;

  function bindEvents() {
    bindDrawerEvents();
    bindAuthEvents();
    bindNavigationEvents();
    bindKeyboardEvents();
    bindSettingsEvents();
    bindSpeechEvents();
    document.getElementById('btn-check-input')?.addEventListener('click', handleInputAnswer);
    document.getElementById('btn-check-irregular')?.addEventListener('click', () => handleIrregularCheck(false));
    document.getElementById('btn-toggle-en-hint')?.addEventListener('click', () => {
      state.enHintVisible = !state.enHintVisible;
      renderPromptAndOptions();
    });

    document.getElementById('btn-flag').addEventListener('click', flagCurrentItem);
    document.getElementById('btn-dont-know')?.addEventListener('click', handleDontKnow);
    document.getElementById('btn-next')?.addEventListener('click', goToNextCard);

    document.getElementById('btn-practice-ahead')?.addEventListener('click', () => {
      state.practiceAhead = true;
      rebuildQueueAndNext();
    });
    document.getElementById('btn-show-all-words')?.addEventListener('click', () => {
      state.category = 'Все слова';
      state.practiceAhead = false;
      rebuildQueueAndNext();
    });
  }

  async function initApp() {
    loadTrainerPreferences();
    const lastSession = readLastSession();
    state.lang = lastSession.lang;
    state.mode = lastSession.mode;
    document.getElementById('nlGrammarLegend').innerHTML = NlMarkup.legendHtml();
    bindEvents();

    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => {
        renderVoiceControls();
      };
    }

    state.startupStage = 'loading';
    state.backendError = '';
    renderAll();

    const hasCreds = Boolean(state.backendUrl && state.firebaseApiKey && state.firebaseEmail && state.firebasePassword);
    if (!hasCreds) {
      state.startupStage = 'auth';
      renderStartupScreens();
      return;
    }

    const reqId = ++authRequestId;
    if (startupTimer !== null) clearTimeout(startupTimer);
    startupTimer = setTimeout(() => {
      startupTimer = null;
      if (reqId === authRequestId && state.startupStage === 'loading') {
        state.backendError = 'ошибка связи с БД: превышено время ожидания.';
        state.startupStage = 'auth';
        renderStartupScreens();
      }
    }, 8000);

    const res = await pullFromBackend(true);
    if (startupTimer !== null) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (reqId !== authRequestId || state.startupStage !== 'loading') return;

    if (res && res.ok && !state.backendError) {
      writeLastSession(state.lang, state.mode);
      launchTrainingWithMode(state.mode);
    } else {
      state.startupStage = 'auth';
      renderStartupScreens();
    }
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
