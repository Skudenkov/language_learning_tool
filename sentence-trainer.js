(() => {
  const el = id => document.getElementById(id);
  const input = el('sentence-input');
  const action = el('sentence-action');
  const status = el('sentence-status');
  const normalize = text => text.normalize('NFC').toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?]/g, '').trim().replace(/\s+/g, ' ');
  const course = el('sentence-course');
  const mode = el('sentence-mode');
  const retry = new Set();
  let catalog = [];
  course.onchange = () => {
    lessons = catalog.filter(item => (item.source || 'Базовые конструкции') === course.value);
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
  const currentTask = () => lessons[index][mode.value === 'rule' ? 'rule' : typing ? 'write' : 'build'];
  let lessons = [], index = 0, typing = false, passed = false;
  let bank = [], selected = [], request = 0;

  function enableDrag(button, words, position) {
    let start;
    let preview;
    let suppressClick = false;
    const area = el('sentence-answer');
    function move(to) {
      if (to < 0 || to > selected.length || (words === selected && (to === position || to === selected.length))) return;
      selected.splice(to, 0, ...words.splice(position, 1));
      status.textContent = '';
      drawWords();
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
      if (target === area) move(words === selected ? selected.length - 1 : selected.length);
      else if (target?.parentElement === area) move(Array.from(area.children).indexOf(target));
    };
  }

  function drawWords() {
    for (const [area, words, other] of [['sentence-bank', bank, selected], ['sentence-answer', selected, bank]]) {
      el(area).replaceChildren(...words.map((word, position) => {
        const button = document.createElement('button');
        button.textContent = word;
        button.className = 'chip-btn rounded-xl px-3 py-2 m-1';
        button.disabled = passed;
        if (!passed) enableDrag(button, words, position);
        button.onclick = () => {
          other.push(...words.splice(position, 1));
          status.textContent = '';
          drawWords();
        };
        return button;
      }));
    }
    action.disabled = !typing && bank.length > 0;
  }

  function showTask() {
    const task = currentTask();
    el('sentence-progress').textContent = [`${index + 1} / ${lessons.length}`, lessons[index].topic].filter(Boolean).join(' · ');
    const split = task.prompt.search(/(?<=[.!?…,;»])\s+(?=(?:Начни|Используй|Начинай|Сохрани|Ответь|Введи|Поставь|Инфинитив|Поменяй|Впиши)(?:\s|:))/iu);
    el('sentence-phrase').textContent = split < 0 ? task.prompt : task.prompt.slice(0, split);
    el('sentence-hint').textContent = split < 0 ? '' : task.prompt.slice(split).trim();
    status.textContent = '';
    if (mode.value === 'rule') status.textContent = 'Введи короткий ответ по памяти.';
    input.hidden = !typing;
    el('sentence-answer').hidden = typing;
    input.disabled = false;
    input.value = '';
    selected = [];
    bank = typing ? [] : task.answers[0].trim().split(/\s+/);
    if (!typing) {
      bank = shuffleArray(bank);
      if (bank.join(' ') === task.answers[0]) bank.push(bank.shift());
    }
    passed = false;
    action.hidden = false;
    action.textContent = 'Проверить';
    drawWords();
    if (typing) input.focus();
  }

  function check() {
    if (passed) {
      if (typing) index++;
      typing = mode.value !== 'guided' || !typing;
      if (index < lessons.length) return showTask();
      status.textContent = 'Готово: все конструкции пройдены.';
      action.hidden = true;
      return;
    }
    const task = currentTask();
    const answer = normalize(typing ? input.value : selected.join(' '));
    passed = task.answers.some(value => normalize(value) === answer);
    status.textContent = passed ? 'Верно!' : task.hint;
    if (!passed && mode.value === 'rule') {
      status.textContent = task.hint + ' Ответ: ' + task.answers[0] + '. Вопрос повторится в конце.';
      if (!retry.has(index)) {
        retry.add(index);
        lessons.push(lessons[index]);
      }
    }
    if (passed) {
      input.disabled = true;
      action.textContent = 'Дальше →';
      drawWords();
    }
  }
  action.onclick = check;
  input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) check(); };
  window.loadSentenceLessons = async () => {
    const current = ++request;
    course.replaceChildren();
    mode.disabled = course.disabled = true;
    el('sentence-progress').textContent = '';
    for (const id of ['sentence-answer', 'sentence-bank', 'sentence-phrase', 'sentence-hint']) el(id).replaceChildren();
    el('sentence-answer').hidden = true;
    input.hidden = action.hidden = true;
    status.textContent = 'Загрузка заданий…';
    try {
      const auth = await ensureFirebaseAuth();
      const url = getUserDbBasePath(state.backendUrl, auth) + '/Sentence_tasks_nl.json?auth=' + encodeURIComponent(auth.idToken);
      const data = await FirebaseClient.requestJson(url);
      if (current !== request) return;
      catalog = (Array.isArray(data) ? data : []).filter(lesson =>
        [lesson?.build, lesson?.write].every(task => typeof task?.prompt === 'string' && typeof task.hint === 'string' &&
          Array.isArray(task.answers) && task.answers.length && task.answers.every(a => typeof a === 'string' && a.trim())));
      if (!catalog.length) { status.textContent = 'В словаре пока нет заданий на конструкции.'; return; }
      for (const title of new Set(catalog.map(item => item.source || 'Базовые конструкции'))) course.add(new Option(title, title));
      mode.disabled = course.disabled = false;
      course.onchange();
    } catch {
      if (current === request) status.textContent = 'Не удалось загрузить задания. Проверь подключение и открой режим снова.';
    }
  };
})();
