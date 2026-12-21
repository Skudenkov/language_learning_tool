(() => {
  const el = id => document.getElementById(id);
  const input = el('sentence-input');
  const action = el('sentence-action');
  const skip = el('sentence-skip');
  const flag = el('sentence-flag');
  // Lessons have no stable IDs. Retain the original database slot and check
  // both prompts before writing, even after shuffling or switching courses.
  const pending = new Map();
  const identity = item => JSON.stringify([item?.build?.prompt, item?.write?.prompt]);
  flag.onclick = () => {
    const lesson = lessons[index];
    if (!lesson || lesson.flagged) return;
    pending.set(lesson.flagKey, lesson);
    lesson.flagged = true;
    renderFlag(flag, true);
  };
  window.pushSentenceFlags = async (userBase, authQuery) => {
    const batch = [...pending.values()].filter(item => item.userBase === userBase);
    if (!batch.length) return;
    const url = userBase + '/Sentence_tasks_nl.json' + authQuery;
    const data = await FirebaseClient.requestJson(url);
    const patch = {};
    for (const item of batch) {
      if (identity(data?.[item.slot]) !== item.signature) {
        throw new Error('Предложения изменились в базе. Проверьте отмеченные задания.');
      }
      patch[item.slot + '/flagged'] = true;
    }
    const result = await fetch(url, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
    });
    if (!result.ok) throw new Error('HTTP ' + result.status);
    for (const item of batch) pending.delete(item.flagKey);
  };
  const speak = el('sentence-speak');
  const feedback = el('sentence-feedback');
  const help = el('sentence-help');
  const helpToggle = el('sentence-help-toggle');
  const ruleButton = el('sentence-rule');
  const explanation = el('sentence-explanation');
  let mistakes = 0;
  const status = el('sentence-status');
  const normalize = text => text.normalize('NFC').toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?]/g, '').trim().replace(/\s+/g, ' ');
  const course = el('sentence-course');
  const mode = el('sentence-mode');
  const retry = new Set();
  let catalog = [];
  course.onchange = () => {
    lessons = catalog.filter(item => item.source === course.value);
    const rules = lessons.filter(item => item.rule?.prompt && item.rule.answers?.length);
    mode.querySelector('[value="rule"]').disabled = !rules.length;
    if (mode.value === 'rule' && !rules.length) mode.value = 'guided';
    if (mode.value === 'rule') lessons = shuffleArray(rules);
    retry.clear();
    index = 0;
    typing = mode.value !== 'guided';
    showTask();
  };
  mode.onchange = () => course.onchange();
  const currentStage = () => mode.value === 'rule' ? 'rule' : typing ? 'write' : 'build';
  const currentTask = () => lessons[index][currentStage()];
  let lessons = [], index = 0, typing = false, passed = false;
  let bank = [], selected = [], request = 0;

  function readBuild(task) {
    const [phrase] = getSentencePromptParts(task);
    const prompt = NlMarkup.read(phrase);
    const answer = NlMarkup.read(task.answers[0]);
    if (!prompt || !answer) return null;
    const forms = getSentenceGrammar(task, false)?.[1];
    const answerParts = NlMarkup.displayParts(NlMarkup.parts(answer), { forms });
    const plainAnswer = answerParts.map(part => part.text).join('');
    if (!plainAnswer.trim()) return null;
    return {
      ...task, phraseParts: NlMarkup.displayParts(NlMarkup.parts(prompt), { forms }), answerParts,
      plainAnswers: [plainAnswer, ...task.answers.slice(1)]
    };
  }

  // Split on whitespace, not on role boundaries. Punctuation and partial
  // highlights stay attached to this occurrence throughout the shuffle.
  function splitWords(parts) {
    const words = [];
    let word;
    for (const { text, role } of parts) {
      for (const [chunk] of text.matchAll(/\s+|\S+/g)) {
        if (/^\s/.test(chunk)) {
          word = null;
          continue;
        }
        if (!word) {
          word = { text: '', parts: [] };
          words.push(word);
        }
        word.text += chunk;
        word.parts.push({ text: chunk, role });
      }
    }
    return words;
  }

  const joinWords = words => words.map(word => word.text).join(' ');

  function moveWord(words, position, destination, to = destination.length) {
    destination.splice(to, 0, ...words.splice(position, 1));
    if (!explanation.hidden) showResult();
    status.textContent = '';
    drawWords();
  }

  function enableDrag(button, words, position) {
    let start;
    let preview;
    let suppressClick = false;
    const area = el('sentence-answer');
    function move(to) {
      if (to < 0 || to > selected.length || (words === selected && (to === position || to === selected.length))) return;
      moveWord(words, position, selected, to);
      area.children[to].focus();
    }
    button.onkeydown = event => {
      if (words !== selected || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      move(position + (event.key === 'ArrowLeft' ? -1 : 1));
    };
    button.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick = false;
      const rect = button.getBoundingClientRect();
      start = { x: event.clientX, y: event.clientY, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      button.setPointerCapture(event.pointerId);
    };
    button.onpointermove = event => {
      if (!start || !event.isPrimary) return;
      if (!preview) {
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5) return;
        preview = button.cloneNode(true);
        preview.classList.add('sentence-drag-preview');
        preview.tabIndex = -1;
        preview.setAttribute('aria-hidden', 'true');
        document.body.append(preview);
        button.classList.add('dragging');
      }
      preview.style.transform = `translate(${event.clientX - start.dx}px, ${event.clientY - start.dy}px)`;
    };
    function cleanup() {
      start = null;
      preview?.remove();
      preview = null;
      button.classList.remove('dragging');
    }
    button.onpointercancel = button.onlostpointercapture = cleanup;
    button.addEventListener('click', event => {
      if (suppressClick && event.detail) event.stopImmediatePropagation();
      suppressClick = false;
    }, true);
    button.onpointerup = event => {
      suppressClick = Boolean(preview);
      cleanup();
      if (!suppressClick) return;
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const chip = target?.closest('#sentence-answer > button');
      if (target === area) move(words === selected ? selected.length - 1 : selected.length);
      else if (chip && chip !== speak) move(Array.from(area.children).indexOf(chip));
      else if (words === selected && target?.closest('#sentence-bank')) moveWord(words, position, bank);
    };
  }

  function drawWords() {
    for (const [area, words, other] of [['sentence-bank', bank, selected], ['sentence-answer', selected, bank]]) {
      const areaEl = el(area);
      areaEl.replaceChildren(...words.map((word, position) => {
        const button = document.createElement('button');
        button.innerHTML = NlMarkup.html(word.parts);
        button.className = 'chip-btn rounded-xl px-3 py-2 m-1';
        button.disabled = passed;
        if (!passed) enableDrag(button, words, position);
        button.onclick = () => moveWord(words, position, other);
        return button;
      }));
      if (area === 'sentence-answer' && speak) areaEl.append(speak);
    }
    action.disabled = !passed && !typing && bank.length > 0;
  }

  function showResult(panel = null) {
    help.hidden = panel !== help;
    explanation.hidden = panel !== explanation;
    status.hidden = feedback.hidden = panel !== null;
    helpToggle.setAttribute('aria-expanded', String(!help.hidden));
    ruleButton.setAttribute('aria-expanded', String(!explanation.hidden));
    el('sentence-result').scrollTop = 0;
  }

  ruleButton.onclick = () => showResult(explanation.hidden ? explanation : null);
  helpToggle.onclick = () => showResult(help.hidden ? help : null);

  function renderHelp(task, details) {
    help.replaceChildren();
    if (Array.isArray(details)) {
      const [tense, forms, order] = details;
      if (tense) {
        const heading = document.createElement('strong');
        heading.textContent = tense;
        help.append(heading);
      }
      for (const form of forms) {
        const line = document.createElement('p');
        line.textContent = form;
        help.append(line);
      }
      if (order) {
        const pattern = document.createElement('p');
        pattern.className = 'mt-1 font-semibold';
        pattern.textContent = 'Порядок слов: ' + order;
        help.append(pattern);
      }
    } else {
      // New tasks from Firebase may not have a curated grammar note yet.
      help.textContent = task.hint;
    }
  }

  function showTask() {
    // A broken build must not remove the independent write/rule exercises.
    if (!typing && !lessons[index].build) typing = true;
    const task = currentTask();
    el('sentences').dataset.stage = currentStage();
    const details = getSentenceGrammar(task, mode.value === 'rule');
    showResult();
    renderHelp(task, details);
    explanation.textContent = getSentenceExplanation(task, mode.value === 'rule');
    ruleButton.hidden = !explanation.textContent;
    helpToggle.hidden = !task.hint && !details;
    el('sentence-progress').textContent = [`${index + 1} / ${lessons.length}`, lessons[index].topic].filter(Boolean).join(' · ');
    const [phrase, instruction] = getSentencePromptParts(task);
    if (typing) el('sentence-phrase').textContent = phrase;
    else el('sentence-phrase').innerHTML = NlMarkup.html(task.phraseParts);
    el('sentence-hint').textContent = instruction;
    status.textContent = '';
    if (mode.value === 'rule') status.textContent = 'Введи короткий ответ по памяти.';
    input.hidden = !typing;
    el('sentence-answer').hidden = typing;
    input.disabled = false;
    input.value = '';
    selected = [];
    bank = typing ? [] : shuffleArray(splitWords(task.answerParts));
    if (!typing && joinWords(bank) === task.plainAnswers[0]) bank.push(bank.shift());
    passed = false;
    mistakes = 0;
    feedback.replaceChildren();
    flag.hidden = skip.hidden = false;
    renderFlag(flag, lessons[index].flagged === true);
    speak.hidden = false;
    action.hidden = false;
    action.textContent = 'Проверить';
    drawWords();
    if (typing) input.focus();
  }

  // Align words so one omission does not mark the rest of the sentence wrong.
  function alignWords(words, expected) {
    const rows = [expected.map((_, j) => j + 1)];
    rows[0].unshift(0);
    for (const word of words) {
      const prev = rows.at(-1);
      const row = [rows.length];
      expected.forEach((target, j) => row.push(Math.min(
        prev[j] + Number(word !== target), prev[j + 1] + 1, row[j] + 1
      )));
      rows.push(row);
    }
    let i = words.length, j = expected.length;
    const distance = rows[i][j];
    const parts = [];
    while (i || j) {
      const same = words[i - 1] === expected[j - 1];
      if (i && j && rows[i][j] === rows[i - 1][j - 1] + Number(!same)) {
        parts.push({ word: words[--i], same });
        j--;
      } else if (i && rows[i][j] === rows[i - 1][j] + 1) {
        parts.push({ word: words[--i], same: false });
      } else {
        parts.push({ word: '___', same: false });
        j--;
      }
    }
    return { distance, parts: parts.reverse() };
  }

  function showFeedback(answer, answers) {
    const words = answer ? answer.split(' ') : [];
    const best = answers.map(value => alignWords(words, normalize(value).split(' ')))
      .sort((a, b) => a.distance - b.distance)[0];
    for (const { word, same } of best.parts) {
      const span = document.createElement('span');
      span.textContent = word;
      span.style.color = same ? 'var(--ok-text)' : 'var(--err-text)';
      if (!same) span.style.background = 'var(--err-bg)';
      feedback.append(span, ' ');
    }
  }

  function finishTask() {
    passed = true;
    input.disabled = true;
    skip.hidden = true;
    action.textContent = 'Далее →';
    drawWords();
  }

  skip.onclick = () => {
    showResult();
    feedback.replaceChildren();
    const task = currentTask();
    const answer = typing ? `<span class="aux-highlight">${escapeHtml(task.answers[0])}</span>` : NlMarkup.html(task.answerParts);
    status.innerHTML = 'Правильный ответ: ' + answer;
    finishTask();
    action.focus();
  };

  speak.onclick = () => {
    const answer = currentTask()?.answers?.[0];
    if (answer) speakText(answer, 'nl', null, { legacy: typing });
  };

  function check() {
    showResult();
    if (passed) {
      if (typing) index++;
      typing = mode.value !== 'guided' || !typing;
      if (index < lessons.length) return showTask();
      status.textContent = 'Готово: все конструкции пройдены.';
      helpToggle.hidden = ruleButton.hidden = true;
      flag.hidden = action.hidden = true;
      return;
    }
    const task = currentTask();
    const answer = normalize(typing ? input.value : joinWords(selected));
    const answers = typing ? task.answers : task.plainAnswers;
    passed = answers.some(value => normalize(value) === answer);
    status.textContent = passed ? 'Верно!' : task.hint;
    feedback.replaceChildren();
    if (!passed && typing && ++mistakes <= 3) showFeedback(answer, task.answers);
    if (!passed && mode.value === 'rule') {
      status.textContent = task.hint + ' Ответ: ' + task.answers[0] + '. Вопрос повторится в конце.';
      if (!retry.has(index)) {
        retry.add(index);
        lessons.push(lessons[index]);
      }
    }
    if (passed) finishTask();
  }
  action.onclick = check;
  input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) check(); };
  window.loadSentenceLessons = async () => {
    const current = ++request;
    delete el('sentences').dataset.stage;
    showResult();
    helpToggle.hidden = ruleButton.hidden = true;
    course.replaceChildren();
    mode.disabled = course.disabled = true;
    el('sentence-progress').textContent = '';
    for (const id of ['sentence-bank', 'sentence-phrase', 'sentence-hint']) el(id).replaceChildren();
    el('sentence-answer').hidden = true;
    feedback.replaceChildren();
    input.hidden = action.hidden = flag.hidden = skip.hidden = speak.hidden = true;
    status.textContent = 'Загрузка заданий…';
    try {
      const auth = await ensureFirebaseAuth();
      const userBase = getUserDbBasePath(state.backendUrl, auth);
      const url = userBase + '/Sentence_tasks_nl.json?auth=' + encodeURIComponent(auth.idToken);
      const data = await FirebaseClient.requestJson(url);
      if (current !== request) return;
      catalog = (Array.isArray(data) ? data : []).map((item, slot) => ({ ...item, slot })).filter(lesson =>
        [lesson?.build, lesson?.write].every(task => typeof task?.prompt === 'string' && typeof task.hint === 'string' &&
          Array.isArray(task.answers) && task.answers.length && task.answers.every(a => typeof a === 'string' && a.trim())));
      catalog = catalog.map(item => {
        const signature = identity(item);
        const flagKey = JSON.stringify([userBase, item.slot, signature]);
        return {
          ...item, userBase, signature, flagKey, flagged: item.flagged === true || pending.has(flagKey),
          build: readBuild(item.build), source: LessonCatalog.normalize(item.source) || LessonCatalog.basic
        };
      });
      const available = new Set(catalog.map(item => item.source));
      // Keep the textbook order even if tasks arrived out of order. Unlisted
      // and unassigned collections remain accessible after the numbered lessons.
      for (const title of new Set([...LessonCatalog.lessons, ...available])) {
        const option = new Option(title, title);
        option.disabled = !available.has(title);
        course.add(option);
      }
      if (!catalog.length) { status.textContent = 'В словаре пока нет заданий на конструкции.'; return; }
      mode.disabled = course.disabled = false;
      course.value = course.querySelector('option:enabled').value;
      course.onchange();
    } catch {
      if (current === request) status.textContent = 'Не удалось загрузить задания. Проверь подключение и открой режим снова.';
    }
  };
})();
