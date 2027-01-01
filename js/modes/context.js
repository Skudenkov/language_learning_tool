function maskVocabExample(example, word, segments, activeGroup) {
  const blank = { text: '______' };
  if (!example || !word) return [];
  if (segments) {
    const goals = segments.filter(s => s.type === 'target' || s.type === 'verb');
    const group = activeGroup ?? goals[0]?.group;
    return goals.some(s => s.group === group) ? NlMarkup.exercise(segments,0,[group]).masked : [];
  }

  // Find the old first whole-word match in the plain sentence, then cut
  // that exact range out of the fragments, even across role boundaries.
  const parts = [{ text: example }];
  const escaped = escapeRegExp(word.trim()).replace(/\s+/g, '\\s+');
  const re = new RegExp('(^|[^\\p{L}])(' + escaped + ')([^\\p{L}]|$)', 'iu');
  const match = re.exec(parts.map(p => p.text).join(''));
  if (!match) return [];
  const start = match.index + match[1].length;
  const end = start + match[2].length;
  const result = [];
  let offset = 0;
  for (const part of parts) {
    const { text } = part;
    const next = offset + text.length;
    if (offset < start) result.push({ ...part, text: text.slice(0, start - offset) });
    if (offset <= start && start < next) result.push(blank);
    if (next > end) result.push({ ...part, text: text.slice(Math.max(0, end - offset)) });
    offset = next;
  }
  return result;
}

// Use forms from real examples, not infinitives substituted into a gap.
// Bucket once per pool so large dictionaries don't require a pairwise scan.
function contextForm(card, example, word) {
  const lexical = example.filter(s => s.type === 'target' || s.type === 'verb');
  const group = card.activeGroup ?? lexical[0]?.group;
  const goal = lexical.find(s => s.group === group);
  if (!goal || (!card.activeGroup && lexical.some(s => s.group !== group))) return null;
  const view = NlMarkup.exercise(example, 0, [group]);
  const { answer, fragments } = view.groups.get(group);
  const role = goal.variants[0].find(p => p.role)?.role;
  const form = card.exampleForm || {};
  const article = /^(de|het) /i.test(answer);
  const pos = card.pos && card.pos !== 'other' ? card.pos :
    /Verb$/.test(role) || goal.type === 'verb' ? 'verb' : article ? 'noun' : 'other';
  const base = normalizeAnswer(word).replace(/^(de|het) /,'');
  const stem = normalizeAnswer(answer).replace(/^(de|het) /,'');
  const number = form.number || (article && stem !== base && /(?:en|s)$/.test(stem) ? 'pl' : article ? 'sg' : '');
  const key = JSON.stringify([pos, number, form.slot || '', article, fragments.length, role === 'Subject']);
  return { ...view, answer, fragments, key };
}

function contextAlternatives(card, form, candidates) {
  const blocked = new Set([form.answer, ...plainTerm(card.word).split(' / ')].map(normalizeAnswer));
  const options = [];
  for (const candidate of candidates) {
    if (candidate === card || candidate.ru === card.ru || (card.entityId && candidate.entityId === card.entityId)) continue;
    const other = readNlCard(candidate).context;
    if (!other || other.key !== form.key) continue;
    const text = other.fragments.map((part,i) => {
      const first = form.fragments[i][0];
      return (first === first.toUpperCase() ? part[0].toUpperCase() : part[0].toLowerCase()) + part.slice(1);
    }).join(' … ');
    const key = normalizeAnswer(text);
    if (!blocked.has(key)) {
      blocked.add(key);
      options.push(text);
      if (options.length === 3) break;
    }
  }
  return options;
}

// One check for the entire answer, even when it occupies several gaps.
function offerFragmentInput(container, fragments, submit) {
  if (!fragments?.length || state.answered) return;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'context-type';
  toggle.className = 'option-card rounded-xl p-2';
  toggle.textContent = 'Ввести ответ';
  toggle.onclick = () => {
    toggle.remove();
    const form = document.createElement('form');
    form.className = 'flex flex-wrap gap-2 col-span-full';
    const inputs = fragments.map((_, i) => {
      const input = document.createElement('input');
      input.className = 'input-field rounded-xl p-2 min-w-0 flex-1';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.required = true;
      input.placeholder = 'Пропуск ' + (i + 1);
      input.setAttribute('aria-label', input.placeholder);
      form.append(input);
      return input;
    });
    const check = document.createElement('button');
    check.textContent = 'Проверить';
    check.className = toggle.className;
    form.append(check);
    form.onsubmit = event => {
      event.preventDefault();
      submit(inputs.map(input => input.value.trim()));
    };
    container.replaceChildren(form);
    inputs[0].focus();
  };
  if (container.childElementCount > 1) container.after(toggle);
  else toggle.click();
}

function checkFragments(values, expected) {
  return values.length === expected.length && values.every((value,i) =>
    normalizeAnswer(value) === normalizeAnswer(expected[i]));
}
