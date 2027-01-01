const {
  collectIrregularContextTasks,
  groupNlContextForms,
  getNlContextSchedule,
  buildIrregularContextTasks,
  revealVerbPhrase,
  renderIrregularContextPrompt
} = (() => {
  function nlContextPersonGroup(pronoun, slot) {
    const p = String(pronoun || '').toLowerCase();
    if (p === 'ik' || p === 'u') return p;
    if (p === 'jij' || p === 'je') return 'jij';
    if (p === 'zij' || p === 'ze') {
      return normalizeNumberCategory(slot.split(':').pop()) === 'pluralis' ? 'wij' : 'hij';
    }
    if (p === 'hij' || p === 'het') return 'hij';
    if (['wij', 'we', 'jullie'].includes(p)) return 'wij';
    return '';
  }

  function selectNlContextPronoun(segments, hint, slot, requested) {
    const marker = linkedPronoun(segments) || segments.find(s => s.type === 'pronoun');
    if (marker) {
      const options = marker.options.map(p => p.trim());
      if (requested === 'all') return resolvePronounChoice(options, hint, slot).text;
      return options.find((p) => nlContextPersonGroup(p, slot) === requested) || null;
    }

    // Fixed subjects still constrain a shared slot (jij/u), even in inversion.
    const finiteVerb = segments.find(s => s.type === 'aux') || segments.find(s => s.type === 'verb');
    let subject = '';
    if (finiteVerb) {
      const index = segments.indexOf(finiteVerb);
      const before = segments.slice(0, index).map(s => s.value).join('');
      const after = segments.slice(index + 1).map(s => s.value).join('');
      const preceding = before.match(/\b(ik|jij|je|u|hij|zij|ze|het|wij|we|jullie)\s*$/i);
      const following = after.match(/^\s*(ik|jij|je|u|hij|zij|ze|het|wij|we|jullie)\b/i);
      const initial = before.match(/^\s*(ik|jij|je|u|hij|zij|ze|het|wij|we|jullie)\b/i);
      subject = (preceding || initial || following)?.[1] || '';
    }
    if (!subject) {
      const persons = hint.toLowerCase().split(':').pop().split(/[_/]/).map((p) => p.trim());
      const groups = new Set(persons.map((p) => nlContextPersonGroup(p, slot)));
      if (groups.size === 1 && !groups.has('')) subject = persons[0];
    }
    if (requested === 'all') return subject || hint;
    return nlContextPersonGroup(subject, slot) === requested ? subject : null;
  }

  function inspectVerbExample(verb, ex, index = 0, lang = state.lang) {
    const broken = isExampleBroken(ex);
    const rawText = String((ex && (ex.text || ex.nl)) || '').trim();
    const translation = String((ex && ex.ru) || '').trim();

    if (lang === 'nl') {
      const tense = String((ex && ex.tense) || '').trim();
      const slot = String((ex && (ex.slot || ex.person || ex.number)) || '').trim();
      const pronounHint = String((ex && (ex.pronoun || ex.subject || ex.slot || ex.person)) || '').trim();
      // For zij/ze in perfectum the dictionary often stores 'all'; the
      // finite auxiliary distinguishes plural 'zijn/hebben' from 'is/heeft'.
      const segments = NlMarkup.read(rawText);
      if (!segments) return null;
      // A display-only example is valid on the forms card, but has no gap
      // to answer in verb practice. Do not offer the whole sentence.
      if (!segments.some(s => s.type === 'verb' || s.type === 'aux')) return null;
      const pluralAux = segments.some(s => s.type === 'aux' && s.options.length === 1 && /^(zijn|hebben)$/i.test(s.value.trim()));
      const numberHint = pluralAux ? 'pl' : slot;
      const pronoun = selectNlContextPronoun(segments, pronounHint, numberHint, state.nlContextPerson);
      const easy = state.nlContextDifficulty === 'easy';
      if (pronoun === null || (easy && !segments.some(s => s.type === 'verb'))) return null;
      const person = nlContextPersonGroup(pronoun, numberHint);
      const inferredSlot = tense === 'ovt' ? (person === 'wij' ? 'pl' : 'sg') : person;
      const formKey = getVerbFormKeyFromTenseSlot(tense, slot && slot !== 'all' ? slot : inferredSlot, 'nl');

      const maskedInfo = buildMaskedPhraseAndAnswer(rawText, {
        segments, activeGroup: ex.activeGroup,
        maskMode: easy ? 'verb' : state.maskTargetMode,
        tense,
        pronoun,
        number: slot
      });

      return {
        broken: broken || !rawText,
        fragments: maskedInfo.fragments, group: maskedInfo.group,
        rawText,
        translation,
        tense,
        slot,
        pronoun,
        formKey,
        auxiliary: verb ? verb.auxiliary : null,
        maskedSentence: maskedInfo.maskedText,
        answer: maskedInfo.answerText,
        plainSentence: maskedInfo.plainText,
        targetType: maskedInfo.targetType
      };
    }

    const hasMarkup = /\[\[[^\]]+\]\]|\{\{[^}]+\}\}/.test(rawText);
    if (hasMarkup) {
      const tense = String((ex && ex.tense) || '').trim();
      const slot = String((ex && (ex.slot || ex.person || ex.number)) || '').trim();
      const pronounHint = String((ex && (ex.pronoun || ex.subject || ex.slot || ex.person)) || '').trim();
      const formKey = getVerbFormKeyFromTenseSlot(tense, slot, lang);
      const maskedInfo = buildMaskedPhraseAndAnswer(rawText, {
        lang,
        maskMode: state.maskTargetMode,
        tense,
        pronoun: pronounHint,
        number: slot
      });
      return {
        broken: broken || !rawText,
        rawText,
        translation,
        tense,
        slot,
        pronoun: pronounHint,
        formKey,
        auxiliary: null,
        maskedSentence: maskedInfo.maskedText,
        answer: maskedInfo.answerText,
        plainSentence: maskedInfo.plainText,
        targetType: maskedInfo.targetType
      };
    }

    const targetInfo = extractTargetFormFromExample(verb, ex, rawText);
    const answer = targetInfo && targetInfo.answer ? targetInfo.answer : '';
    const formKey = targetInfo && targetInfo.formKey ? targetInfo.formKey : '';
    return {
      broken: broken || !rawText,
      rawText,
      translation,
      tense: (ex && ex.tense) || (targetInfo && targetInfo.tense) || '',
      slot: (ex && ex.slot) || '',
      pronoun: '',
      formKey,
      auxiliary: null,
      maskedSentence: maskSentenceWithBlank(rawText, answer),
      answer,
      plainSentence: stripMarkup(rawText),
      targetType: 'verb'
    };
  }

  function collectIrregularContextTasks() {
    const verbs = getActiveIrregularVerbs();
    const tasks = [];

    verbs.forEach((verb) => {
      if (!verb || typeof verb !== 'object') return;
      const examples = Array.isArray(verb.examples) ? verb.examples : [];

      examples.forEach((ex, idx) => {
        const info = inspectVerbExample(verb, ex, idx, state.lang);
        if (!info) return;
        if (state.lang === 'nl' && state.nlTenseFilter !== 'all' && info.tense !== state.nlTenseFilter) {
          return;
        }
        if (info.broken || !info.rawText || !info.answer) return;

        tasks.push({
          id: state.lang === 'nl' ? `${verb.id}::${info.formKey}` : `${verb.id}::${info.formKey}::ex-${idx}`,
          verb,
          example: ex,
          exampleIndex: idx,
          formKey: info.formKey,
          rawText: info.rawText,
          sentence: info.plainSentence,
          maskedSentence: info.maskedSentence,
          translation: info.translation,
          tense: info.tense,
          slot: info.slot,
          pronoun: info.pronoun,
          auxiliary: info.auxiliary,
          answer: info.answer, fragments: info.fragments, group: info.group,
          targetType: info.targetType
        });
      });
    });

    return tasks;
  }

  // One recognition schedule per form, even when several sentences teach it.
  function groupNlContextForms(tasks) {
    const byForm = new Map();
    for (const task of tasks) {
      if (!byForm.has(task.id)) byForm.set(task.id, []);
      byForm.get(task.id).push(task);
    }
    return [...byForm.values()];
  }

  function getNlContextSchedule(c, now) {
    if (c.status === 'new' || !c.reps) return 'new';
    return (c.due || 0) <= now ? 'due' : 'future';
  }

  function buildIrregularContextTasks() {
    const now = Date.now();
    if (state.lang === 'nl') {
      const available = [];
      for (const examples of state.nlContextForms) {
        const task = examples[Math.floor(Math.random() * examples.length)];
        const c = getVerbFormFsrsContour(task.verb, task.formKey, 'recognition', 'nl', now);
        const future = getNlContextSchedule(c, now) === 'future';
        if (state.exam || future === state.practiceAhead) available.push({ ...task, due: c.due });
      }
      if (!state.practiceAhead) return shuffleArray(available);
      return available.sort((a, b) => a.due - b.due);
    }

    const tasks = collectIrregularContextTasks().map((task) => {
      const c = getVerbFormFsrsContour(task.verb, task.formKey, 'recognition', state.lang, now);
      return { ...task, due: c.due || 0, isPriority: c.status === 'new' || (c.due || 0) <= now };
    });
    const priorityTasks = shuffleArray(tasks.filter((t) => t.isPriority));
    const laterTasks = tasks.filter((t) => !t.isPriority).sort((a, b) => a.due - b.due);
    return priorityTasks.length > 0 ? [...priorityTasks, ...laterTasks] : laterTasks;
  }

  function extractTargetFormFromExample(verb, ex, sentence) {
    const f = verb.forms || {};
    const conj = verb.conjugation || {};
    const candidates = [];

    if (ex && ex.tense === 'perfectum') {
      if (conj.perfectum) {
        Object.values(conj.perfectum).forEach((phrase) => {
          const parts = String(phrase || '').trim().split(/\s+/);
          if (parts.length >= 2) candidates.push({ val: parts.slice(1).join(' '), formKey: 'v3' });
        });
      }
      if (f.participle) candidates.push({ val: f.participle, formKey: 'v3' });
    } else if (ex && ex.tense === 'imperfectum') {
      if (f.pastPl) candidates.push({ val: f.pastPl, formKey: 'v2' });
      if (f.pastSg) candidates.push({ val: f.pastSg, formKey: 'v2' });
    } else if (ex && ex.tense === 'presens') {
      if (f.presWij) candidates.push({ val: f.presWij, formKey: 'v1' });
      if (f.presJij) candidates.push({ val: f.presJij, formKey: 'v1' });
      if (f.presIk) candidates.push({ val: f.presIk, formKey: 'v1' });
    }

    [
      { val: f.participle, formKey: 'v3' },
      { val: f.pastPl, formKey: 'v2' },
      { val: f.pastSg, formKey: 'v2' },
      { val: f.presWij, formKey: 'v1' },
      { val: f.presZijPl, formKey: 'v1' },
      { val: f.presJij, formKey: 'v1' },
      { val: f.presU, formKey: 'v1' },
      { val: f.presIk, formKey: 'v1' },
      { val: f.v3, formKey: 'v3' },
      { val: f.v2, formKey: 'v2' },
      { val: f.v1, formKey: 'v1' }
    ].forEach((entry) => {
      if (entry.val) candidates.push({ val: String(entry.val).trim(), formKey: entry.formKey });
    });

    const plainSent = stripMarkup(sentence);
    // A substring (go in goes) is not a gap that maskSentenceWithBlank can replace.
    for (const cand of candidates) {
      if (!cand.val) continue;
      const escaped = escapeRegExp(cand.val).replace(/\s+/g, '\\s+');
      const re = new RegExp(`(^|[^\\p{L}])(${escaped})([^\\p{L}]|$)`, 'iu');
      const m = plainSent.match(re);
      if (m && m[2]) {
        return { answer: m[2], tense: (ex && ex.tense) || '', formKey: cand.formKey };
      }
    }

    return { answer: '', tense: (ex && ex.tense) || '', formKey: '' };
  }

  function maskSentenceWithBlank(sentence, answer) {
    const cleanSent = stripMarkup(sentence);
    if (!cleanSent || !answer) return cleanSent;
    const escaped = escapeRegExp(answer).replace(/\s+/g, '\\s+');
    const re = new RegExp(`(^|[^\\p{L}])(${escaped})([^\\p{L}]|$)`, 'iu');
    if (re.test(cleanSent)) {
      return cleanSent.replace(re, '$1______$3');
    }
    return `${cleanSent} (______)`;
  }

  function getEasyNlDistractorForm(verb, task) {
    const f = verb.forms || {};
    const conj = verb.conjugation || {};
    const present = conj.presens || conj.ott || {};
    switch (task.formKey) {
      case 'ott:ik':
        return f.presIk || present.ik;
      case 'ott:jij_u':
        if (normalizeAnswer(task.pronoun) === 'u') return f.presU || present.u || f.presJij;
        // With inversion, jij/je takes the stem: "jij komt", but "kom jij?".
        if (/_{2,}\s+(jij|je)\b/i.test(task.maskedSentence)) return f.presIk || present.ik;
        return f.presJij || present.jij;
      case 'ott:hij_zij_het':
        return f.presHij || f.presHijZijHet || present.hij_zij_het;
      case 'ott:wij_jullie_zij':
        return f.presWij || f.presZijPl || present.wij_jullie_zij || NlMarkup.clean(verb.lemma);
      case 'ovt:sg':
        if (normalizeAnswer(task.pronoun) === 'u' && conj.imperfectum?.u) return conj.imperfectum.u;
        return f.pastSg || conj.imperfectum?.ik;
      case 'ovt:pl':
        return f.pastPl || conj.imperfectum?.wij_jullie_zij;
      case 'perfectum:perfectum':
        return f.participle || conj.perfectum?.ik?.match(/^(?:heb|ben)\s+(.+)$/i)?.[1];
      default:
        return '';
    }
  }

  // Keep a choice possible even with just one usable verb in the dictionary.
  const NL_EASY_FALLBACK_VERBS = [
    { lemma: 'werken', auxiliary: ['hebben'], forms: { presIk: 'werk', presJij: 'werkt', presU: 'werkt', presHij: 'werkt', pastSg: 'werkte', pastPl: 'werkten', participle: 'gewerkt' } },
    { lemma: 'spelen', auxiliary: ['hebben'], forms: { presIk: 'speel', presJij: 'speelt', presU: 'speelt', presHij: 'speelt', pastSg: 'speelde', pastPl: 'speelden', participle: 'gespeeld' } },
    { lemma: 'vertrekken', auxiliary: ['zijn'], forms: { participle: 'vertrokken' } },
    { lemma: 'verdwijnen', auxiliary: ['zijn'], forms: { participle: 'verdwenen' } }
  ];

  function buildEasyNlContextOptions(task) {
    const correct = String(task.answer).trim();
    const options = [correct];
    const seenAnswers = new Set([normalizeAnswer(correct)]);
    const seenLemmas = new Set([normalizeAnswer(NlMarkup.clean(task.verb.lemma || task.verb.forms?.v1))]);
    let requiredAux = '';
    if (task.formKey === 'perfectum:perfectum') {
      const aux = resolvePhrase(task.rawText, task).find(segment => segment.type === 'aux');
      if (aux) {
        const finite = aux.text.toLowerCase();
        if (['ben', 'bent', 'is', 'zijn'].includes(finite)) requiredAux = 'zijn';
        if (['heb', 'hebt', 'heeft', 'hebben'].includes(finite)) requiredAux = 'hebben';
      }
    }

    function addDistractor(verb) {
      if (requiredAux && verb.auxiliary && !formatAuxiliaryLabel(verb.auxiliary).includes(requiredAux)) return;
      const lemma = normalizeAnswer(NlMarkup.clean(verb.lemma || verb.forms?.v1));
      if (!lemma || seenLemmas.has(lemma)) return;
      const answer = getEasyNlDistractorForm(verb, task);
      const key = normalizeAnswer(answer);
      if (!key || seenAnswers.has(key)) return;
      seenLemmas.add(lemma);
      seenAnswers.add(key);
      options.push(answer.trim());
    }

    for (const verb of shuffleArray(getActiveIrregularVerbs())) {
      if (verb !== task.verb) addDistractor(verb);
      if (options.length === 4) break;
    }
    if (options.length === 1) {
      for (const verb of NL_EASY_FALLBACK_VERBS) {
        addDistractor(verb);
        if (options.length > 1) break;
      }
    }
    return shuffleArray(options);
  }

  function buildIrregularContextOptions(task) {
    if (state.lang === 'nl' && state.nlContextDifficulty === 'easy') {
      return buildEasyNlContextOptions(task);
    }
    const correct = String(task.answer || '').trim();
    const verb = task.verb;
    const allVerbs = getActiveIrregularVerbs();
    const pool = [];

    if (task.targetType === 'aux') {
      ['heeft', 'heb', 'hebt', 'is', 'ben', 'bent', 'zijn', 'hebben'].forEach((auxOpt) => pool.push(auxOpt));
    }

    if (state.lang === 'nl' && Array.isArray(verb.distractors) && verb.distractors.length > 0) {
      shuffleArray(verb.distractors).forEach((d) => {
        if (d && String(d).trim()) pool.push(String(d).trim());
      });
    }

    const ownForms = Object.values(verb.forms || {});
    ownForms.forEach((val) => {
      if (val && String(val).trim()) pool.push(String(val).trim());
    });

    allVerbs.forEach((other) => {
      if (other.id === verb.id) return;
      Object.values(other.forms || {}).forEach((val) => {
        if (val && String(val).trim()) pool.push(String(val).trim());
      });
    });

    const uniqueDistractors = [];
    const seen = new Set([correct.toLowerCase()]);
    for (const item of pool) {
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        uniqueDistractors.push(item);
      }
      if (uniqueDistractors.length === 3) break;
    }

    return shuffleArray([correct, ...uniqueDistractors]);
  }

  function revealVerbPhrase(task, chosenOption = '', isCorrect = false) {
    document.querySelectorAll('#choices-container input').forEach(input => input.disabled = true);
    const highlightedPhrase = renderVerbPhraseHtml(task);
    const answer = state.lang === 'nl' ? NlMarkup.verbFormatter(task.verb.lemma)(task.answer) : escapeHtml(task.answer);
    document.getElementById('prompt-main').innerHTML = highlightedPhrase;
    const detailEl = document.getElementById('prompt-feedback-detail');
    if (!detailEl) return;

    detailEl.innerHTML = `
      <div class="flex flex-wrap items-center gap-2 mb-1">
        <span>Эталон: <span class="verb-action target-highlight">${answer}</span></span>
        ${!isCorrect && chosenOption ? `<span style="color: var(--err-text);">Ваш ответ: <strong>${escapeHtml(chosenOption)}</strong></span>` : ''}
      </div>
      <div class="leading-relaxed">${highlightedPhrase}</div>
      ${state.lang === 'nl' ? '' : `<div class="text-xs mt-1" style="color: var(--text-muted);">Полная фраза: ${escapeHtml(task.sentence)}</div>`}
    `;
    detailEl.classList.remove('hidden');
  }

  async function handleIrregularContextAnswer(chosenOption, buttonEl) {
    if (state.answered || !state.currentTask) return;


    const task = state.currentTask;
    const isCorrect = Array.isArray(chosenOption) ? checkFragments(chosenOption, task.fragments)
      : normalizeAnswer(chosenOption) === normalizeAnswer(task.answer);
    if (Array.isArray(chosenOption)) chosenOption = chosenOption.join(' … ');
    state.lastAnswerCorrect = isCorrect;

    const verbs = getActiveIrregularVerbs();
    const targetVerb = task.verb;
    const allTaskIds = (state.queue && state.queue.length > 0 ? state.queue : [task]).map((t) => t.id);
    const formKey = task.formKey || getVerbFormKeyFromTenseSlot(task.tense, task.slot, state.lang);

    if(!await gradeSingle(targetVerb,isCorrect,formKey))return;
    state.answered=true;
    document.getElementById('context-type')?.remove();

    document.querySelectorAll('#choices-container button').forEach((btn) => {
      btn.disabled = true;
      const val = btn.getAttribute('data-option') || '';
      if (normalizeAnswer(val) === normalizeAnswer(task.answer)) {
        btn.classList.add('is-correct');
      } else if (btn === buttonEl && !isCorrect) {
        btn.classList.add('is-wrong');
      }
    });

    revealVerbPhrase(task, chosenOption, isCorrect);

    const statusEl = document.getElementById('status-banner');
    if (isCorrect) {
      if (statusEl) {
        statusEl.textContent = 'Верно!';
        statusEl.style.color = 'var(--ok-text)';
      }
      renderStats();
      scheduleAdvanceAfterSpeech(task.rawText || task.sentence, state.lang, {
        pronoun: task.pronoun || '',
        number: task.slot || ''
      });
    } else {
      if (statusEl) {
        statusEl.textContent = `Неверно. Правильная форма: ${task.answer}`;
        statusEl.style.color = 'var(--err-text)';
      }
      if (state.autoplay && (task.rawText || task.sentence)) {
        speakText(task.rawText || task.sentence, state.lang, null, {
          pronoun: task.pronoun || '',
          number: task.slot || ''
        });
      }
      renderStats();
    }
  }

  function renderIrregularContextPrompt({ badgesWrap, metaEl, mainEl, subEl, scheduler, now, choicesEl }) {
    const task = state.currentTask;
    const formKey = task.formKey || getVerbFormKeyFromTenseSlot(task.tense, task.slot, state.lang);
    if (badgesWrap) {
      renderCardGrammarBadges(task.verb, { tense: task.tense, slot: task.slot });
    }
    if (metaEl) {
      metaEl.textContent = state.lang === 'nl'
        ? ''
        : formatActiveVerbFormContourHeader(task.verb, formKey, 'recognition', scheduler, now, state.lang);
    }
    if (mainEl) mainEl.innerHTML = renderVerbPhraseHtml(task, !state.answered);
    if (subEl) {
      if (state.lang === 'nl') {
        const mappedTense = task.tense ? mapNlTenseDisplay(task.tense) : '';
        const timeSpan = mappedTense
          ? `<span class="text-xs whitespace-nowrap" style="color: var(--text-muted);">Время: ${escapeHtml(mappedTense)}</span>`
          : '';
        subEl.innerHTML = `
          <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span>${escapeHtml(task.translation)}</span>
            ${timeSpan}
          </div>
        `;
      } else {
        const tensePart = task.tense ? `Время: ${task.tense} · цель: ${task.targetType || 'verb'} ` : '';
        subEl.innerHTML = `
          <div>${escapeHtml(task.translation)}</div>
          <div class="text-xs mt-1" style="color: var(--text-muted);">${escapeHtml(tensePart)}глагол: ${escapeHtml(plainTerm(task.verb.lemma))}</div>
        `;
      }
    }

    if (choicesEl) {
      choicesEl.classList.remove('hidden');
      const options = task.fragments?.length > 1
        ? shuffleArray([task.answer, ...new Set(collectIrregularContextTasks()
          .filter(t => t.formKey === task.formKey && t.verb !== task.verb && t.fragments?.length === task.fragments.length &&
            normalizeAnswer(t.answer) !== normalizeAnswer(task.answer))
          .map(t => t.answer).slice(0,3))])
        : buildIrregularContextOptions(task);
      options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-option', opt);
        btn.className = 'option-card rounded-2xl p-3.5 text-left text-sm font-semibold cursor-pointer';
        btn.textContent = opt;
        btn.addEventListener('click', () => handleIrregularContextAnswer(opt, btn));
        choicesEl.appendChild(btn);
      });
      offerFragmentInput(choicesEl, task.fragments, handleIrregularContextAnswer);
    }
  }

  return {
    collectIrregularContextTasks,
    groupNlContextForms,
    getNlContextSchedule,
    buildIrregularContextTasks,
    revealVerbPhrase,
    renderIrregularContextPrompt
  };
})();
