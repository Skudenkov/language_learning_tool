const {
  setDrawerOpen,
  consumeTaskFocusBeforeMenu,
  renderDrawerSectionOrder,
  renderNlGrammarSetting,
  renderLanguageButtons,
  renderCategories,
  renderModes,
  renderNlPronounFilter,
  renderNlContextControls,
  bindDrawerEvents
} = (() => {
  let taskFocusBeforeMenu = null;
  function consumeTaskFocusBeforeMenu() {
    const el = taskFocusBeforeMenu;
    taskFocusBeforeMenu = null;
    return el;
  }

  function setDrawerOpen(open, { restoreFocus = true } = {}) {
    state.drawerOpen = Boolean(open);
    const backdrop = document.getElementById('drawer-backdrop');
    const drawer = document.getElementById('nav-drawer');
    if (!backdrop || !drawer) return;

    if (state.drawerOpen) {
      renderDrawerSectionOrder();
      renderVerbDictionary();
      backdrop.classList.remove('hidden');
      requestAnimationFrame(() => {
        backdrop.classList.remove('opacity-0');
        drawer.classList.remove('-translate-x-full');
      });
    } else {
      backdrop.classList.add('opacity-0');
      drawer.classList.add('-translate-x-full');
      if (restoreFocus) {
        taskFocusBeforeMenu?.focus({ preventScroll: true });
        taskFocusBeforeMenu = null;
      }
      setTimeout(() => {
        if (!state.drawerOpen) backdrop.classList.add('hidden');
      }, 220);
    }
  }

  function renderDrawerSectionOrder() {
    const container = document.getElementById('drawer-sections-container');
    if (!container) return;

    const order = [
      'drawer-sec-lang',
      'drawer-sec-mode',
      'drawer-sec-exam',
      'drawer-sec-verb-dict'
    ];

    order.forEach((secId) => {
      const el = document.getElementById(secId);
      if (el) container.appendChild(el);
    });
    const dictLink = container.querySelector('a[href="Dictionary app.html"]');
    if (dictLink) container.appendChild(dictLink);
  }

  // Change presentation only: do not recreate inputs, shuffle choices or restart a review.
  function renderNlGrammarSetting() {
    const nl = state.lang === 'nl';
    const enabled = nl && state.nlGrammarHighlight;
    document.getElementById('nlGrammarHighlight').checked = state.nlGrammarHighlight;
    document.documentElement.classList.toggle('nl-grammar', enabled);
    document.getElementById('nlGrammarLegend').hidden = !enabled ||
      !['en-ru', 'context', 'irregular', 'irregular-context', 'sentences'].includes(state.mode);
  }

  function renderLanguageButtons() {
    const meta = getCurrentLangMeta();
    document.querySelectorAll('#lang-switcher button[data-lang]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-lang') === state.lang);
    });

    const titleEl = document.getElementById('header-title');
    if (titleEl) {
      if (state.mode === 'irregular-context') {
        titleEl.textContent = `Заучивание глаголов · ${meta.targetCode}`;
      } else {
        titleEl.textContent = `Заучивание слов · ${meta.targetCode}`;
      }
    }

    const subtitleEl = document.getElementById('header-subtitle');
    if (subtitleEl) {
      const isNlVerbContext = state.lang === 'nl' && state.mode === 'irregular-context';
      subtitleEl.classList.toggle('hidden', isNlVerbContext);
      const track = getFsrsTrackForMode(state.mode);
      const trackName = track === 'spelling' ? 'Написание' : 'Узнавание';
      subtitleEl.textContent = `FSRS-6 (${trackName}) · ${state.category}`;
    }

    const btnEnRu = document.getElementById('mode-btn-en-ru');
    const btnRuEn = document.getElementById('mode-btn-ru-en');
    if (btnEnRu) btnEnRu.textContent = `${meta.targetCode} → RU`;
    if (btnRuEn) btnRuEn.textContent = `RU → ${meta.targetCode}`;
  }

  function renderCategories() {
    const container = document.getElementById('category-list');
    if (!container) return;
    const now = Date.now();
    const track = getFsrsTrackForMode(state.mode);
    const vocab = getFilteredCards(now,track,'Все слова');
    container.innerHTML = '';

    CATEGORIES.forEach((cat) => {
      let count = 0;
      if (cat === 'Все слова') count = vocab.length;
      else if (cat === 'К повтору сейчас') count = vocab.filter((c) => isCardDue(c, now, track)).length;
      else if (cat === 'Сложные (FSRS)') count = vocab.filter((c) => isCardDifficult(c, track)).length;
      else count = vocab.filter((c) => c.category === cat).length;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip-btn rounded-xl px-2.5 py-1.5 text-xs font-medium cursor-pointer ${state.category === cat ? 'is-active' : ''}`;
      btn.textContent = `${cat} (${count})`;
      btn.addEventListener('click', () => {
        state.category = cat;
        state.practiceAhead = false;
        state.cycleItemIds = [];
        state.cycleReviewedIds = {};
        state.cycleCorrectIds = {};
        state.cycleAttempts = 0;
        state.cycleCorrectAttempts = 0;
        rebuildQueueAndNext();
      });
      container.appendChild(btn);
    });
  }

  function renderModes() {
    document.querySelectorAll('#mode-switcher button[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-mode') === state.mode);
    });
  }

  function renderNlPronounFilter() {
    const wrap = document.getElementById('nl-pronoun-filter-wrap');
    const select = document.getElementById('nl-pronoun-filter');
    if (!wrap || !select) return;
    if (select.options.length === 1) {
      for (const [key, label] of Object.entries(nlFormPronouns)) {
        select.add(new Option(label, key));
      }
    }
    const show = state.lang === 'nl' && state.mode === 'irregular';
    wrap.classList.toggle('hidden', !show);
    wrap.classList.toggle('flex', show);
    select.value = state.nlPronounFilter || 'all';
  }

  function renderNlContextControls() {
    const tenseWrap = document.getElementById('nl-tense-filter-wrap');
    const showTense = state.lang === 'nl' && state.mode === 'irregular-context';
    document.querySelectorAll('[data-nl-context-setting]').forEach((group) => {
      group.classList.toggle('hidden', !showTense);
      group.classList.toggle('flex', showTense);
    });
    document.querySelectorAll('[data-context-person], [data-verb-difficulty]').forEach((btn) => {
      const active = btn.dataset.contextPerson === state.nlContextPerson ||
        btn.dataset.verbDifficulty === state.nlContextDifficulty;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (tenseWrap) {
      tenseWrap.classList.toggle('hidden', !showTense);
      tenseWrap.classList.toggle('flex', showTense);
    }

    document.querySelectorAll('#nl-tense-filter-group button[data-tense-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tense-filter') === state.nlTenseFilter);
    });

    const maskWrap = document.getElementById('mask-target-wrap');
    const showMask = showTense && state.nlContextDifficulty === 'hard';
    if (maskWrap) {
      maskWrap.classList.toggle('hidden', !showMask);
      maskWrap.classList.toggle('flex', showMask);
    }

    document.querySelectorAll('#mask-target-group button[data-mask-target]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-mask-target') === state.maskTargetMode);
    });
  }

  function bindDrawerEvents() {
    // Capture the active field/chip before the pointer moves focus to Menu.
    document.getElementById('btn-open-drawer').addEventListener('pointerdown', () => {
      const active = document.activeElement;
      taskFocusBeforeMenu = active.closest('#study-card, #sentences') ? active : null;
    });
    document.getElementById('btn-open-drawer')?.addEventListener('click', () => setDrawerOpen(true));
    document.getElementById('btn-close-drawer')?.addEventListener('click', () => setDrawerOpen(false));
    document.getElementById('drawer-backdrop')?.addEventListener('click', () => setDrawerOpen(false));
  }

  return {
    setDrawerOpen,
    consumeTaskFocusBeforeMenu,
    renderDrawerSectionOrder,
    renderNlGrammarSetting,
    renderLanguageButtons,
    renderCategories,
    renderModes,
    renderNlPronounFilter,
    renderNlContextControls,
    bindDrawerEvents
  };
})();
