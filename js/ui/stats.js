function renderStats() {
  const now = Date.now();
  const track = getFsrsTrackForMode(state.mode);
  const isVerbMode = state.mode === 'irregular' || state.mode === 'irregular-context';

  let totalCount = 0;
  let dueCount = 0;
  let newCount = 0;

  if (state.lang === 'nl' && state.mode === 'irregular-context') {
    totalCount = state.nlContextForms.length;
    for (const [task] of state.nlContextForms) {
      const c = getVerbFormFsrsContour(task.verb, task.formKey, 'recognition', 'nl', now);
      const schedule = getNlContextSchedule(c, now);
      if (schedule === 'new') newCount += 1;
      if (schedule === 'due') dueCount += 1;
    }
  } else if (isVerbMode) {
    const verbs = getActiveIrregularVerbs();
    totalCount = verbs.length;
    verbs.forEach((v) => {
      const agg = getVerbAggregateDue(v, track, state.lang, now);
      if (agg.hasNew) {
        newCount += 1;
        dueCount += 1;
      } else if (agg.earliestDue <= now) {
        dueCount += 1;
      }
    });
  } else {
    const vocab = getFilteredCards(now,track);
    totalCount = vocab.length;
    dueCount = vocab.filter((c) => isCardDue(c, now, track)).length;
    newCount = vocab.filter((c) => getEntityFsrsContour(c, track, now).status === 'new').length;
  }

  document.getElementById('count-total-label').textContent =
    state.lang === 'nl' && state.mode === 'irregular-context' ? 'Форм в разделе' : 'Всего в базе';
  const elTotal = document.getElementById('count-total');
  const elDue = document.getElementById('count-due');
  const elNew = document.getElementById('count-new');
  if (elTotal) elTotal.textContent = String(totalCount);
  if (elDue) elDue.textContent = String(dueCount);
  if (elNew) elNew.textContent = String(newCount);

  const attempts = state.cycleAttempts || 0;
  const correctAttempts = state.cycleCorrectAttempts || 0;
  const accuracy = attempts > 0 ? Math.round((correctAttempts / attempts) * 100) : 0;

  const elCorrect = document.getElementById('stat-correct');
  const elAccuracy = document.getElementById('stat-accuracy');
  const elCycle = document.getElementById('stat-cycle');
  if (elCorrect) elCorrect.textContent = String(correctAttempts);
  if (elAccuracy) elAccuracy.textContent = `${accuracy}%`;
  if (elCycle) elCycle.textContent = `Цикл #${state.cycleNumber}`;
}
