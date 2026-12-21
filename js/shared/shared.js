/* Shared browser utilities used by both application pages. */
(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseJson(value, fallback = null) {
    try { return JSON.parse(value); } catch (_error) { return fallback; }
  }

  function readStorage(key, fallback = null, storage = global.localStorage) {
    try {
      const raw = storage.getItem(key);
      return raw === null ? fallback : parseJson(raw, fallback);
    } catch (_error) { return fallback; }
  }

  function writeStorage(key, value, storage = global.localStorage) {
    try { storage.setItem(key, JSON.stringify(value)); return true; }
    catch (_error) { return false; }
  }

  function stripSpeechMarkers(value) {
    return String(value ?? '')
      .replace(/\[\[([^\[\]]+)\]\]/g, '$1')
      .replace(/\{\{([^{}]+)\}\}/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const lessons = Object.freeze(['Mond', 'Schrif'].flatMap(track =>
    Array.from({ length: 12 }, (_, i) => `${i + 1} ${track} (2.1)`)));
  // Old Firebase, JSON exports and the original trainer used different titles.
  const oldTitles = new Map([
    ['Scr3 · Een dag uit mijn leven', '3 Schrif (2.1)'],
    ['Sch3 • Een dag uit mijn leven', '3 Schrif (2.1)'],
    ['H3 • Een dag uit mijn leven', '3 Schrif (2.1)'],
    ['Hoofdstuk 7 · De dag van een vrijwilliger', '3 Schrif (2.1)'],
    ['Scr4 · Wie was dat?', '4 Schrif (2.1)'],
    ['Sch4 • Wie was dat?', '4 Schrif (2.1)'],
    ['H4 • Wie was dat?', '4 Schrif (2.1)'],
    ['M4 · Helemaal zen', '4 Mond (2.1)'],
    ['Mond4 • Helemaal zen', '4 Mond (2.1)'],
    ['H4 • Helemaal zen', '4 Mond (2.1)'],
    ['M6 · Artiesten in beeld', '6 Mond (2.1)'],
    ['H6 • Artiesten in', '6 Mond (2.1)'],
    ['Mond4', '6 Mond (2.1)'] // Legacy title of the Artiesten group.
  ]);
  global.LessonCatalog = Object.freeze({
    lessons,
    basic: 'Базовые конструкции',
    normalize(value) {
      const title = String(value ?? '').trim();
      return oldTitles.get(title) ?? title;
    }
  });

  global.LanguageLearningShared = Object.freeze({
    escapeHtml, parseJson, readStorage, writeStorage, stripSpeechMarkers
  });
  global.escapeHtml = escapeHtml;
})(window);
