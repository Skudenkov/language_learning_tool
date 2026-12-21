/* Shared Firebase REST client. Page-specific code owns state and rendering. */
(function (global) {
  'use strict';

  async function signInWithPassword({ apiKey, email, password, cachedAuth = null, force = false }) {
    apiKey = String(apiKey || '').trim();
    email = String(email || '').trim();
    password = String(password || '');
    if (!apiKey || !email || !password) {
      throw new Error('Заполните API Key, Email и пароль.');
    }

    const now = Date.now();
    if (!force && cachedAuth?.idToken && cachedAuth?.uid && cachedAuth.expiresAt > now + 30000) {
      return cachedAuth;
    }

    const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.idToken || !data.localId) {
      throw new Error(data.error?.message || `Ошибка авторизации (${response.status})`);
    }

    return {
      idToken: data.idToken,
      uid: data.localId,
      expiresAt: now + Number(data.expiresIn || 3600) * 1000
    };
  }

  function nodeUrl({ baseUrl, uid, idToken, nodeName }) {
    const base = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!base || !uid) throw new Error('Не указан Firebase URL или UID пользователя.');
    const path = `/users/${encodeURIComponent(uid)}/${nodeName}.json`;
    const auth = idToken ? `?auth=${encodeURIComponent(idToken)}` : '';
    return `${base}${path}${auth}`;
  }

  async function requestJson(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`Firebase HTTP ${response.status}`);
    return data;
  }

  global.FirebaseClient = Object.freeze({ signInWithPassword, nodeUrl, requestJson });
})(window);
