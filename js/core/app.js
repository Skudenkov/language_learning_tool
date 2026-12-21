(() => {
  let startupTimer = null;

  function bindEvents() {
    bindDrawerEvents();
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
    document.getElementById('nlGrammarLegend').innerHTML = NlMarkup.legendHtml();
    bindEvents();

    if ('speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => {
        renderVoiceControls();
      };
    }

    state.startupStage = 'loading';
    renderAll();

    const finishLoadingToPicker = () => {
      if (startupTimer !== null) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (state.startupStage === 'loading') {
        state.startupStage = 'picker';
        renderStartupScreens();
      }
    };

    if (startupTimer !== null) clearTimeout(startupTimer);
    startupTimer = setTimeout(finishLoadingToPicker, 8000);

    if (state.backendUrl && state.firebaseApiKey && state.firebaseEmail && state.firebasePassword) {
      await pullFromBackend(true);
    } else {
      state.backendError = 'Отсутствуют параметры подключения к Firebase.';
    }

    finishLoadingToPicker();
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
