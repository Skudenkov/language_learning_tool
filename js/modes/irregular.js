function buildIrregularVerbQueue(track) {
  const now = Date.now();
  const verbs = getActiveIrregularVerbs().filter(v => state.lang !== 'nl' || plainTerm(v.lemma || v.forms?.v1));

  const dueOrLearning = verbs
    .filter((v) => {
      const agg = getVerbAggregateDue(v, track, state.lang, now);
      return !agg.hasNew && agg.earliestDue <= now;
    })
    .sort((a, b) => getVerbAggregateDue(a, track, state.lang, now).earliestDue - getVerbAggregateDue(b, track, state.lang, now).earliestDue);

  const newVerbs = shuffleArray(
    verbs.filter((v) => getVerbAggregateDue(v, track, state.lang, now).hasNew)
  );
  const futureVerbs = verbs
    .filter((v) => {
      const agg = getVerbAggregateDue(v, track, state.lang, now);
      return !agg.hasNew && agg.earliestDue > now;
    })
    .sort((a, b) => getVerbAggregateDue(a, track, state.lang, now).earliestDue - getVerbAggregateDue(b, track, state.lang, now).earliestDue);

  const ordered = [...dueOrLearning, ...newVerbs];
  return ordered.length > 0 ? ordered : futureVerbs;
}

function formatAuxiliaryLabel(aux) {
  if (Array.isArray(aux)) return aux.join(' / ');
  if (typeof aux === 'string' && aux.trim()) return aux.trim();
  return '—';
}

function buildIrregularFormsTask(verb) {
  const f = verb.forms || {};

  if (state.lang === 'nl') {
    const groups = ['jij', 'u', 'wij', 'zij_pl'];
    const chosenGroup =
      state.nlPronounFilter && state.nlPronounFilter !== 'all'
        ? state.nlPronounFilter
        : groups[Math.floor(Math.random() * groups.length)];

    const pronounLabelMap = {
      jij: 'jij / je',
      u: 'u',
      wij: 'wij / we',
      zij_pl: 'zij / ze'
    };

    const presByGroup = {
      jij: f.presJij,
      u: f.presU,
      wij: f.presWij,
      zij_pl: f.presZijPl
    };

    const ottFormKeyByGroup = {
      jij: 'ott:jij_u',
      u: 'ott:jij_u',
      wij: 'ott:wij_jullie_zij',
      zij_pl: 'ott:wij_jullie_zij'
    };

    const auxList = Array.isArray(verb.auxiliary)
      ? verb.auxiliary.filter(Boolean)
      : (typeof verb.auxiliary === 'string' && verb.auxiliary ? [verb.auxiliary] : []);
    const auxLabel = auxList.join(' / ');
    const participle = f.participle;

    return {
      kind: 'irregular',
      lang: 'nl',
      verb,
      pronounGroup: chosenGroup,
      pronounLabel: pronounLabelMap[chosenGroup] || 'jij / je',
      fields: [
        {
          key: 'ott',
          formKeys: [ottFormKeyByGroup[chosenGroup] || 'ott:jij_u'],
          label: 'Het present',
          placeholder: 'Het present',
          expected: presByGroup[chosenGroup]
        },
        {
          key: 'ovt',
          formKeys: ['ovt:sg', 'ovt:pl'],
          label: 'Het imperfectum',
          placeholder: 'Het imperfectum',
          expected: [f.pastSg, f.pastPl].filter(Boolean)
        },
        {
          key: 'participle',
          formKeys: ['perfectum:perfectum'],
          label: 'Perfectum',
          placeholder: 'Perfectum',
          expected: participle,
          acceptedPrefixes: auxList
        }
      ].filter(field => field.key !== 'participle' || verb.hasPerfectum !== false),
      speechText: `${verb.lemma || f.v1 || ''}. ${presByGroup[chosenGroup] || ''}. ${f.pastSg || ''}. ${auxList[0] || ''} ${participle || ''}`
    };
  }

  if (state.lang === 'fr') {
    return {
      kind: 'irregular',
      lang: 'fr',
      verb,
      fields: [
        { key: 'v1', formKeys: ['v1'], label: 'Infinitif', placeholder: 'Infinitif', expected: f.v1 || '' },
        { key: 'v2', formKeys: ['v2'], label: 'Imparfait', placeholder: 'Imparfait (je)', expected: f.v2 || '' },
        { key: 'v3', formKeys: ['v3'], label: 'Participe passé', placeholder: 'Participe passé', expected: f.v3 || '' }
      ],
      speechText: `${f.v1 || ''}, ${f.v2 || ''}, ${f.v3 || ''}`
    };
  }

  return {
    kind: 'irregular',
    lang: 'en',
    verb,
    fields: [
      { key: 'v1', formKeys: ['v1'], label: 'V1 (Infinitive)', placeholder: 'V1', expected: f.v1 || '' },
      { key: 'v2', formKeys: ['v2'], label: 'V2 (Past Simple)', placeholder: 'V2', expected: f.v2 || '' },
      { key: 'v3', formKeys: ['v3'], label: 'V3 (Participle)', placeholder: 'V3', expected: f.v3 || '' }
    ],
    speechText: `${f.v1 || ''}, ${f.v2 || ''}, ${f.v3 || ''}`
  };
}

function handleIrregularCheck(forceWrong = false) {
  if (state.answered || !state.currentTask || !state.currentItem) return;
  const task = state.currentTask;
  const verbs = getActiveIrregularVerbs();
  const targetVerb = verbs.find((v) => v.id === task.verb.id) || task.verb;
  const allVerbIds = verbs.map((v) => v.id);
  let allOk = !forceWrong;

  task.fields.forEach((field) => {
    const inp = document.getElementById(`irr-input-${field.key}`);
    const val = normalizeAnswer(inp ? inp.value : '');
    let fieldOk = false;

    if (!forceWrong) {
      if (field.key === 'ovt' && Array.isArray(field.expected)) {
        const validForms = field.expected.map((x) => normalizeAnswer(x)).filter(Boolean);
        fieldOk = Boolean(val) && validForms.includes(val);
      } else if (field.key === 'participle' && state.lang === 'nl') {
        const normVal = val.replace(/^(hebben|zijn|heb|hebt|heeft|ben|bent|is)\s+/i, '').trim();
        const expPart = normalizeAnswer(field.expected);
        fieldOk = Boolean(val) && (val === expPart || normVal === expPart);
      } else {
        fieldOk = Boolean(val) && val === normalizeAnswer(field.expected);
      }
    }

    if (inp) {
      inp.disabled = true;
      inp.style.borderColor = fieldOk ? 'var(--ok-border)' : 'var(--err-border)';
    }
    if (!fieldOk) allOk = false;

    const fKeys = Array.isArray(field.formKeys) ? field.formKeys : [];
    if (field.key === 'ovt' && state.lang === 'nl' && Array.isArray(field.expected)) {
      const sgNorm = normalizeAnswer(targetVerb.forms?.pastSg || '');
      const plNorm = normalizeAnswer(targetVerb.forms?.pastPl || '');
      if (fieldOk && val === plNorm && val !== sgNorm) {
        applyFsrsReviewToVerbForm(targetVerb, 'ovt:pl', true, 'spelling', null, null, state.lang, false);
      } else if (fieldOk && val === sgNorm && val !== plNorm) {
        applyFsrsReviewToVerbForm(targetVerb, 'ovt:sg', true, 'spelling', null, null, state.lang, false);
      } else {
        fKeys.forEach((fk) => {
          applyFsrsReviewToVerbForm(targetVerb, fk, fieldOk, 'spelling', null, null, state.lang, false);
        });
      }
    } else {
      fKeys.forEach((fk) => {
        applyFsrsReviewToVerbForm(targetVerb, fk, fieldOk, 'spelling', null, null, state.lang, false);
      });
    }
  });

  recordCycleAttempt(targetVerb.id, allVerbIds, allOk);

  state.answered = true;
  state.lastAnswerCorrect = allOk;
  syncFsrsMetricsToBackend([{ lang: state.lang, kind: 'verb', item: targetVerb }]);

  const detailEl = document.getElementById('prompt-feedback-detail');
  if (detailEl) {
    const f = task.verb.forms || {};
    if (state.lang === 'nl') {
      const aux = formatAuxiliaryLabel(task.verb.auxiliary);
      const form = NlMarkup.verbFormatter(task.verb.lemma);
      const target = value => `<span class="verb-action target-highlight">${form(value || '')}</span>`;
      const perfectum = task.verb.hasPerfectum === false
        ? 'Нет формы Perfectum'
        : `Perfectum: <span class="verb-action aux-highlight">${form(aux)}</span> ${target(f.participle)}`;
      detailEl.innerHTML = `
        <div><strong>${form(plainTerm(task.verb.lemma))}</strong> — ${escapeHtml(task.verb.ru)} ${task.verb.hasPerfectum === false ? '' : `<span class="meta-badge meta-badge-aux">aux: ${escapeHtml(aux)}</span>`}</div>
        <div class="mt-1">
          <div>Het present: ${target(task.fields[0]?.expected)}</div>
          <div>Het imperfectum (singilar): ${target(f.pastSg)}</div>
          <div>Het imperfectum: ${target(f.pastPl)}</div>
          <div>${perfectum}</div>
        </div>
      `;
    } else {
      detailEl.innerHTML = `
        <div><strong>${escapeHtml(plainTerm(task.verb.lemma))}</strong> — ${escapeHtml(task.verb.ru)}</div>
        <div class="mt-1">Формы: <strong>${escapeHtml(f.v1 || '')}</strong> · <strong>${escapeHtml(f.v2 || '')}</strong> · <strong>${escapeHtml(f.v3 || '')}</strong></div>
      `;
    }
    detailEl.classList.remove('hidden');
  }

  const statusEl = document.getElementById('status-banner');
  if (allOk) {
    if (statusEl) {
      statusEl.textContent = 'Все формы верны!';
      statusEl.style.color = 'var(--ok-text)';
    }
    renderStats();
    scheduleAdvanceAfterSpeech(task.speechText || task.verb.lemma, state.lang);
  } else {
    if (statusEl) {
      statusEl.textContent = 'Есть ошибки в формах.';
      statusEl.style.color = 'var(--err-text)';
    }
    if (state.autoplay && task.speechText) {
      speakText(task.speechText, state.lang);
    }
    renderStats();
  }
}

function renderIrregularPrompt({ badgesWrap, metaEl, mainEl, subEl, scheduler, now, irrWrap }) {
  const task = state.currentTask;
  const verb = task.verb;
  if (badgesWrap) {
    badgesWrap.innerHTML = `
      <span id="prompt-badge" class="text-xs font-semibold px-2.5 py-1 rounded-full"
            style="background-color: var(--accent-soft); color: var(--accent);">
        Неправильные глаголы
      </span>
    `;
    if (state.lang === 'nl') {
      renderCardGrammarBadges(verb, { slot: task.pronounGroup });
    }
  }
  if (metaEl) {
    const primaryFormKey = task.fields[0]?.formKeys?.[0] || (state.lang === 'nl' ? 'ott:jij_u' : 'v1');
    const contourStr = formatActiveVerbFormContourHeader(verb, primaryFormKey, 'spelling', scheduler, now, state.lang);
    const extra = state.lang === 'nl' ? ` · ${task.pronounLabel}` : '';
    metaEl.textContent = `${contourStr}${extra}`;
  }
  if (mainEl) {
    if (state.lang === 'nl') {
      const lemma = NlMarkup.read(verb.lemma || verb.forms?.v1);
      mainEl.innerHTML = NlMarkup.html(NlMarkup.displayParts(NlMarkup.parts(lemma || []))) + ' — ' + escapeHtml(verb.ru);
    } else mainEl.textContent = verb.lemma + ' — ' + verb.ru;
  }
  if (subEl) {
    subEl.textContent = 'Введите нужные формы глагола';
    for (const ex of Array.isArray(verb.examples) ? verb.examples : []) {
      if (!ex || isExampleBroken(ex)) continue;
      const source = ex.text || ex.nl || '';
      if (state.lang !== 'nl') {
        if (source) subEl.textContent = 'Пример: ' + stripMarkup(source);
        break;
      }
      const segments = NlMarkup.read(source);
      if (!segments?.length) continue;
      const index = variantIndex(segments, { pronoun: task.pronounGroup, number: ex.slot || ex.person });
      const parts = NlMarkup.displayParts(NlMarkup.parts(segments, index), { lemma: NlMarkup.clean(verb.lemma) });
      subEl.innerHTML = 'Пример: ' + NlMarkup.html(parts);
      break;
    }
  }

  if (irrWrap) {
    irrWrap.classList.remove('hidden');
    irrWrap.classList.add('flex');
  }
  const grid = document.getElementById('irregular-inputs-grid');
  if (grid) {
    grid.innerHTML = '';
    task.fields.forEach((field) => {
      const box = document.createElement('div');
      box.className = 'flex flex-col gap-1';
      const lbl = document.createElement('label');
      lbl.htmlFor = `irr-input-${field.key}`;
      lbl.className = 'text-xs font-medium flex items-center justify-between gap-1';
      lbl.style.color = 'var(--text-muted)';

      const fKey = Array.isArray(field.formKeys) && field.formKeys[0] ? field.formKeys[0] : 'v1';
      const fContour = getVerbFormFsrsContour(verb, fKey, 'spelling', state.lang, now);
      const fRatingStr = fContour.reps > 0 ? `S:${(fContour.stability || 0).toFixed(1)} D:${(fContour.difficulty || 5).toFixed(1)}` : 'нов.';
      lbl.innerHTML = `<span>${escapeHtml(field.label)}</span><span class="text-[10px]">${escapeHtml(fRatingStr)}</span>`;

      const inp = document.createElement('input');
      inp.id = `irr-input-${field.key}`;
      inp.type = 'text';
      inp.autocomplete = 'off';
      inp.autocapitalize = 'off';
      inp.spellcheck = false;
      inp.placeholder = field.placeholder;
      inp.className = 'rounded-2xl px-3.5 py-2.5 text-sm outline-none';
      inp.style.backgroundColor = 'var(--bg-soft)';
      inp.style.color = 'var(--text-main)';
      inp.style.border = '1.5px solid var(--border-subtle)';
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleIrregularCheck();
        }
      });

      box.appendChild(lbl);
      box.appendChild(inp);
      grid.appendChild(box);
    });
  }

  const btnHint = document.getElementById('btn-toggle-en-hint');
  const hintBox = document.getElementById('en-forms-hint-box');
  if (btnHint) {
    const showEnHint = state.lang === 'en';
    btnHint.classList.toggle('hidden', !showEnHint);
    btnHint.textContent = state.enHintVisible ? 'Скрыть подсказку' : '💡 Показать подсказку (3 формы)';
  }
  if (hintBox) {
    if (state.lang === 'en' && state.enHintVisible) {
      const f = verb.forms || {};
      hintBox.classList.remove('hidden');
      hintBox.innerHTML = `
        <div>V1: <strong>${escapeHtml(f.v1 || '')}</strong> · V2: <strong>${escapeHtml(f.v2 || '')}</strong> · V3: <strong>${escapeHtml(f.v3 || '')}</strong></div>
        <button type="button" id="btn-speak-3-forms" class="chip-btn rounded-xl px-3 py-1.5 text-xs font-semibold self-start cursor-pointer">
          🔊 Озвучить 3 формы
        </button>
      `;
      const speak3Btn = document.getElementById('btn-speak-3-forms');
      if (speak3Btn) {
        speak3Btn.addEventListener('click', () => {
          speakText(`${f.v1 || ''}, ${f.v2 || ''}, ${f.v3 || ''}`, 'en');
        });
      }
    } else {
      hintBox.classList.add('hidden');
      hintBox.innerHTML = '';
    }
  }
}
