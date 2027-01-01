const {
  normalizeNumberCategory,
  resolvePronounChoice,
  getVerbFormSpecs,
  getVerbFormKeyFromTenseSlot,
  getVerbFormLabel,
  linkedPronoun,
  variantIndex,
  resolvePhrase,
  stripMarkup,
  buildMaskedPhraseAndAnswer,
  renderVerbPhraseHtml
} = (() => {
  const SINGULARIS_PRONOUNS = ['ik', 'jij', 'je', 'u', 'hij', 'zij', 'ze', 'het'];
  const PLURALIS_PRONOUNS = ['wij', 'we', 'jullie', 'zij', 'ze', 'wij/jullie/zij', 'wij / jullie / zij', 'zij/ze', 'zij / ze'];

  function normalizeNumberCategory(rawVal) {
    const s = String(rawVal || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!s) return '';
    if (['pl', 'pluralis', 'wij_jullie_zij', 'zij_pl', 'wij/jullie/zij', 'zij/ze'].includes(s)) {
      return 'pluralis';
    }
    if (['sl', 'sg', 'singularis', 'ik', 'jij', 'je', 'u', 'jij_u', 'jij/u', 'hij_zij_het', 'hij/zij/het', 'hij', 'zij', 'het'].includes(s)) {
      return 'singularis';
    }
    return '';
  }

  function resolvePronounChoice(options, pronounHint = '', numberHint = '') {
    const opts = Array.isArray(options) ? options.map((x) => String(x || '').trim()).filter(Boolean) : [];
    if (opts.length === 0) return { text: '', index: -1 };

    const pHint = String(pronounHint || '').trim().toLowerCase();
    if (pHint) {
      const directIdx = opts.findIndex((o) => o.toLowerCase() === pHint);
      if (directIdx !== -1) return { text: opts[directIdx], index: directIdx };

      const slashMatchedIdx = opts.findIndex((o) =>
        o.toLowerCase().split(/[\/,]/).map((part) => part.trim()).includes(pHint)
      );
      if (slashMatchedIdx !== -1) return { text: opts[slashMatchedIdx], index: slashMatchedIdx };
    }

    const numCat = normalizeNumberCategory(numberHint) || normalizeNumberCategory(pronounHint);
    if (numCat === 'pluralis') {
      const plIdx = opts.findIndex((o) => PLURALIS_PRONOUNS.includes(o.toLowerCase()));
      if (plIdx !== -1) return { text: opts[plIdx], index: plIdx };
      if (opts.length > 1) return { text: opts[opts.length - 1], index: opts.length - 1 };
    } else if (numCat === 'singularis') {
      const sgIdx = opts.findIndex((o) => SINGULARIS_PRONOUNS.includes(o.toLowerCase()));
      if (sgIdx !== -1) return { text: opts[sgIdx], index: sgIdx };
      return { text: opts[0], index: 0 };
    }

    return { text: opts[0], index: 0 };
  }

  function getVerbFormSpecs(lang = 'nl') {
    return VERB_FORM_SPECS_BY_LANG[lang] || VERB_FORM_SPECS_BY_LANG.en;
  }

  function getVerbFormKeyFromTenseSlot(tense, slot, lang = 'nl') {
    const t = String(tense || '').toLowerCase().trim();
    const rawSlot = String(slot || '').toLowerCase().trim();
    const s = lang === 'nl' ? rawSlot.replace(/\s*\/\s*/g, '_') : rawSlot;

    if (lang === 'nl') {
      if (getVerbFormSpecs('nl').some((spec) => spec.key === s)) return s;
      if (t === 'perfectum' || s === 'perfectum') return 'perfectum:perfectum';
      if (t === 'ovt' || t === 'imperfectum') {
        if (['pl', 'pluralis', 'wij_jullie_zij', 'zij_pl', 'wij', 'we', 'jullie'].includes(s)) return 'ovt:pl';
        return 'ovt:sg';
      }
      if (t === 'ott' || t === 'presens' || t === 'present') {
        if (s === 'ik') return 'ott:ik';
        if (s === 'jij_u' || s === 'jij' || s === 'je' || s === 'u') return 'ott:jij_u';
        if (s === 'hij_zij_het' || s === 'hij' || s === 'zij' || s === 'het') return 'ott:hij_zij_het';
        if (s === 'wij_jullie_zij' || s === 'wij' || s === 'we' || s === 'jullie' || s === 'zij_pl' || s === 'pluralis') return 'ott:wij_jullie_zij';
        return 'ott:ik';
      }
      return 'ott:ik';
    }

    if (['v1', 'v2', 'v3'].includes(s)) return s;
    if (['v1', 'v2', 'v3'].includes(t)) return t;
    if (t === 'perfectum' || t === 'participle' || t === 'participe_passe') return 'v3';
    if (t === 'ovt' || t === 'imperfectum' || t === 'past' || t === 'v2_past') return 'v2';
    return 'v1';
  }

  function getVerbFormLabel(formKey, lang = 'nl') {
    const specs = getVerbFormSpecs(lang);
    const found = specs.find((x) => x.key === formKey);
    return found ? found.label : formKey;
  }

  // EN/FR and the write/rule stages accept literal brackets. Each legacy
  // pronoun controls the following forms, not every clause in the string.
  function resolveLegacyPhrase(rawText, { pronoun, number, slot }) {
    const tokens = String(rawText || '').split(/(\[\[[^\]]*\]\]|\{\{[^}]*\}\}|\(\([^)]*\)\))/g);
    const segments = tokens.map((raw, i) => {
      if (i % 2 === 0) return { type: 'text', text: raw };
      const type = raw.startsWith('[[') ? 'verb' : raw.startsWith('{{') ? 'aux' : 'pronoun';
      return { type, options: raw.slice(2, -2).split('|').map(s => s.trim()).filter(Boolean) };
    });
    const hint = number || slot;
    const first = segments.find(s => s.type === 'pronoun');
    let choice = first && resolvePronounChoice(first.options, pronoun, hint);
    return segments.map(segment => {
      const { type, options } = segment;
      if (type === 'text') return segment;
      if (type === 'pronoun') choice = resolvePronounChoice(options, pronoun, hint);
      const category = normalizeNumberCategory(hint) || normalizeNumberCategory(choice?.text);
      const fallback = category === 'pluralis' ? options.at(-1) : options[0];
      return { type, text: options[choice?.index] ?? fallback ?? '' };
    });
  }

  const linkedPronoun = segments => segments.find(s => s.type === 'pronoun' && s.options.length > 1);

  // Resolve the index once, before traversing the sentence: an inverted
  // question can have a finite verb before the pronoun that determines it.
  function variantIndex(segments, { pronoun, number, slot } = {}) {
    const subject = linkedPronoun(segments);
    if (subject) return resolvePronounChoice(subject.options, pronoun, number || slot).index;
    const list = segments.find(s => s.options.length > 1);
    const hint = String(number || slot || '').split(':').pop();
    return list && normalizeNumberCategory(hint) === 'pluralis' ? list.options.length - 1 : 0;
  }

  function resolvePhrase(rawText, options = {}) {
    if (options.legacy || (options.lang || state.lang) !== 'nl') return resolveLegacyPhrase(rawText, options);
    const segments = options.segments || NlMarkup.read(rawText) || [];
    const index = variantIndex(segments, options);
    return segments.map(s => ({
      type: s.type, group: s.group,
      text: s.options[index] ?? s.options[0],
      parts: s.variants[index] ?? s.variants[0]
    }));
  }

  function stripMarkup(rawText, options = {}) {
    const text = resolvePhrase(rawText, options).map(s => s.text).join('');
    return (options.lang || state.lang) === 'nl' ? text : text.replace(/\s{2,}/g, ' ').trim();
  }

  function resolveMaskTarget(maskMode = 'auto', tense = '', hasAuxMarker = false, hasVerbMarker = true) {
    const mode = ['auto', 'verb', 'aux'].includes(maskMode) ? maskMode : 'auto';
    if (mode === 'verb') {
      return hasVerbMarker ? 'verb' : (hasAuxMarker ? 'aux' : 'verb');
    }
    if (mode === 'aux') {
      if (hasAuxMarker) return 'aux';
      return hasVerbMarker ? 'verb' : 'aux';
    }
    if (tense === 'perfectum' && hasAuxMarker) {
      return 'aux';
    }
    if (hasVerbMarker) return 'verb';
    return hasAuxMarker ? 'aux' : 'verb';
  }

  function buildMaskedPhraseAndAnswer(rawText, options = {}) {
    const phrase = resolvePhrase(rawText, options);
    const targetType = resolveMaskTarget(options.maskMode, options.tense,
      phrase.some(s => s.type === 'aux'), phrase.some(s => s.type === 'verb'));
    if ((options.lang || state.lang) === 'nl') {
      const group = targetType === 'aux' ? phrase.find(s => s.type === 'aux')?.group
        : options.activeGroup ?? phrase.find(s => s.type === targetType)?.group;
      const fragments = phrase.filter(s => s.group === group && s.type === targetType).map(s => s.text);
      return {
        plainText: phrase.map(s => s.text).join(''),
        maskedText: phrase.map(s => s.type === targetType && s.group === group ? '______' : s.text).join(''),
        answerText: fragments.join(' … '), fragments, group, targetType
      };
    }
    const sentence = mask => {
      const text = phrase.map(s => mask && s.type === targetType ? '______' : s.text).join('');
      return (options.lang || state.lang) === 'nl' ? text : text.replace(/\s{2,}/g, ' ').trim();
    };
    const plainText = sentence(false);
    return {
      plainText,
      maskedText: sentence(true),
      answerText: phrase.filter(s => s.type === targetType).map(s => s.text).join(' ').trim() || plainText,
      targetType
    };
  }

  function renderVerbPhraseHtml(task, masked = false) {
    // EN/FR can have a gap inferred from unmarked text, rather than a marker.
    if (masked && state.lang !== 'nl') return escapeHtml(task.maskedSentence);
    const lemma = state.lang === 'nl' ? NlMarkup.clean(task.verb.lemma) : '';
    return resolvePhrase(task.rawText || task.sentence, task).map(({ type, text, parts, group }) => {
      if (masked && type === task.targetType && (!task.group || task.group === group)) return '______';
      const value = parts ? NlMarkup.html(NlMarkup.displayParts(parts, { lemma: type === 'verb' ? lemma : '' })) : escapeHtml(text);
      if (masked || (type !== 'verb' && type !== 'aux')) return value;
      const badge = type === 'verb' ? 'target-highlight' : 'aux-highlight';
      return `<span class="verb-action ${badge}">${value}</span>`;
    }).join('');
  }

  return {
    normalizeNumberCategory,
    resolvePronounChoice,
    getVerbFormSpecs,
    getVerbFormKeyFromTenseSlot,
    getVerbFormLabel,
    linkedPronoun,
    variantIndex,
    resolvePhrase,
    stripMarkup,
    buildMaskedPhraseAndAnswer,
    renderVerbPhraseHtml
  };
})();
