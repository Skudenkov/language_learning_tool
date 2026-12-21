const {
  getFsrsTrackForMode,
  getTrackLabel,
  getEntityFsrsContour,
  getVerbFormFsrsContour,
  getVerbAggregateDue,
  isExampleBroken,
  getScheduler,
  isCardDue,
  isCardDifficult,
  recordCycleAttempt,
  applyFsrsReviewToCard,
  applyFsrsReviewToVerbForm
} = (() => {
  function getFsrsTrackForMode(mode) {
    if (
      mode === 'listen-write' ||
      mode === 'dictation' ||
      mode === 'spelling' ||
      mode === 'irregular'
    ) {
      return 'spelling';
    }
    return 'recognition';
  }

  function getTrackLabel(track, isNew = false) {
    if (track === 'spelling') {
      return isNew ? 'Новое (написание)' : 'Написание';
    }
    return isNew ? 'Новое (узнавание)' : 'Узнавание';
  }

  function getEntityFsrsContour(entity, track = 'recognition', nowMs = Date.now()) {
    if (!entity || typeof entity !== 'object') {
      return createFsrsContourState({}, nowMs);
    }
    if (!entity.fsrs || typeof entity.fsrs !== 'object') {
      entity.fsrs = {
        recognition: createFsrsContourState({}, nowMs),
        spelling: createFsrsContourState({}, nowMs)
      };
    }
    const key = track === 'spelling' ? 'spelling' : 'recognition';
    if (!entity.fsrs[key] || typeof entity.fsrs[key] !== 'object') {
      entity.fsrs[key] = createFsrsContourState({}, nowMs);
    }
    return entity.fsrs[key];
  }

  function getVerbFormFsrsContour(verb, formKey, track = 'recognition', lang = state.lang, nowMs = Date.now()) {
    if (!verb || typeof verb !== 'object') {
      return createFsrsContourState({}, nowMs);
    }
    if (!verb.fsrs || typeof verb.fsrs !== 'object') {
      verb.fsrs = { forms: {} };
    }
    if (!verb.fsrs.forms || typeof verb.fsrs.forms !== 'object') {
      verb.fsrs.forms = {};
    }
    const specs = getVerbFormSpecs(lang);
    const resolvedKey = formKey || (specs[0] && specs[0].key) || 'v1';
    if (!verb.fsrs.forms[resolvedKey] || typeof verb.fsrs.forms[resolvedKey] !== 'object') {
      verb.fsrs.forms[resolvedKey] = {
        recognition: createFsrsContourState({}, nowMs),
        spelling: createFsrsContourState({}, nowMs)
      };
    }
    const trackKey = track === 'spelling' ? 'spelling' : 'recognition';
    if (!verb.fsrs.forms[resolvedKey][trackKey]) {
      verb.fsrs.forms[resolvedKey][trackKey] = createFsrsContourState({}, nowMs);
    }
    return verb.fsrs.forms[resolvedKey][trackKey];
  }

  function getVerbAggregateDue(verb, track = 'recognition', lang = state.lang, nowMs = Date.now()) {
    const specs = getVerbFormSpecs(lang);
    let hasNew = false;
    let earliestDue = Infinity;

    specs.forEach((spec) => {
      if (verb.hasPerfectum === false && spec.key === 'perfectum:perfectum') return;
      const c = getVerbFormFsrsContour(verb, spec.key, track, lang, nowMs);
      if (c.status === 'new' || (c.reps || 0) === 0) {
        hasNew = true;
      }
      const d = typeof c.due === 'number' ? c.due : nowMs;
      if (d < earliestDue) earliestDue = d;
    });

    return {
      hasNew,
      earliestDue: Number.isFinite(earliestDue) ? earliestDue : nowMs,
      isDueNow: hasNew || earliestDue <= nowMs
    };
  }

  function isExampleBroken(ex) {
    if (!ex || typeof ex !== 'object') return false;
    return Boolean(ex.hasError || ex.brokenExample || ex.isError || ex.error);
  }

  function getScheduler() {
    return new FSRS6SchedulerShared(FSRS6_DEFAULT_WEIGHTS, state.requestRetention);
  }

  function isCardDue(card, nowMs = Date.now(), track = getFsrsTrackForMode(state.mode)) {
    const c = getEntityFsrsContour(card, track, nowMs);
    return c.status === 'new' || (c.due || 0) <= nowMs;
  }

  function isCardDifficult(card, track = getFsrsTrackForMode(state.mode)) {
    const c = getEntityFsrsContour(card, track);
    return (c.lapses || 0) > 0 || (c.difficulty || 5) >= 6.8;
  }

  function recordCycleAttempt(itemId, allIdsInPool, isCorrect) {
    if (Array.isArray(allIdsInPool) && allIdsInPool.length > 0) {
      if (!Array.isArray(state.cycleItemIds) || state.cycleItemIds.length === 0) {
        state.cycleItemIds = [...allIdsInPool];
      } else {
        allIdsInPool.forEach((id) => {
          if (!state.cycleItemIds.includes(id)) state.cycleItemIds.push(id);
        });
      }
    }

    state.cycleAttempts = (state.cycleAttempts || 0) + 1;
    if (isCorrect) {
      state.cycleCorrectAttempts = (state.cycleCorrectAttempts || 0) + 1;
      state.cycleCorrectIds[itemId] = true;
    }
    state.cycleReviewedIds[itemId] = true;

    const targetIds = state.cycleItemIds.length > 0 ? state.cycleItemIds : [itemId];
    const completedAll = targetIds.every((id) => Boolean(state.cycleReviewedIds[id]));
    if (completedAll && targetIds.length > 0) {
      state.cycleNumber += 1;
      state.cycleReviewedIds = {};
      state.cycleCorrectIds = {};
      state.cycleAttempts = 0;
      state.cycleCorrectAttempts = 0;
    }
  }

  function computeRatingFromElapsed(isCorrect, elapsedMs, isVerb = false) {
    if (!isCorrect) return 1;
    const sec = Math.max(0, elapsedMs) / 1000;
    if (isVerb) {
      if (sec < 3) return 4;
      if (sec < 6) return 3;
      return 2;
    }
    if (sec < 2) return 4;
    if (sec < 5) return 3;
    return 2;
  }

  function applyFsrsReviewToCard(card, isCorrect) {
    const now = Date.now();
    const elapsedMs = now - (state.promptShownAt || now);
    const track = getFsrsTrackForMode(state.mode);
    const rating = computeRatingFromElapsed(isCorrect, elapsedMs, false);
    const scheduler = getScheduler();
    const currentContour = getEntityFsrsContour(card, track, now);
    const updated = scheduler.review(currentContour, rating, now);
    card.fsrs[track] = updated;

    const poolIds = getFilteredCards(now, track).map((c) => c.id);
    recordCycleAttempt(card.id, poolIds, isCorrect);
    syncFsrsMetricsToBackend([{ lang: state.lang, kind: 'vocab', item: card }]);
    return rating;
  }

  function applyFsrsReviewToVerbForm(verb, formKey, isCorrect, track, cycleItemId = null, cycleAllIds = null, lang = state.lang, shouldSync = true) {
    const now = Date.now();
    const elapsedMs = now - (state.promptShownAt || now);
    const rating = computeRatingFromElapsed(isCorrect, elapsedMs, true);
    const scheduler = getScheduler();
    const currentContour = getVerbFormFsrsContour(verb, formKey, track, lang, now);
    const updated = scheduler.review(currentContour, rating, now);
    verb.fsrs.forms[formKey][track] = updated;

    if (cycleItemId) {
      const idsPool = Array.isArray(cycleAllIds) && cycleAllIds.length > 0
        ? cycleAllIds
        : [cycleItemId];
      recordCycleAttempt(cycleItemId, idsPool, isCorrect);
    }
    if (shouldSync) {
      syncFsrsMetricsToBackend([{ lang, kind: 'verb', item: verb }]);
    }
    return rating;
  }

  return {
    getFsrsTrackForMode,
    getTrackLabel,
    getEntityFsrsContour,
    getVerbFormFsrsContour,
    getVerbAggregateDue,
    isExampleBroken,
    getScheduler,
    isCardDue,
    isCardDifficult,
    recordCycleAttempt,
    applyFsrsReviewToCard,
    applyFsrsReviewToVerbForm
  };
})();
