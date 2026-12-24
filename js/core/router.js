const {
  renderAll,
  renderStartupScreens,
  launchTrainingWithMode,
  openSettingsScreen,
  closeSettingsScreen,
  bindNavigationEvents,
  bindAuthEvents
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
    renderVerbDictionary();
  }

  function renderAuthScreen() {
    const authScreen = document.getElementById('auth-screen');
    if (authScreen) {
      authScreen.hidden = state.startupStage !== 'auth';
    }

    document.querySelectorAll('#auth-lang-switcher button[data-auth-lang]').forEach((btn) => {
      const code = btn.getAttribute('data-auth-lang');
      const active = code === state.lang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const authEmail = document.getElementById('auth-email');
    const authPass = document.getElementById('auth-password');
    if (authEmail && document.activeElement !== authEmail) authEmail.value = state.firebaseEmail || '';
    if (authPass && document.activeElement !== authPass) authPass.value = state.firebasePassword || '';

    const authErrEl = document.getElementById('auth-error');
    if (authErrEl) {
      const hasErr = Boolean(state.backendError);
      authErrEl.hidden = !hasErr;
      authErrEl.textContent = hasErr ? state.backendError : '';
    }
  }

  function renderSettingsScreen() {
    const settingsScreen = document.getElementById('settings-screen');
    if (settingsScreen) {
      settingsScreen.hidden = !state.settingsOpen;
    }

    // Share the same form selectors and event handlers between the menu and settings.
    const anchor = document.getElementById(state.settingsOpen ? 'nlGrammarSetting' : 'mode-switcher');
    const pronouns = document.getElementById('nl-pronoun-filter-wrap');
    if (pronouns.previousElementSibling !== anchor) {
      anchor.after(pronouns, document.getElementById('nl-context-person-wrap'));
    }

    const autoplayEl = document.getElementById('toggle-autoplay');
    if (autoplayEl) autoplayEl.checked = Boolean(state.autoplay);

    const toggleFsrsBtn = document.getElementById('btn-toggle-fsrs-panel');
    const fsrsChevron = document.getElementById('fsrs-panel-chevron');
    const fsrsBody = document.getElementById('fsrs-panel-body');
    if (toggleFsrsBtn) toggleFsrsBtn.setAttribute('aria-expanded', String(Boolean(state.fsrsPanelOpen)));
    if (fsrsChevron) fsrsChevron.textContent = state.fsrsPanelOpen ? '▾' : '▸';
    if (fsrsBody) fsrsBody.hidden = !state.fsrsPanelOpen;

    const retentionSlider = document.getElementById('retention-slider');
    const retentionLabel = document.getElementById('retention-value-label');
    const pct = Math.round(state.requestRetention * 100);
    if (retentionSlider) retentionSlider.value = String(pct);
    if (retentionLabel) retentionLabel.textContent = `${pct}%`;

    const fbUrl = document.getElementById('fb-url');
    const fbKey = document.getElementById('fb-api-key');
    const fbEmail = document.getElementById('fb-email');
    const fbPass = document.getElementById('fb-password');
    if (fbUrl && document.activeElement !== fbUrl) fbUrl.value = state.backendUrl || '';
    if (fbKey && document.activeElement !== fbKey) fbKey.value = state.firebaseApiKey || '';
    if (fbEmail && document.activeElement !== fbEmail) fbEmail.value = state.firebaseEmail || '';
    if (fbPass && document.activeElement !== fbPass) fbPass.value = state.firebasePassword || '';
  }

  function renderStartupScreens() {
    const loadingScreen = document.getElementById('startup-loading-screen');
    if (loadingScreen) {
      loadingScreen.hidden = state.startupStage !== 'loading';
    }
    renderAuthScreen();
    renderSettingsScreen();
  }

  let focusBeforeSettings = null;

  function openSettingsScreen(returnFocusEl = null) {
    clearAutoAdvance();
    focusBeforeSettings = returnFocusEl || null;
    state.settingsOpen = true;
    renderVoiceControls();
    renderStartupScreens();
    document.getElementById('btn-settings-back')?.focus({ preventScroll: true });
  }

  function closeSettingsScreen() {
    state.settingsOpen = false;
    renderStartupScreens();
    if (state.startupStage === 'auth') {
      document.getElementById('btn-auth-open-settings')?.focus({ preventScroll: true });
    } else {
      const target = (focusBeforeSettings && focusBeforeSettings.isConnected)
        ? focusBeforeSettings
        : document.getElementById('btn-open-drawer');
      target?.focus({ preventScroll: true });
    }
    focusBeforeSettings = null;
  }

  function launchTrainingWithMode(chosenMode) {
    if (chosenMode === 'sentences') {
      state.mode = chosenMode;
      state.lang = 'nl';
    }
    if (chosenMode && ['en-ru', 'ru-en', 'context', 'listen-write', 'dictation', 'spelling', 'irregular', 'irregular-context'].includes(chosenMode)) {
      state.mode = chosenMode;
    }
    writeLastSession(state.lang, state.mode);
    state.startupStage = 'ready';
    rebuildQueueAndNext();
    if (state.mode === 'sentences') {
      document.getElementById('sentences').focus();
      loadSentenceLessons();
    }
  }

  function bindAuthEvents() {
    document.querySelectorAll('#auth-lang-switcher button[data-auth-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-auth-lang');
        if (!nextLang || !LANG_META[nextLang]) return;
        state.lang = nextLang;
        if (state.mode === 'sentences' && nextLang !== 'nl') state.mode = 'en-ru';
        saveTrainerPreferences();
        writeLastSession(state.lang, state.mode);
        ensureValidVerbDictTabForLang(nextLang);
        renderAll();
      });
    });

    const syncAuthEmail = (e) => {
      state.firebaseEmail = e.target.value.trim();
      saveTrainerPreferences();
      state.firebaseIdToken = '';
      state.firebaseUid = '';
      const fbEmailEl = document.getElementById('fb-email');
      if (fbEmailEl && document.activeElement !== fbEmailEl) {
        fbEmailEl.value = state.firebaseEmail;
      }
    };
    document.getElementById('auth-email')?.addEventListener('input', syncAuthEmail);
    document.getElementById('auth-email')?.addEventListener('change', syncAuthEmail);

    const syncAuthPassword = (e) => {
      state.firebasePassword = e.target.value;
      saveTrainerPreferences();
      state.firebaseIdToken = '';
      state.firebaseUid = '';
      const fbPassEl = document.getElementById('fb-password');
      if (fbPassEl && document.activeElement !== fbPassEl) {
        fbPassEl.value = state.firebasePassword;
      }
    };
    document.getElementById('auth-password')?.addEventListener('input', syncAuthPassword);
    document.getElementById('auth-password')?.addEventListener('change', syncAuthPassword);

    document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const emailInput = document.getElementById('auth-email');
      const passInput = document.getElementById('auth-password');
      const submitBtn = document.getElementById('btn-auth-submit');

      if (emailInput) state.firebaseEmail = emailInput.value.trim();
      if (passInput) state.firebasePassword = passInput.value;
      state.firebaseIdToken = '';
      state.firebaseUid = '';
      saveTrainerPreferences();

      if (!state.backendUrl || !state.firebaseApiKey) {
        state.backendError = 'Не указан Database URL или Web API Key. Откройте ⚙️ Настройки.';
        renderStartupScreens();
        return;
      }
      if (!state.firebaseEmail || !state.firebasePassword) {
        state.backendError = 'Введите Email и пароль.';
        renderStartupScreens();
        return;
      }

      state.backendError = '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Входим…';
      }
      renderStartupScreens();

      try {
        const res = await pullFromBackend(false);
        if (res && res.ok && !state.backendError) {
          writeLastSession(state.lang, state.mode);
          launchTrainingWithMode(state.mode);
        } else {
          renderStartupScreens();
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Войти';
        }
      }
    });
  }

  function bindNavigationEvents() {
    document.querySelectorAll('#lang-switcher button[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.getAttribute('data-lang');
        if (!nextLang || !LANG_META[nextLang]) return;
        if (state.mode === 'sentences' && nextLang !== 'nl') state.mode = 'en-ru';
        state.lang = nextLang;
        saveTrainerPreferences();
        writeLastSession(state.lang, state.mode);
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
        writeLastSession(state.lang, state.mode);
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
    launchTrainingWithMode,
    openSettingsScreen,
    closeSettingsScreen,
    bindNavigationEvents,
    bindAuthEvents
  };
})();
