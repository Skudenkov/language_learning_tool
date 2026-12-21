function maskVocabExample(example, word, segments) {
  const blank = { text: '______' };
  if (!example) return [blank];
  if (segments?.some(s => s.type === 'target')) {
    return segments.flatMap(s => s.type === 'target' ? [blank] : s.variants[0]);
  }

  // Find the old first whole-word match in the plain sentence, then cut
  // that exact range out of the fragments, even across role boundaries.
  const parts = segments ? NlMarkup.parts(segments) : [{ text: example }];
  if (!word) return parts;
  const escaped = escapeRegExp(word.trim()).replace(/\s+/g, '\\s+');
  const re = new RegExp('(^|[^\\p{L}])(' + escaped + ')([^\\p{L}]|$)', 'iu');
  const match = re.exec(parts.map(p => p.text).join(''));
  if (!match) return [...parts, { text: ' (______)' }];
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
