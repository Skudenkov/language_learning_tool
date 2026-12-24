const {
  LANG_META,
  CATEGORIES,
  TOPIC_CATEGORIES,
  NL_SLOT_LABELS,
  VERB_FORM_SPECS_BY_LANG,
  state,
  getCurrentLangMeta,
  getActiveVocab,
  getActiveIrregularVerbs,
  getVerbDictConfig,
  ensureValidVerbDictTabForLang
} = (() => {
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyB6dGxdy9XvPR6Vzs3qUB2sL_WP4GASK3k",
    authDomain: "backend-for-dictionary.firebaseapp.com",
    databaseURL: "https://backend-for-dictionary-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "backend-for-dictionary",
    storageBucket: "backend-for-dictionary.firebasestorage.app",
    messagingSenderId: "322654671133",
    appId: "1:322654671133:web:9b5ee007cee8f5259591f4",
    email: "",
    password: ""
  };

  const LANG_META = {
    en: {
      code: 'en',
      targetCode: 'EN',
      label: 'En',
      speechLang: 'en-US',
      speechPrefixes: ['en-US', 'en-GB', 'en'],
      dictNode: 'En_vocab_trainer',
      irrNode: 'Irregular_verbs_en'
    },
    nl: {
      code: 'nl',
      targetCode: 'NL',
      label: 'NL',
      speechLang: 'nl-BE',
      speechPrefixes: ['nl-BE', 'nl-NL', 'nl'],
      dictNode: 'Nl_vocab_trainer',
      irrNode: 'Irregular_verbs_nl'
    },
    fr: {
      code: 'fr',
      targetCode: 'FR',
      label: 'Fr',
      speechLang: 'fr-FR',
      speechPrefixes: ['fr-FR', 'fr-CA', 'fr'],
      dictNode: 'Fr_vocab_trainer',
      irrNode: 'Irregular_verbs_fr'
    }
  };

  const CATEGORIES = [
    'Все слова',
    'К повтору сейчас',
    'Сложные (FSRS)',
    'Текст и структура',
    'Оценка и проблемы',
    'Люди и качества',
    'Разговорные и образные'
  ];

  const TOPIC_CATEGORIES = [
    'Текст и структура',
    'Оценка и проблемы',
    'Люди и качества',
    'Разговорные и образные'
  ];

  const VERB_DICT_CONFIG_BY_LANG = {
    nl: {
      defaultTab: 'ik',
      tabs: [
        { key: 'ik', label: 'ik' },
        { key: 'jij', label: 'jij' },
        { key: 'u', label: 'u' },
        { key: 'hij_zij_het', label: 'hij / zij / het' },
        { key: 'wij_jullie_zij', label: 'wij / jullie / zij' }
      ],
      headers: ['Начальная форма', 'Перфектум', 'Имперфектум']
    },
    en: {
      defaultTab: 'v1_i_you',
      tabs: [
        { key: 'v1_i_you', label: 'I / you (V1)' },
        { key: 'he_she_it', label: 'he / she / it' },
        { key: 'we_they', label: 'we / they' },
        { key: 'v2_past', label: 'V2 (Past)' },
        { key: 'v3_participle', label: 'V3 (Participle)' }
      ],
      headers: ['Глагол (V1)', 'Форма вкладки', 'V2 / V3']
    },
    fr: {
      defaultTab: 'inf_je',
      tabs: [
        { key: 'inf_je', label: 'Inf / je' },
        { key: 'tu', label: 'tu' },
        { key: 'il_elle_on', label: 'il / elle / on' },
        { key: 'nous_vous_ils', label: 'nous / vous / ils' },
        { key: 'participe_passe', label: 'Participe passé' }
      ],
      headers: ['Infinitif', 'Форма вкладки', 'Imparfait / Passé']
    }
  };

  const NL_SLOT_LABELS = {
    ik: 'ik',
    jij_u: 'jij / u',
    hij_zij_het: 'hij / zij / het',
    wij_jullie_zij: 'wij / jullie / zij',
    sg: 'sg',
    pl: 'pl',
    perfectum: 'perfectum'
  };

  const VERB_FORM_SPECS_BY_LANG = {
    nl: [
      { key: 'ott:ik', label: 'OTT · ik' },
      { key: 'ott:jij_u', label: 'OTT · jij / u' },
      { key: 'ott:hij_zij_het', label: 'OTT · hij / zij / het' },
      { key: 'ott:wij_jullie_zij', label: 'OTT · wij / jullie / zij' },
      { key: 'ovt:sg', label: 'OVT · sg' },
      { key: 'ovt:pl', label: 'OVT · pl' },
      { key: 'perfectum:perfectum', label: 'Perfectum' }
    ],
    en: [
      { key: 'v1', label: 'V1 (Infinitive)' },
      { key: 'v2', label: 'V2 (Past Simple)' },
      { key: 'v3', label: 'V3 (Participle)' }
    ],
    fr: [
      { key: 'v1', label: 'Infinitif' },
      { key: 'v2', label: 'Imparfait' },
      { key: 'v3', label: 'Participe passé' }
    ]
  };

  const state = {
    lang: 'en',
    mode: 'en-ru',
    category: 'Все слова',
    requestRetention: 0.90,
    autoplay: true,
    nlGrammarHighlight: false,
    nlPronounFilter: 'all',
    nlTenseFilter: 'all',
    nlContextPerson: 'all',
    nlContextDifficulty: 'hard',
    maskTargetMode: 'auto',
    verbDictPronounTab: 'v1_i_you',
    verbDictExpanded: true,
    practiceAhead: false,
    drawerOpen: false,
    settingsOpen: false,
    fsrsPanelOpen: false,
    enHintVisible: false,

    vocabByLang: {
      en: [],
      nl: [],
      fr: []
    },
    irregularByLang: {
      en: [],
      nl: [],
      fr: []
    },

    queue: [],
    nlContextForms: [],
    currentItem: null,
    currentTask: null,
    promptShownAt: Date.now(),
    answered: false,
    lastAnswerCorrect: false,

    cycleNumber: 1,
    cycleItemIds: [],
    cycleReviewedIds: {},
    cycleCorrectIds: {},
    cycleAttempts: 0,
    cycleCorrectAttempts: 0,

    selectedVoices: {
      en: '',
      nl: '',
      fr: ''
    },

    backendUrl: DEFAULT_FIREBASE_CONFIG.databaseURL,
    firebaseApiKey: DEFAULT_FIREBASE_CONFIG.apiKey,
    firebaseEmail: DEFAULT_FIREBASE_CONFIG.email,
    firebasePassword: DEFAULT_FIREBASE_CONFIG.password,
    firebaseIdToken: '',
    firebaseUid: '',
    firebaseTokenExpiresAt: 0,
    backendSyncing: false,
    backendError: '',
    startupStage: 'loading'
  };

  function getCurrentLangMeta() {
    return LANG_META[state.lang] || LANG_META.en;
  }

  function getActiveVocab() {
    if (!Array.isArray(state.vocabByLang[state.lang])) {
      state.vocabByLang[state.lang] = [];
    }
    return state.vocabByLang[state.lang];
  }

  function getActiveIrregularVerbs() {
    if (!Array.isArray(state.irregularByLang[state.lang])) {
      state.irregularByLang[state.lang] = [];
    }
    return state.irregularByLang[state.lang];
  }

  function getVerbDictConfig(lang = state.lang) {
    return VERB_DICT_CONFIG_BY_LANG[lang] || VERB_DICT_CONFIG_BY_LANG.en;
  }

  function ensureValidVerbDictTabForLang(lang = state.lang) {
    const cfg = getVerbDictConfig(lang);
    const validKeys = cfg.tabs.map((t) => t.key);
    if (!validKeys.includes(state.verbDictPronounTab)) {
      state.verbDictPronounTab = cfg.defaultTab;
    }
    return state.verbDictPronounTab;
  }

  return {
    LANG_META,
    CATEGORIES,
    TOPIC_CATEGORIES,
    NL_SLOT_LABELS,
    VERB_FORM_SPECS_BY_LANG,
    state,
    getCurrentLangMeta,
    getActiveVocab,
    getActiveIrregularVerbs,
    getVerbDictConfig,
    ensureValidVerbDictTabForLang
  };
})();
