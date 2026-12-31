/* Shared Firebase REST client. Page-specific code owns state and rendering. */
(function (global) {
  'use strict';

  async function signInWithPassword({ apiKey, email, password, cachedAuth = null, force = false, signal }) {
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
      method: 'POST',...signal && {signal},
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.idToken || !data.localId) {
      throw new Error(data.error?.message || `Ошибка авторизации (${response.status})`);
    }

    return {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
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

  const project = Object.freeze({
    apiKey: "AIzaSyB6dGxdy9XvPR6Vzs3qUB2sL_WP4GASK3k",
    databaseURL: "https://backend-for-dictionary-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "backend-for-dictionary"
  });
  async function connect(email, password, signal) {
    let auth = await signInWithPassword({apiKey:project.apiKey,email,password,signal});
    password = '';
    let refreshing;
    async function refresh() {
      const r = await fetch('https://securetoken.googleapis.com/v1/token?key='+project.apiKey,{
        method:'POST',signal,body:new URLSearchParams({grant_type:'refresh_token',refresh_token:auth.refreshToken})
      });
      const value = await r.json();
      if (!r.ok || !value.id_token || value.user_id !== auth.uid)
        throw Object.assign(Error('Войдите заново'),{expired:true});
      auth = {...auth,idToken:value.id_token,refreshToken:value.refresh_token,expiresAt:Date.now()+1000*Number(value.expires_in)};
    }
    const renew = () => refreshing ||= refresh().finally(()=>{refreshing=null;});
    async function request(path,{method='GET',body,etag,params={},version=false}={},retry=true) {
      signal.throwIfAborted();
      if (auth.expiresAt <= Date.now()+30000) { await renew(); retry=false; }
      const query = new URLSearchParams({...params,auth:auth.idToken});
      // RTDB rejects print=silent on conditional writes (HTTP 400).
      if(method!=='GET' && !etag) query.set('print','silent');
      const url = project.databaseURL+'/'+path.split('/').map(encodeURIComponent).join('/')+'.json?'+query;
      const response = await fetch(url,{method,signal,cache:'no-store',redirect:'error',headers:{
        ...version && {'X-Firebase-ETag':'true'}, ...etag && {'If-Match':etag},
        ...body !== undefined && {'Content-Type':'application/json'}
      },body:JSON.stringify(body)});
      if (response.status===401 && retry && auth.refreshToken) {
        await renew(); return request(path,{method,body,etag,params,version},false);
      }
      if (!response.ok) throw Object.assign(Error('Firebase HTTP '+response.status),{status:response.status});
      const data=response.status===204?null:await response.json();
      signal.throwIfAborted();
      return version?{data,etag:response.headers.get('etag')}:data;
    }
    return {uid:auth.uid,request};
  }

  global.FirebaseClient = Object.freeze({ project, connect, signInWithPassword, nodeUrl, requestJson });
})(window);
