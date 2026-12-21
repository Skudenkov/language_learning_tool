function renderCharDiff(userInput, expectedText) {
  const el = document.getElementById('char-diff-preview');
  if (!el) return;
  const a = String(userInput || '');
  const b = String(expectedText || '');
  const maxLen = Math.max(a.length, b.length);
  let html = '<span class="text-xs block mb-1" style="color: var(--text-muted);">Разбор ввода:</span>';
  for (let i = 0; i < maxLen; i++) {
    const chU = a[i] || '·';
    const chE = b[i] || '';
    const match = a[i] && b[i] && a[i].toLowerCase() === b[i].toLowerCase();
    if (match) {
      html += `<span style="color: var(--ok-text); font-weight: 600;">${escapeHtml(chU)}</span>`;
    } else {
      html += `<span style="background: var(--err-bg); color: var(--err-text); border-radius: 4px; padding: 0 2px;" title="Ожидалось: ${escapeHtml(chE)}">${escapeHtml(chU)}</span>`;
    }
  }
  html += `<div class="text-xs mt-1.5" style="color: var(--text-muted);">Правильно: <strong style="color: var(--text-main);">${escapeHtml(b)}</strong></div>`;
  el.innerHTML = html;
  el.classList.remove('hidden');
}

function renderFlag(button, marked) {
  button.setAttribute('aria-pressed', String(marked));
  button.querySelector('span').textContent = marked ? '🚩' : '🏳️';
  button.disabled = marked;
}

function flagCurrentItem() {
  const item = state.currentItem;
  if (!item || item.flagged) return;
  item.flagged = true;
  pendingFlags.add(item);
  renderFlag(document.getElementById('btn-flag'), true);
  if (state.answered) {
    const kind = state.mode.startsWith('irregular') ? 'verb' : 'vocab';
    syncFsrsMetricsToBackend([{ lang: state.lang, kind, item }]);
  }
}
