const {
  saveTrainerPreferences,
  loadTrainerPreferences,
  readLastSession,
  writeLastSession,
  bindSettingsEvents
} = (() => {
  const TRAINER_STORAGE_KEY = 'language_learning_trainer_preferences_v1';
  const LAST_SESSION_COOKIE = 'trainer_last_session';
  const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
  const VALID_MODES = [
    'en-ru', 'ru-en', 'context', 'listen-write',
    'dictation', 'spelling', 'irregular', 'irregular-context', 'sentences'
  ];

  function isCookieAvailable() {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return false;
    return typeof document !== 'undefined' && typeof document.cookie === 'string';
  }

  function getCookiePath() {
    if (typeof location === 'undefined') return '/';
    return location.pathname.replace(/[^/]*$/, '') || '/';
  }

  function normalizeSessionPair(rawLang, rawMode) {
    let lang = LANG_META[rawLang] ? rawLang : 'en';
    const mode = VALID_MODES.includes(rawMode) ? rawMode : 'en-ru';
    if (mode === 'sentences' && lang !== 'nl') lang = 'nl';
    return { lang, mode };
  }

  function writeLastSession(lang = state.lang, mode = state.mode) {
    const normalized = normalizeSessionPair(lang, mode);
    if (isCookieAvailable()) {
      const payload = encodeURIComponent(JSON.stringify(normalized));
      const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${LAST_SESSION_COOKIE}=${payload}; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax; Path=${getCookiePath()}${secure}`;
      return;
    }
    state.lang = normalized.lang;
    state.mode = normalized.mode;
    saveTrainerPreferences();
  }

  function readLastSession() {
    if (isCookieAvailable()) {
      const parts = document.cookie ? document.cookie.split('; ') : [];
      const prefix = `${LAST_SESSION_COOKIE}=`;
      const match = parts.find((part) => part.startsWith(prefix));
      if (!match) return { lang: 'en', mode: 'en-ru' };
      try {
        const parsed = JSON.parse(decodeURIComponent(match.slice(prefix.length)));
        if (!parsed || typeof parsed !== 'object') return { lang: 'en', mode: 'en-ru' };
        return normalizeSessionPair(parsed.lang, parsed.mode);
      } catch (_) {
        return { lang: 'en', mode: 'en-ru' };
      }
    }
    return normalizeSessionPair(state.lang, state.mode);
  }

  function saveTrainerPreferences() {
    LanguageLearningShared.writeStorage(TRAINER_STORAGE_KEY, {
      lang: state.lang,
      mode: state.mode,
      category: state.category,
      requestRetention: state.requestRetention,
      autoplay: state.autoplay,
      nlGrammarHighlight: state.nlGrammarHighlight,
      nlPronounFilter: state.nlPronounFilter,
      nlTenseFilter: state.nlTenseFilter,
      nlContextPerson: state.nlContextPerson,
      nlContextDifficulty: state.nlContextDifficulty,
      maskTargetMode: state.maskTargetMode,
      verbDictPronounTab: state.verbDictPronounTab,
      verbDictExpanded: state.verbDictExpanded,
      selectedVoices: state.selectedVoices,
      backendUrl: state.backendUrl,
      firebaseApiKey: state.firebaseApiKey,
      firebaseEmail: state.firebaseEmail,
      firebasePassword: state.firebasePassword
    });
  }

  function loadTrainerPreferences() {
    const saved = LanguageLearningShared.readStorage(TRAINER_STORAGE_KEY, null);
    if (!saved || typeof saved !== 'object') return;
    if (LANG_META[saved.lang]) state.lang = saved.lang;
    if (typeof saved.mode === 'string') state.mode = saved.mode;
    if (typeof saved.category === 'string') state.category = saved.category;
    if (Number.isFinite(saved.requestRetention)) {
      state.requestRetention = Math.min(0.97, Math.max(0.80, saved.requestRetention));
    }
    ['autoplay', 'nlGrammarHighlight', 'verbDictExpanded'].forEach((key) => {
      if (typeof saved[key] === 'boolean') state[key] = saved[key];
    });
    ['nlPronounFilter', 'nlTenseFilter', 'maskTargetMode', 'verbDictPronounTab'].forEach((key) => {
      if (typeof saved[key] === 'string') state[key] = saved[key];
    });
    if (state.nlPronounFilter === 'u') state.nlPronounFilter = 'jij';
    if (['jullie', 'zij_pl'].includes(state.nlPronounFilter)) state.nlPronounFilter = 'wij';
    if (['all', 'ik', 'jij', 'u', 'hij', 'wij'].includes(saved.nlContextPerson)) {
      state.nlContextPerson = saved.nlContextPerson;
    }
    if (['easy', 'hard'].includes(saved.nlContextDifficulty)) {
      state.nlContextDifficulty = saved.nlContextDifficulty;
    }
    if (saved.selectedVoices && typeof saved.selectedVoices === 'object') {
      state.selectedVoices = { ...state.selectedVoices, ...saved.selectedVoices };
    }
    ['backendUrl', 'firebaseApiKey', 'firebaseEmail', 'firebasePassword'].forEach((key) => {
      if (typeof saved[key] === 'string') state[key] = saved[key];
    });
  }

  function bindSettingsEvents() {
    document.getElementById('nlGrammarHighlight').addEventListener('change', (event) => {
      state.nlGrammarHighlight = event.target.checked;
      saveTrainerPreferences();
      renderNlGrammarSetting();
    });

    document.getElementById('toggle-autoplay')?.addEventListener('change', (e) => {
      state.autoplay = Boolean(e.target.checked);
      saveTrainerPreferences();
    });

    document.getElementById('nl-pronoun-filter')?.addEventListener('change', (e) => {
      state.nlPronounFilter = e.target.value || 'all';
      saveTrainerPreferences();
      if (state.startupStage === 'ready') {
        rebuildQueueAndNext();
      }
    });

    document.querySelectorAll('[data-context-person], [data-verb-difficulty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const person = btn.dataset.contextPerson;
        const key = person ? 'nlContextPerson' : 'nlContextDifficulty';
        const value = person || btn.dataset.verbDifficulty;
        if (state[key] === value) return;
        state[key] = value;
        state.practiceAhead = false;
        state.cycleItemIds = [];
        state.cycleReviewedIds = {};
        state.cycleCorrectIds = {};
        state.cycleAttempts = 0;
        state.cycleCorrectAttempts = 0;
        saveTrainerPreferences();
        if (state.startupStage === 'ready') rebuildQueueAndNext();
        else renderAll();
      });
    });

    document.querySelectorAll('#nl-tense-filter-group button[data-tense-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-tense-filter');
        if (!val || !['all', 'ott', 'ovt', 'perfectum'].includes(val)) return;
        state.nlTenseFilter = val;
        saveTrainerPreferences();
        if (state.startupStage === 'ready') {
          rebuildQueueAndNext();
        } else {
          renderAll();
        }
      });
    });

    document.querySelectorAll('#mask-target-group button[data-mask-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-mask-target');
        if (!val || !['auto', 'verb', 'aux'].includes(val)) return;
        state.maskTargetMode = val;
        saveTrainerPreferences();
        if (state.startupStage === 'ready') {
          rebuildQueueAndNext();
        } else {
          renderAll();
        }
      });
    });

    document.getElementById('btn-toggle-verb-dict')?.addEventListener('click', () => {
      state.verbDictExpanded = !state.verbDictExpanded;
      saveTrainerPreferences();
      renderVerbDictionary();
    });

    document.getElementById('voice-select')?.addEventListener('change', (e) => {
      state.selectedVoices[state.lang] = e.target.value || '';
      saveTrainerPreferences();
      renderVoiceControls();
      if (state.currentItem) {
        const textToSpeak = state.currentTask?.rawText || state.currentTask?.speechText || state.currentItem.word || state.currentItem.lemma;
        if (textToSpeak) speakText(textToSpeak, state.lang, null, state.currentTask || {});
      }
    });

    document.getElementById('btn-open-settings')?.addEventListener('click', () => {
      clearAutoAdvance();
      const focusEl = consumeTaskFocusBeforeMenu();
      setDrawerOpen(false, { restoreFocus: false });
      openSettingsScreen(focusEl);
    });

    document.getElementById('btn-auth-open-settings')?.addEventListener('click', () => {
      openSettingsScreen();
    });

    document.getElementById('btn-settings-back')?.addEventListener('click', () => {
      closeSettingsScreen();
    });

    document.getElementById('btn-toggle-fsrs-panel')?.addEventListener('click', () => {
      state.fsrsPanelOpen = !state.fsrsPanelOpen;
      renderStartupScreens();
    });

    document.getElementById('retention-slider')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value || 90);
      state.requestRetention = Math.min(0.97, Math.max(0.80, pct / 100));
      saveTrainerPreferences();
      const label = document.getElementById('retention-value-label');
      if (label) label.textContent = `${pct}%`;
    });

    document.getElementById('fb-url')?.addEventListener('change', (e) => {
      state.backendUrl = e.target.value.trim();
      saveTrainerPreferences();
    });
    document.getElementById('fb-api-key')?.addEventListener('change', (e) => {
      state.firebaseApiKey = e.target.value.trim();
      saveTrainerPreferences();
      state.firebaseIdToken = '';
      state.firebaseUid = '';
    });
    const syncFbEmail = (e) => {
      state.firebaseEmail = e.target.value.trim();
      saveTrainerPreferences();
      state.firebaseIdToken = '';
      state.firebaseUid = '';
      const authEmailEl = document.getElementById('auth-email');
      if (authEmailEl && document.activeElement !== authEmailEl) {
        authEmailEl.value = state.firebaseEmail;
      }
    };
    document.getElementById('fb-email')?.addEventListener('input', syncFbEmail);
    document.getElementById('fb-email')?.addEventListener('change', syncFbEmail);

    const syncFbPassword = (e) => {
      state.firebasePassword = e.target.value;
      saveTrainerPreferences();
      state.firebaseIdToken = '';
      state.firebaseUid = '';
      const authPassEl = document.getElementById('auth-password');
      if (authPassEl && document.activeElement !== authPassEl) {
        authPassEl.value = state.firebasePassword;
      }
    };
    document.getElementById('fb-password')?.addEventListener('input', syncFbPassword);
    document.getElementById('fb-password')?.addEventListener('change', syncFbPassword);

    document.getElementById('btn-fb-pull')?.addEventListener('click', () => pullFromBackend(false));
    document.getElementById('btn-fb-push')?.addEventListener('click', () => {
      const hasData = ['en', 'nl', 'fr'].some((lng) =>
        (state.vocabByLang[lng] && state.vocabByLang[lng].length > 0) ||
        (state.irregularByLang[lng] && state.irregularByLang[lng].length > 0)
      );
      if (!state.firebaseUid || !state.firebaseIdToken || !hasData) {
        const statusEl = document.getElementById('fb-sync-status');
        if (statusEl) statusEl.textContent = 'Сначала выполните вход и загрузите данные.';
        return;
      }
      pushAllFsrsMetricsToBackend(['en', 'nl', 'fr']);
    });
  }

  return {
    saveTrainerPreferences,
    loadTrainerPreferences,
    readLastSession,
    writeLastSession,
    bindSettingsEvents
  };
})();
