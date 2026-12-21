const {
  renderAll,
  renderStartupScreens,
  bindNavigationEvents
} = (() => {
  function renderAll() {
    renderNlGrammarSetting();
    const sentencePage = state.mode === 'sentences' && state.startupStage === 'ready';
    document.querySelector('main').classList.toggle('sentence-page', sentencePage);
    document.getElementById('sentences').hidden = !sentencePage;
    ensureValidVerbDictTabForLang(state.lang);
    renderStartupScreens();
    renderDrawerSectionOrder();
    renderLanguageButtons();
    if (sentencePage) document.getElementById('header-title').textContent = 'Собери предложение · NL';
    renderStats();
    renderCategories();
    renderModes();
    renderNlPronounFilter();
    renderNlContextControls();
    renderVoiceControls();
    renderPromptAndOptions();
    renderDictionary();
    renderVerbDictionary();
  }

  function renderStartupScreens() {
    const loadingScreen = document.getElementById('startup-loading-screen');
    const pickerScreen = document.getElementById('mode-picker-screen');
    const meta = getCurrentLangMeta();

    if (loadingScreen) {
      loadingScreen.classList.toggle('hidden', state.startupStage !== 'loading');
    }
    if (pickerScreen) {
      const showPicker = state.startupStage === 'picker';
      pickerScreen.classList.toggle('hidden', !showPicker);
      pickerScreen.classList.toggle('flex', showPicker);
    }

    document.querySelectorAll('#picker-lang-switcher button[data-picker-lang]').forEach((btn) => {
      const code = btn.getAttribute('data-picker-lang');
      btn.classList.toggle('is-active', code === state.lang);
    });

    const enRuLabel = document.getElementById('picker-label-en-ru');
    const ruEnLabel = document.getElementById('picker-label-ru-en');
    if (enRuLabel) enRuLabel.textContent = `${meta.targetCode} → RU`;
    if (ruEnLabel) ruEnLabel.textContent = `RU → ${meta.targetCode}`;

    document.querySelectorAll('#picker-modes-grid button[data-picker-mode]').forEach((btn) => {
      const m = btn.getAttribute('data-picker-mode');
      btn.classList.toggle('is-active', m === state.mode);
    });

    const pickerErrEl = document.getElementById('picker-db-error');
    if (pickerErrEl) {
      const hasErr = Boolean(state.backendError);
      pickerErrEl.classList.toggle('hidden', !hasErr);
      pickerErrEl.textContent = hasErr ? `ошибка связи с БД: ${state.backendError}` : '';
    }
  }

  function launchTrainingWithMode(chosenMode) {
    if (chosenMode === 'sentences') {
      state.mode = chosenMode;
      state.lang = 'nl';
    }
    if (chosenMode && ['en-ru', 'ru-en', 'context', 'listen-write', 'dictation', 'spelling', 'irregular', 'irregular-context'].includes(chosenMode)) {
      state.mode = chosenMode;
    }
    state.startupStage = 'ready';
    rebuildQueueAndNext();
    if (state.mode === 'sentences') {
      document.getElementById('sentences').focus();
      loadSentenceLessons();
    }
  }

  function bindNavigationEvents() {
    document.querySelectorAll('#picker-lang-switcher button[data-picker-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-picker-lang');
        if (!nextLang || !LANG_META[nextLang]) return;
        state.lang = nextLang;
        saveTrainerPreferences();
        ensureValidVerbDictTabForLang(nextLang);
        renderAll();
      });
    });

    document.querySelectorAll('#picker-modes-grid button[data-picker-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosenMode = btn.getAttribute('data-picker-mode');
        launchTrainingWithMode(chosenMode);
      });
    });

    document.querySelectorAll('#lang-switcher button[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-lang');
        if (!nextLang || !LANG_META[nextLang]) return;
        if (state.mode === 'sentences' && nextLang !== 'nl') state.mode = 'en-ru';
        state.lang = nextLang;
        saveTrainerPreferences();
        ensureValidVerbDictTabForLang(nextLang);
        state.practiceAhead = false;
        state.cycleItemIds = [];
        state.cycleReviewedIds = {};
        state.cycleCorrectIds = {};
        state.cycleAttempts = 0;
        state.cycleCorrectAttempts = 0;
        if (state.startupStage === 'ready') {
          rebuildQueueAndNext();
        } else {
          renderAll();
        }
      });
    });

    document.querySelectorAll('#mode-switcher button[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-mode');
        if (!nextMode) return;
        if (nextMode === 'sentences') {
          setDrawerOpen(false);
          launchTrainingWithMode(nextMode);
          return;
        }
        if (state.mode === 'sentences') setDrawerOpen(false);
        state.mode = nextMode;
        saveTrainerPreferences();
        state.practiceAhead = false;
        state.cycleItemIds = [];
        state.cycleReviewedIds = {};
        state.cycleCorrectIds = {};
        state.cycleAttempts = 0;
        state.cycleCorrectAttempts = 0;
        if (state.startupStage !== 'ready') {
          launchTrainingWithMode(nextMode);
        } else {
          rebuildQueueAndNext();
        }
      });
    });
  }

  return {
    renderAll,
    renderStartupScreens,
    bindNavigationEvents
  };
})();
