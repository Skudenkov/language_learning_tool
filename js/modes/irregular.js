const nlFormPronouns = {
  ik: 'ik',
  jij: 'jij / je / u',
  hij: 'hij / zij / het',
  wij: 'wij / jullie / zij'
};

function nlPresentForms(f) {
  return {
    ik: f.presIk,
    jij: f.presJij || f.presU,
    hij: f.presHij || f.presHijZijHet || f.presZij,
    wij: f.presWij || f.presJullie || f.presZijPl
  };
}

function nlPerfectumForms(verb, person) {
  const prefixes = {
    hebben: { ik: 'heb', jij: 'hebt', u: 'heeft', hij: 'heeft', wij: 'hebben' },
    zijn: { ik: 'ben', jij: 'bent', u: 'bent', hij: 'is', wij: 'zijn' }
  };
  // Some dictionaries store the complete form (e.g. "heeft gezegd").
  const raw = String(verb.forms?.participle || '').trim();
  const match = raw.match(/^(hebben|heb|hebt|heeft|zijn|ben|bent|is)\s+(.+)$/i);
  const participle = match ? match[2] : raw;
  const aux = [verb.auxiliary].flat().filter(Boolean);
  if (!aux.length && match) aux.push(/^h/i.test(match[1]) ? 'hebben' : 'zijn');
  const answers = [];
  for (const key of aux) {
    const prefix = prefixes[key]?.[person];
    if (!prefix || !participle) continue;
    answers.push(prefix + ' ' + participle);
    if (person === 'u') answers.push((key === 'zijn' ? 'is' : 'hebt') + ' ' + participle);
  }
  return { expected: answers[0] || participle, answers, participle };
}

function buildIrregularVerbQueue(track) {
  const now = Date.now();
  const verbs = getActiveIrregularVerbs().filter(v => {
    if (state.lang !== 'nl') return true;
    if (!plainTerm(v.lemma || v.forms?.v1)) return false;
    if (track !== 'spelling' || !Object.hasOwn(nlFormPronouns, state.nlPronounFilter)) return true;
    return Boolean(nlPresentForms(v.forms || {})[state.nlPronounFilter]);
  });

  if(state.exam)return shuffleArray(verbs);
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
    const presByGroup = nlPresentForms(f);
    const groups = Object.keys(presByGroup).filter(key => presByGroup[key]);
    const chosenGroup = groups.includes(state.nlPronounFilter)
      ? state.nlPronounFilter
      : groups[Math.floor(Math.random() * groups.length)] || 'jij';

    const useU = chosenGroup === 'jij' && f.presU && (!f.presJij || Math.random() < 0.5);
    const person = useU ? 'u' : chosenGroup;
    const subject = person[0].toUpperCase() + person.slice(1);
    const present = useU ? f.presU : presByGroup[chosenGroup];
    const past = chosenGroup === 'wij' ? f.pastPl : f.pastSg;
    const fields = [
      {
        key: 'ott',
        formKeys: [getVerbFormKeyFromTenseSlot('ott', chosenGroup, 'nl')],
        label: 'Het present',
        placeholder: 'Het present',
        expected: present
      },
      {
        key: 'participle',
        formKeys: ['perfectum:perfectum'],
        label: 'Het perfectum',
        placeholder: 'Het perfectum',
        ...nlPerfectumForms(verb, person)
      },
      {
        key: 'ovt',
        formKeys: [getVerbFormKeyFromTenseSlot('ovt', chosenGroup, 'nl')],
        label: 'Het imperfectum',
        placeholder: 'Het imperfectum',
        expected: past
      }
    ].filter(field => field.key !== 'participle' || verb.hasPerfectum !== false);

    return {
      kind: 'irregular',
      lang: 'nl',
      verb,
      pronounGroup: person,
      pronounLabel: useU ? 'u' : chosenGroup === 'jij' ? 'jij / je' : nlFormPronouns[chosenGroup],
      fields,
      speechText: fields
        .filter(field => field.expected)
        .map(field => `${subject} ${field.expected}`)
        .join('. ') || verb.lemma || f.v1 || ''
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

function updateIrregularActions() {
  const nlForms = state.mode === 'irregular' && state.lang === 'nl';
  const actions = document.getElementById('irregular-actions');
  const check = document.getElementById('btn-check-irregular');
  const next = document.getElementById('btn-next');
  if (nlForms) next.before(check);
  else if (!actions.contains(check)) actions.appendChild(check);
  actions.classList.toggle('hidden', nlForms);
  check.hidden = nlForms && state.answered;
  next.hidden = nlForms && (!state.answered || state.lastAnswerCorrect);
}

function showIrregularResult(input, field, correct) {
  input.disabled = true;
  const reveal = state.currentTask.revealed;
  if (!reveal) input.style.borderColor = correct ? 'var(--ok-border)' : 'var(--err-border)';
  if (state.lang !== 'nl') return;

  const result = document.getElementById(input.getAttribute('aria-describedby'));
  result.classList.toggle('is-correct', correct);
  const form = NlMarkup.verbFormatter(state.currentTask.verb.lemma);
  result.innerHTML = `<strong class="block text-base">${form(field.solution || field.expected || '—')}</strong>`;
  if (reveal) return;

  input.setAttribute('aria-invalid', String(!correct));
  const status = document.createElement('small');
  status.style.display = 'block';
  status.style.color = correct ? 'var(--ok-text)' : 'var(--err-text)';
  status.textContent = correct ? '✓ Верно' : '✗ Неверно';
  result.appendChild(status);
}

async function handleIrregularCheck(forceWrong = false) {
  if (state.saving || state.answered || !state.currentTask || !state.currentItem) return;
  const task = state.currentTask;
  const verbs = getActiveIrregularVerbs();
  const targetVerb = task.verb;
  const allVerbIds = verbs.map((v) => v.id);
  task.revealed = task.lang === 'nl' && forceWrong;
  let allOk = !forceWrong;

  const effects = {}, results = [];
  task.fields.forEach((field) => {
    const inp = document.getElementById(`irr-input-${field.key}`);
    const val = normalizeAnswer(inp ? inp.value : '');
    const match = field.answers?.find(answer => normalizeAnswer(answer) === val);
    const fieldOk = !forceWrong && Boolean(val) && Boolean(match || val === normalizeAnswer(field.participle || field.expected));

    if (inp) {
      if (task.lang === 'nl') {
        field.answer = inp.value;
        field.solution = fieldOk && match ? match : field.expected;
        field.correct = fieldOk;
      }
      results.push([inp,field,fieldOk]);
    }
    if (!fieldOk) allOk = false;

    if(!field.expected)return;
    field.formKeys.forEach((fk) => {
      const key=targetVerb.targets[fk].spelling;
      const rating=computeRatingFromElapsed(fieldOk,Date.now()-state.promptShownAt,true);
      if(!effects[key] || rating<effects[key].rating)effects[key]={rating,correct:fieldOk};
    });
  });

  if(!Object.keys(effects).length || !await commitAnswer(targetVerb,effects))return;
  for(const args of results)showIrregularResult(...args);
  for(const verb of new Set([targetVerb,...verbs]))for(const [fk,pair] of Object.entries(verb.targets))
    if(effects[pair.spelling])verb.fsrs.forms[fk].spelling=Account.repo.queue.local[state.lang][pair.spelling];
  recordCycleAttempt(targetVerb.id, allVerbIds, allOk);

  state.answered = true;
  state.lastAnswerCorrect = allOk;


  updateIrregularActions();
  const detailEl = document.getElementById('prompt-feedback-detail');
  if (detailEl && (task.lang !== 'nl' || task.verb.hasPerfectum === false)) {
    if (task.lang === 'nl') {
      detailEl.textContent = 'Нет формы Perfectum';
    } else {
      const f = task.verb.forms || {};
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
      statusEl.textContent = task.revealed ? '' : 'Есть ошибки в формах.';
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
      renderCardGrammarBadges(verb);
    }
  }
  if (metaEl) {
    const primaryFormKey = task.fields[0]?.formKeys?.[0] || (state.lang === 'nl' ? 'ott:jij_u' : 'v1');
    const contourStr = formatActiveVerbFormContourHeader(verb, primaryFormKey, 'spelling', scheduler, now, state.lang);
    metaEl.textContent = contourStr;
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
      const label = task.lang === 'nl' ? `${task.pronounLabel} · ${field.label}` : field.label;
      lbl.innerHTML = `<span>${escapeHtml(label)}</span><span class="text-[10px]">${escapeHtml(fRatingStr)}</span>`;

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
      if (task.lang === 'nl') {
        const result = document.createElement('div');
        result.id = `irr-result-${field.key}`;
        result.className = 'text-sm font-medium break-words empty:hidden';
        result.setAttribute('role', 'status');
        inp.setAttribute('aria-describedby', result.id);
        box.appendChild(result);
      }
      grid.appendChild(box);
      if (task.lang === 'nl' && state.answered) {
        inp.value = field.answer;
        showIrregularResult(inp, field, field.correct);
      }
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
