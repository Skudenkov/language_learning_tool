(() => {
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

    state.startupStage = 'auth';
    renderStartupScreens();
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
