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

  global.LanguageLearningShared = Object.freeze({
    escapeHtml, parseJson, readStorage, writeStorage, stripSpeechMarkers
  });
  global.escapeHtml = escapeHtml;
})(window);
