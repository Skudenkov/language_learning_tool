const {
  renderVerbDictionary,
  renderDictionary
} = (() => {
  function getVerbFormsForTab(verb, tabKey, lang = state.lang) {
    const f = verb.forms || {};
    const conj = verb.conjugation || {};
    const lemma = f.v1 || verb.lemma || '—';

    if (lang === 'nl') {
      const perfectumFromConj = conj.perfectum && conj.perfectum[tabKey];
      const aux = Array.isArray(verb.auxiliary) ? verb.auxiliary[0] : verb.auxiliary;
      const part = f.participle || '';
      const perfectum = perfectumFromConj || (aux && part ? `${aux} ${part}` : '—');

      const imperfectumFromConj = conj.imperfectum && conj.imperfectum[tabKey];
      let imperfectum = imperfectumFromConj || '';
      if (!imperfectum) {
        if (tabKey === 'wij_jullie_zij') {
          imperfectum = f.pastPl || '—';
        } else {
          imperfectum = f.pastSg || '—';
        }
      }

      const ottFormKeyMap = {
        ik: 'ott:ik',
        jij: 'ott:jij_u',
        u: 'ott:jij_u',
        hij_zij_het: 'ott:hij_zij_het',
        wij_jullie_zij: 'ott:wij_jullie_zij'
      };
      const ovtFormKey = tabKey === 'wij_jullie_zij' ? 'ovt:pl' : 'ovt:sg';

      return {
        col1: NlMarkup.clean(lemma),
        col1FormKey: ottFormKeyMap[tabKey] || 'ott:ik',
        col2: perfectum,
        col2FormKey: 'perfectum:perfectum',
        col3: imperfectum,
        col3FormKey: ovtFormKey
      };
    }

    if (lang === 'fr') {
      const v1 = f.v1 || verb.lemma || '—';
      const v2 = f.v2 || '—';
      const v3 = f.v3 || '—';

      let tabForm = v1;
      let tabFormKey = 'v1';
      if (tabKey === 'tu') {
        tabForm = f.presTu || '—';
      } else if (tabKey === 'il_elle_on') {
        tabForm = f.presIl || '—';
      } else if (tabKey === 'nous_vous_ils') {
        tabForm = f.presNous || '—';
      } else if (tabKey === 'participe_passe') {
        tabForm = v3;
        tabFormKey = 'v3';
      } else {
        tabForm = f.presJe ? `${v1} (${f.presJe})` : v1;
      }

      return {
        col1: v1,
        col1FormKey: 'v1',
        col2: tabForm,
        col2FormKey: tabFormKey,
        col3: `${v2} / ${v3}`,
        col3FormKey: 'v2'
      };
    }

    const v1 = f.v1 || verb.lemma || '—';
    const v2 = f.v2 || '—';
    const v3 = f.v3 || '—';
    const thirdSg = f.pres3sg || '—';

    let tabForm = v1;
    let tabFormKey = 'v1';
    if (tabKey === 'he_she_it') {
      tabForm = thirdSg;
    } else if (tabKey === 'we_they') {
      tabForm = v1;
    } else if (tabKey === 'v2_past') {
      tabForm = v2;
      tabFormKey = 'v2';
    } else if (tabKey === 'v3_participle') {
      tabForm = v3;
      tabFormKey = 'v3';
    }

    return {
      col1: v1,
      col1FormKey: 'v1',
      col2: tabForm,
      col2FormKey: tabFormKey,
      col3: `${v2} / ${v3}`,
      col3FormKey: 'v2'
    };
  }

  function formatVerbFormMetricsCompact(verb, formKey, scheduler, nowMs, lang = state.lang) {
    const rec = getVerbFormFsrsContour(verb, formKey, 'recognition', lang, nowMs);
    const spell = getVerbFormFsrsContour(verb, formKey, 'spelling', lang, nowMs);

    const fmt = (c) => {
      if (c.status === 'new' || (c.reps || 0) === 0) return 'нов.';
      const elapsedDays = c.lastReview ? Math.max(0, (nowMs - c.lastReview) / 86400000) : 0;
      const rPct = Math.round(scheduler.retrievability(elapsedDays, c.stability) * 100);
      return `S:${(c.stability || 0).toFixed(1)}д D:${(c.difficulty || 5).toFixed(1)} R:${rPct}%`;
    };

    return `👁 ${fmt(rec)} · ✍️ ${fmt(spell)}`;
  }

  function renderVerbDictionary() {
    const meta = getCurrentLangMeta();
    const cfg = getVerbDictConfig(state.lang);
    const activeTab = ensureValidVerbDictTabForLang(state.lang);
    const verbs = getActiveIrregularVerbs();

    const titleEl = document.getElementById('verb-dict-title');
    const badgeEl = document.getElementById('verb-dict-count-badge');
    const tableLinkEl = document.getElementById('btn-verb-table-link');
    const chevronEl = document.getElementById('verb-dict-chevron');
    const bodyEl = document.getElementById('verb-dict-body');
    const tabsEl = document.getElementById('verb-pronoun-tabs');
    const th1 = document.getElementById('verb-th-col1');
    const th2 = document.getElementById('verb-th-col2');
    const th3 = document.getElementById('verb-th-col3');
    const tbodyEl = document.getElementById('verb-pronoun-table-body');

    if (titleEl) titleEl.textContent = `Словарь глаголов · ${meta.targetCode}`;
    if (badgeEl) badgeEl.textContent = String(verbs.length);
    if (tableLinkEl) tableLinkEl.classList.toggle('hidden', meta.targetCode !== 'NL');
    if (chevronEl) chevronEl.textContent = state.verbDictExpanded ? '▾' : '▸';
    if (bodyEl) {
      bodyEl.classList.toggle('hidden', !state.verbDictExpanded);
      bodyEl.classList.toggle('flex', state.verbDictExpanded);
    }

    if (th1 && cfg.headers[0]) th1.textContent = cfg.headers[0];
    if (th2 && cfg.headers[1]) th2.textContent = cfg.headers[1];
    if (th3 && cfg.headers[2]) th3.textContent = cfg.headers[2];

    if (tabsEl) {
      tabsEl.innerHTML = '';
      cfg.tabs.forEach((tab) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-pronoun-tab', tab.key);
        btn.className = `chip-btn rounded-xl px-2.5 py-1 text-xs font-semibold cursor-pointer ${tab.key === activeTab ? 'is-active' : ''}`;
        btn.textContent = tab.label;
        btn.addEventListener('click', () => {
          state.verbDictPronounTab = tab.key;
          renderVerbDictionary();
        });
        tabsEl.appendChild(btn);
      });
    }

    if (!tbodyEl) return;
    tbodyEl.innerHTML = '';

    const scheduler = getScheduler();
    const now = Date.now();

    verbs.forEach((verb) => {
      if (!verb || typeof verb !== 'object') return;
      const rowForms = getVerbFormsForTab(verb, activeTab, state.lang);
      const form = state.lang === 'nl' ? NlMarkup.verbFormatter(verb.lemma) : escapeHtml;
      const col1Metrics = formatVerbFormMetricsCompact(verb, rowForms.col1FormKey, scheduler, now, state.lang);
      const col2Metrics = state.lang === 'nl' && verb.hasPerfectum === false
        ? '' : formatVerbFormMetricsCompact(verb, rowForms.col2FormKey, scheduler, now, state.lang);
      const col3Metrics = state.lang === 'nl'
        ? formatVerbFormMetricsCompact(verb, rowForms.col3FormKey, scheduler, now, state.lang)
        : `${formatVerbFormMetricsCompact(verb, 'v2', scheduler, now, state.lang)} / ${formatVerbFormMetricsCompact(verb, 'v3', scheduler, now, state.lang)}`;

      const auxBadgeHtml = state.lang === 'nl' && verb.hasPerfectum !== false
        ? `<span class="meta-badge meta-badge-aux ml-1">${escapeHtml(formatAuxiliaryLabel(verb.auxiliary))}</span>`
        : '';

      const tr = document.createElement('tr');
      tr.style.borderBottom = '1px solid var(--border-subtle)';
      tr.innerHTML = `
        <td class="py-2 px-2 align-top">
          <div class="font-semibold">${form(rowForms.col1)}${auxBadgeHtml}</div>
          <div class="text-[10px] leading-tight mt-0.5" style="color: var(--text-muted);">${escapeHtml(col1Metrics)}</div>
        </td>
        <td class="py-2 px-2 align-top">
          <div>${form(rowForms.col2)}</div>
          <div class="text-[10px] leading-tight mt-0.5" style="color: var(--text-muted);">${escapeHtml(col2Metrics)}</div>
        </td>
        <td class="py-2 px-2 align-top">
          <div>${form(rowForms.col3)}</div>
          <div class="text-[10px] leading-tight mt-0.5" style="color: var(--text-muted);">${escapeHtml(col3Metrics)}</div>
        </td>
      `;
      tbodyEl.appendChild(tr);
    });
  }

  function renderDictionary() {
    const meta = getCurrentLangMeta();
    const vocab = getActiveVocab();
    const titleEl = document.getElementById('dict-title');
    const countBadge = document.getElementById('dict-count-badge');
    const chevron = document.getElementById('dict-chevron');
    const listEl = document.getElementById('dictionary-list');

    if (titleEl) titleEl.textContent = `Словарь · ${meta.targetCode}`;
    if (countBadge) countBadge.textContent = String(vocab.length);
    if (chevron) chevron.textContent = state.dictExpanded ? '▾' : '▸';

    if (!listEl) return;
    listEl.classList.toggle('hidden', !state.dictExpanded);
    listEl.classList.toggle('flex', state.dictExpanded);
    if (!state.dictExpanded) return;

    const scheduler = getScheduler();
    const now = Date.now();
    listEl.innerHTML = '';

    vocab.forEach((card) => {
      if (!card || typeof card !== 'object') return;
      const rec = getEntityFsrsContour(card, 'recognition', now);
      const spell = getEntityFsrsContour(card, 'spelling', now);

      const formatContourSummary = (c) => {
        if (c.status === 'new' || (c.reps || 0) === 0) return 'новая';
        const elapsedDays = c.lastReview ? Math.max(0, (now - c.lastReview) / 86400000) : 0;
        const rPct = Math.round(scheduler.retrievability(elapsedDays, c.stability) * 100);
        return `S:${(c.stability || 0).toFixed(1)}д D:${(c.difficulty || 5).toFixed(1)} R:${rPct}%`;
      };

      const row = document.createElement('div');
      row.className = 'rounded-xl p-2.5 flex items-start justify-between gap-2 text-xs';
      row.style.backgroundColor = 'var(--bg-card)';
      row.style.border = '1px solid var(--border-subtle)';

      row.innerHTML = `
        <div class="min-w-0 flex-1">
          <div class="font-semibold truncate">${escapeHtml(card.emoji || '📘')} ${state.lang === 'nl' ? NlMarkup.html(readNlCard(card).parts) : escapeHtml(card.word)}</div>
          <div class="truncate" style="color: var(--text-muted);">${escapeHtml(card.ru || '')}</div>
          <div class="text-[11px] mt-0.5 flex flex-wrap gap-x-2" style="color: var(--text-muted);">
            <span>👁 Узнавание: ${escapeHtml(formatContourSummary(rec))}</span>
            <span>✍️ Написание: ${escapeHtml(formatContourSummary(spell))}</span>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" data-action="speak" class="chip-btn rounded-lg px-2 py-1 cursor-pointer" title="Озвучить">🔊</button>
        </div>
      `;

      row.querySelector('[data-action="speak"]').addEventListener('click', () => {
        speakText(card.word, state.lang);
      });

      listEl.appendChild(row);
    });
  }

  return {
    renderVerbDictionary,
    renderDictionary
  };
})();
