const {
  formatActiveContourHeader,
  formatActiveVerbFormContourHeader,
  mapNlTenseDisplay,
  renderCardGrammarBadges,
  renderPromptAndOptions
} = (() => {
  function formatActiveContourHeader(entity, track, scheduler, nowMs) {
    const c = getEntityFsrsContour(entity, track, nowMs);
    if (c.status === 'new' || (c.reps || 0) === 0) {
      return getTrackLabel(track, true);
    }
    const elapsedDays = c.lastReview ? Math.max(0, (nowMs - c.lastReview) / 86400000) : 0;
    const rPct = Math.round(scheduler.retrievability(elapsedDays, c.stability) * 100);
    return `${getTrackLabel(track, false)} · S: ${(c.stability || 0).toFixed(1)}д · D: ${(c.difficulty || 5).toFixed(1)} · R: ${rPct}%`;
  }

  function formatActiveVerbFormContourHeader(verb, formKey, track, scheduler, nowMs, lang = state.lang) {
    const c = getVerbFormFsrsContour(verb, formKey, track, lang, nowMs);
    const formPrefix = lang === 'nl' ? '' : `${getVerbFormLabel(formKey, lang)} · `;
    if (c.status === 'new' || (c.reps || 0) === 0) {
      return `${formPrefix}${getTrackLabel(track, true)}`;
    }
    const elapsedDays = c.lastReview ? Math.max(0, (nowMs - c.lastReview) / 86400000) : 0;
    const rPct = Math.round(scheduler.retrievability(elapsedDays, c.stability) * 100);
    return `${formPrefix}S: ${(c.stability || 0).toFixed(1)}д · D: ${(c.difficulty || 5).toFixed(1)} · R: ${rPct}%`;
  }

  function mapNlTenseDisplay(rawTense) {
    const t = String(rawTense || '').trim().toLowerCase();
    if (t === 'ott') return 'presens';
    if (t === 'ovt') return 'Imperfectum';
    if (t === 'vtt' || t === 'perfectum') return 'Perfectum';
    return rawTense || '';
  }

  function mapNlNumberDisplay(rawSlot) {
    const numCat = normalizeNumberCategory(rawSlot);
    if (numCat === 'pluralis') return 'pluralis';
    if (numCat === 'singularis') return 'singularis';
    return NL_SLOT_LABELS[rawSlot] || rawSlot || '';
  }

  function renderCardGrammarBadges(verb, extraInfo = {}) {
    const container = document.getElementById('card-grammar-badges');
    if (!container) return;
    container.innerHTML = '';

    if (state.lang !== 'nl' || !verb) return;

    const isNlContext = state.lang === 'nl' && state.mode === 'irregular-context';
    const compactClass = isNlContext ? ' meta-badge-compact' : '';
    const auxList = Array.isArray(verb.auxiliary)
      ? verb.auxiliary
      : (verb.auxiliary ? [verb.auxiliary] : []);

    if (isNlContext && auxList.length > 0) {
      auxList.forEach((auxItem) => {
        const badge = document.createElement('span');
        const isZijn = String(auxItem).toLowerCase() === 'zijn';
        badge.className = `meta-badge ${isZijn ? 'meta-badge-aux-zijn' : 'meta-badge-aux'}${compactClass}`;
        badge.textContent = auxItem;
        container.appendChild(badge);
      });
    } else if (verb.hasPerfectum !== false) {
      const auxLabel = formatAuxiliaryLabel(verb.auxiliary);
      const auxBadge = document.createElement('span');
      auxBadge.className = `meta-badge meta-badge-aux${compactClass}`;
      auxBadge.textContent = isNlContext ? auxLabel : `aux: ${auxLabel}`;
      container.appendChild(auxBadge);
    }

    const secondTagText = extraInfo.tense
      ? (isNlContext ? mapNlTenseDisplay(extraInfo.tense) : extraInfo.tense)
      : '';

    if (secondTagText) {
      const tenseBadge = document.createElement('span');
      tenseBadge.className = `meta-badge${compactClass}`;
      tenseBadge.textContent = secondTagText;
      container.appendChild(tenseBadge);
    }

    if (extraInfo.slot) {
      const thirdTagText = isNlContext
        ? mapNlNumberDisplay(extraInfo.slot)
        : (NL_SLOT_LABELS[extraInfo.slot] || extraInfo.slot);
      const isDuplicateOfSecond =
        Boolean(thirdTagText) &&
        Boolean(secondTagText) &&
        thirdTagText.trim().toLowerCase() === secondTagText.trim().toLowerCase();

      if (thirdTagText && !isDuplicateOfSecond) {
        const slotBadge = document.createElement('span');
        slotBadge.className = `meta-badge${compactClass}`;
        slotBadge.textContent = thirdTagText;
        container.appendChild(slotBadge);
      }
    }
  }

  function renderPromptAndOptions() {
    renderFlag(document.getElementById('btn-flag'), state.currentItem?.flagged === true);
    const activeView = document.getElementById('active-task-view');
    const emptyView = document.getElementById('empty-state-view');
    const badgesWrap = document.getElementById('card-grammar-badges');
    const metaEl = document.getElementById('prompt-meta');
    const textStack = document.getElementById('prompt-text-stack');
    const mainEl = document.getElementById('prompt-main');
    const subEl = document.getElementById('prompt-sub');

    if (textStack && mainEl && subEl) {
      if (state.lang === 'nl' && state.mode === 'irregular-context') {
        textStack.appendChild(subEl);
        textStack.appendChild(mainEl);
      } else {
        textStack.appendChild(mainEl);
        textStack.appendChild(subEl);
      }
    }

    const detailEl = document.getElementById('prompt-feedback-detail');
    const choicesEl = document.getElementById('choices-container');
    const inputWrap = document.getElementById('input-container');
    const irrWrap = document.getElementById('irregular-forms-container');
    const statusEl = document.getElementById('status-banner');
    const aheadBadge = document.getElementById('ahead-badge');

    const now = Date.now();
    const scheduler = getScheduler();
    const activeTrack = getFsrsTrackForMode(state.mode);

    if (aheadBadge) {
      aheadBadge.classList.toggle('hidden', !state.practiceAhead);
    }

    if (statusEl && !state.answered) {
      statusEl.textContent = '';
      statusEl.style.color = 'var(--text-muted)';
    }

    if (detailEl && !state.answered) {
      detailEl.classList.add('hidden');
      detailEl.innerHTML = '';
    }

    document.getElementById('context-type')?.remove();
    if (!state.currentItem || !state.currentTask) {
      choicesEl?.replaceChildren();
      if (activeView) activeView.classList.add('hidden');
      if (emptyView) {
        emptyView.classList.remove('hidden');
        emptyView.classList.add('flex');
      }
      const nextTextEl = document.getElementById('empty-next-review-text');
      const positions=window.Account?.repo?.positions;
      if(state.lang==='nl' && positions && !positions.Mond?.lessonId && !positions.Schrif?.lessonId && nextTextEl) {
        nextTextEl.textContent='Выберите текущий урок Mond или Schrif в настройках «Мой курс NL». До выбора доступны только базовые конструкции.';
        return;
      }
      if (state.mode === 'irregular-context' && state.lang === 'nl') {
        let next = null;
        for (const [task] of state.nlContextForms) {
          const c = getVerbFormFsrsContour(task.verb, task.formKey, 'recognition', 'nl', now);
          if (getNlContextSchedule(c, now) !== 'future') continue;
          if (!next || c.due < next.due) next = { due: c.due, task };
        }
        if (nextTextEl) {
          nextTextEl.textContent = next
            ? `Ближайшее повторение через ~${Math.max(1, Math.round((next.due - now) / 60000))} мин (${NlMarkup.clean(next.task.verb.lemma)}, ${getVerbFormLabel(next.task.formKey, 'nl')}).`
            : 'Нет доступных примеров для выбранных настроек.';
        }
        return;
      }
      const pool = getFilteredCards(now, activeTrack);
      const futureCards = pool
        .filter((c) => {
          const fsrs = getEntityFsrsContour(c, activeTrack, now);
          return fsrs.status !== 'new' && (fsrs.due || 0) > now;
        })
        .sort((a, b) => (getEntityFsrsContour(a, activeTrack, now).due || 0) - (getEntityFsrsContour(b, activeTrack, now).due || 0));

      if (nextTextEl) {
        if (futureCards.length > 0) {
          const nextDue = getEntityFsrsContour(futureCards[0], activeTrack, now).due || now;
          const diffMin = Math.max(1, Math.round((nextDue - now) / 60000));
          nextTextEl.textContent = `Ближайшее плановое повторение (${getTrackLabel(activeTrack)}) через ~${diffMin} мин (${plainTerm(futureCards[0].word)}).`;
        } else {
          nextTextEl.textContent = 'Нет карточек к повтору в текущем разделе или данные на бэкенде отсутствуют.';
        }
      }
      return;
    }

    if (activeView) activeView.classList.remove('hidden');
    if (emptyView) {
      emptyView.classList.add('hidden');
      emptyView.classList.remove('flex');
    }

    updateIrregularActions();
    if (choicesEl) {
      choicesEl.innerHTML = '';
      choicesEl.classList.add('hidden');
    }
    if (inputWrap) {
      inputWrap.classList.add('hidden');
      inputWrap.classList.remove('flex');
    }
    if (irrWrap) {
      irrWrap.classList.add('hidden');
      irrWrap.classList.remove('flex');
    }

    const diffPreview = document.getElementById('char-diff-preview');
    if (diffPreview && !state.answered) {
      diffPreview.classList.add('hidden');
      diffPreview.innerHTML = '';
    }

    const view = { badgesWrap, metaEl, mainEl, subEl, scheduler, now, activeTrack, choicesEl, inputWrap, irrWrap };
    if (state.mode === 'irregular-context') return renderIrregularContextPrompt(view);
    if (state.mode === 'irregular') return renderIrregularPrompt(view);
    renderVocabularyPrompt(view);
  }

  return {
    formatActiveContourHeader,
    formatActiveVerbFormContourHeader,
    mapNlTenseDisplay,
    renderCardGrammarBadges,
    renderPromptAndOptions
  };
})();
