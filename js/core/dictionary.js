const {
  ensureFirebaseAuth,
  getUserDbBasePath,
  pullFromBackend,
  syncFsrsMetricsToBackend,
  pushAllFsrsMetricsToBackend,
  pendingFlags
} = (() => {
  async function ensureFirebaseAuth(forceRefresh = false) {
    if (!state.firebaseApiKey || !state.firebaseEmail || !state.firebasePassword) return null;
    const auth = await FirebaseClient.signInWithPassword({
      apiKey: state.firebaseApiKey,
      email: state.firebaseEmail,
      password: state.firebasePassword,
      force: forceRefresh,
      cachedAuth: { idToken: state.firebaseIdToken, uid: state.firebaseUid, expiresAt: state.firebaseTokenExpiresAt }
    });
    state.firebaseIdToken = auth.idToken;
    state.firebaseUid = auth.uid;
    state.firebaseTokenExpiresAt = auth.expiresAt;
    return { idToken: auth.idToken, localId: auth.uid };
  }

  function getUserDbBasePath(baseUrl, auth) {
    if (!auth || !auth.localId) {
      throw new Error('Не найден auth.localId пользователя');
    }
    const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
    return `${cleanBase}/users/${encodeURIComponent(auth.localId)}`;
  }

  function extractRawItemsFromBackend(data, arrayKeys = ['words', 'cards', 'verbs']) {
    if (!data) return [];
    if (Array.isArray(data)) {
      return data.filter((item) => item && typeof item === 'object');
    }
    if (typeof data !== 'object') return [];

    for (const key of arrayKeys) {
      if (Array.isArray(data[key])) {
        return data[key].filter((item) => item && typeof item === 'object');
      }
    }

    const entries = Object.entries(data).filter(([k]) => !['updatedAt', 'lang', 'meta', 'userId'].includes(k));
    if (entries.length > 0 && entries.every(([, v]) => v && typeof v === 'object')) {
      return entries.map(([k, v]) => (v.id ? v : { ...v, id: k }));
    }
    return [];
  }

  function findBackendCollectionKey(data, arrayKeys = ['words', 'cards', 'verbs']) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    for (const key of arrayKeys) {
      if (Array.isArray(data[key])) return key;
    }
    return null;
  }

  async function pullFromBackend(silent = false) {
    const statusEl = document.getElementById('fb-sync-status');
    const baseUrl = (state.backendUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      state.backendError = 'Не указан Database URL.';
      if (!silent && statusEl) statusEl.textContent = 'Укажите Database URL.';
      renderStartupScreens();
      return { ok: false, errorType: 'config', error: state.backendError };
    }

    if (state.backendSyncing) return { ok: false, errorType: 'busy', error: '' };
    state.backendSyncing = true;
    if (!silent && statusEl) statusEl.textContent = 'Загрузка из Firebase...';

    try {
      let auth;
      try {
        auth = await ensureFirebaseAuth();
      } catch (authErr) {
        const msg = authErr && authErr.message ? authErr.message : String(authErr || 'Ошибка авторизации');
        const isNetwork = authErr instanceof TypeError || /failed to fetch|networkerror/i.test(msg);
        authErr._isAuthError = !isNetwork;
        throw authErr;
      }
      if (!auth || !auth.localId) {
        const noAuthErr = new Error('Требуется авторизация Firebase для доступа к users/${auth.localId}');
        noAuthErr._isAuthError = true;
        throw noAuthErr;
      }

      const authQuery = auth.idToken ? `?auth=${encodeURIComponent(auth.idToken)}` : '';
      const userBase = getUserDbBasePath(baseUrl, auth);

      for (const lng of ['en', 'nl', 'fr']) {
        const meta = LANG_META[lng];
        const userDictPath = `${userBase}/${meta.dictNode}.json${authQuery}`;
        const userIrrPath = `${userBase}/${meta.irrNode}.json${authQuery}`;

        const [dictRes, irrRes] = await Promise.all([
          fetch(userDictPath).catch(() => null),
          fetch(userIrrPath).catch(() => null)
        ]);

        let dictData = dictRes && dictRes.ok ? await dictRes.json().catch(() => null) : null;
        let rawCards = extractRawItemsFromBackend(dictData, ['words', 'cards']);

        if (rawCards.length === 0) {
          const rootDictRes = await fetch(`${baseUrl}/${meta.dictNode}.json${authQuery}`).catch(() => null);
          if (rootDictRes && rootDictRes.ok) {
            const rootDictData = await rootDictRes.json().catch(() => null);
            rawCards = extractRawItemsFromBackend(rootDictData, ['words', 'cards']);
          }
        }

        state.vocabByLang[lng] = rawCards;

        let irrData = irrRes && irrRes.ok ? await irrRes.json().catch(() => null) : null;
        let rawVerbs = extractRawItemsFromBackend(irrData, ['verbs']);

        if (rawVerbs.length === 0) {
          const rootIrrRes = await fetch(`${baseUrl}/${meta.irrNode}.json${authQuery}`).catch(() => null);
          if (rootIrrRes && rootIrrRes.ok) {
            const rootIrrData = await rootIrrRes.json().catch(() => null);
            rawVerbs = extractRawItemsFromBackend(rootIrrData, ['verbs']);
          }
        }

        state.irregularByLang[lng] = rawVerbs;
      }

      state.backendError = '';
      if (state.startupStage === 'auth') {
        launchTrainingWithMode(state.mode);
      } else {
        renderAll();
        if (state.startupStage === 'ready') {
          rebuildQueueAndNext();
        }
      }
      if (statusEl) {
        statusEl.textContent = `Загружено с бэкенда (${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })})`;
      }
      return { ok: true };
    } catch (err) {
      console.warn('Ошибка загрузки из Firebase:', err);
      const rawMsg = err && err.message ? err.message : String(err || 'Неизвестная ошибка сети или БД');
      const isAuthError = Boolean(err && err._isAuthError);
      state.backendError = isAuthError ? rawMsg : `ошибка связи с БД: ${rawMsg}`;
      renderStartupScreens();
      if (statusEl) {
        statusEl.textContent = `Ошибка загрузки: ${state.backendError}`;
      }
      return { ok: false, errorType: isAuthError ? 'auth' : 'db', error: state.backendError };
    } finally {
      state.backendSyncing = false;
    }
  }

  async function syncFsrsMetricsToBackend(updates = [], includeSentences = false) {
    const statusEl = document.getElementById('fb-sync-status');
    const baseUrl = (state.backendUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !Array.isArray(updates) || (!updates.length && !includeSentences)) return;

    try {
      const auth = await ensureFirebaseAuth();
      if (!auth || !auth.localId) return;

      const authQuery = auth.idToken ? `?auth=${encodeURIComponent(auth.idToken)}` : '';
      const userBase = getUserDbBasePath(baseUrl, auth);

      if (includeSentences) await window.pushSentenceFlags(userBase, authQuery);

      for (const upd of updates) {
        const { id, fsrs } = upd.item;
        const meta = LANG_META[upd.lang];
        if (!meta) continue;
        const nodeName = upd.kind === 'verb' ? meta.irrNode : meta.dictNode;
        const arrayKeys = upd.kind === 'verb' ? ['verbs'] : ['words', 'cards'];
        const nodeUrl = `${userBase}/${nodeName}.json${authQuery}`;

        const getRes = await fetch(nodeUrl);
        if (!getRes.ok) continue;
        const nodeData = await getRes.json();
        if (!nodeData || typeof nodeData !== 'object') continue;

        const collectionKey = findBackendCollectionKey(nodeData, arrayKeys);
        const records = collectionKey ? nodeData[collectionKey] : nodeData;
        const key = !Array.isArray(records) && Object.hasOwn(records, id)
          ? id : Object.keys(records).find(k => String(records[k]?.id || '') === String(id));
        if (key == null) continue;
        const path = collectionKey ? `${collectionKey}/${key}` : key;
        const patchPayload = { [`${path}/fsrs`]: fsrs };
        const sendFlag = pendingFlags.has(upd.item);
        if (sendFlag) patchPayload[`${path}/flagged`] = true;

        const patchRes = await fetch(nodeUrl, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchPayload)
        });

        if (patchRes.ok && sendFlag) pendingFlags.delete(upd.item);
        if (!patchRes.ok) {
          throw new Error(`HTTP ${patchRes.status} при обновлении FSRS-6`);
        }
      }

      if (statusEl) {
        statusEl.textContent = `FSRS-6 сохранены (${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })})`;
      }
    } catch (err) {
      console.warn('Ошибка отправки метрик FSRS-6 в Firebase:', err);
      if (statusEl) {
        statusEl.textContent = `Ошибка отправки FSRS-6: ${err.message || err}`;
      }
    }
  }

  async function pushAllFsrsMetricsToBackend(targetLangs = ['en', 'nl', 'fr']) {
    const statusEl = document.getElementById('fb-sync-status');
    const baseUrl = (state.backendUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) {
      if (statusEl) statusEl.textContent = 'Укажите Database URL.';
      return;
    }

    if (state.backendSyncing) return;
    state.backendSyncing = true;
    if (statusEl) statusEl.textContent = 'Отправка метрик FSRS-6...';

    try {
      const updates = [];
      for (const lng of targetLangs) {
        if (!LANG_META[lng]) continue;
        (state.vocabByLang[lng] || []).forEach((card) => {
          if (card && card.id && card.fsrs) {
            updates.push({ lang: lng, kind: 'vocab', item: card });
          }
        });
        (state.irregularByLang[lng] || []).forEach((verb) => {
          if (verb && verb.id && verb.fsrs) {
            updates.push({ lang: lng, kind: 'verb', item: verb });
          }
        });
      }

      await syncFsrsMetricsToBackend(updates, true);
    } finally {
      state.backendSyncing = false;
    }
  }

  // Only send newly set flags: later reviews must not undo changes in the dictionary.
  const pendingFlags = new WeakSet();

  return {
    ensureFirebaseAuth,
    getUserDbBasePath,
    pullFromBackend,
    syncFsrsMetricsToBackend,
    pushAllFsrsMetricsToBackend,
    pendingFlags
  };
})();
