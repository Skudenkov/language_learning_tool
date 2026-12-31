(function(g) {
  'use strict';
  const el=k=>document.getElementById(k);
  for(const key of ['language_learning_trainer_preferences_v1','dict_table_utility_v2','irreguliere-verba-connection']) {
    try {
      const obj=JSON.parse(localStorage.getItem(key) || 'null');
      if(!obj) continue;
      for(const field of ['password','firebasePassword','idToken','firebaseIdToken','refreshToken','token','backendUrl','dbUrl','databaseURL','firebaseApiKey','apiKey']) delete obj[field];
      localStorage.setItem(key,JSON.stringify(obj));
    } catch { /* Login will explicitly test IndexedDB. */ }
  }
  let repo;
  function logout() {
    repo?.stop();
    if(typeof clearAutoAdvance==='function')clearAutoAdvance();
    repo=null;
    g.speechSynthesis?.cancel();
    document.body.replaceChildren();
    location.reload();
  }
  function status(error='',pending=repo?.queue?.events.length || 0,last=repo?.queue?.lastSync) {
    const name=repo?.member?.displayName || repo?.uid;
    const heading=el('mu-name');
    if(heading) heading.textContent=name || '';
    const message=[heading?'':name,navigator.onLine?'':'Нет сети',
      'Ответы, сохраненные локально и не загруженные в Облако: '+pending,last?'Синхронизация: '+new Date(last).toLocaleString():'',error].filter(Boolean).join(' · ');
    for(const k of ['mu-status','fb-sync-status']) if(el(k)) el(k).textContent=message;
  }
  function mount(node) {
    if(!node.querySelector('#mu-status')) {
      node.innerHTML='<span id="mu-status" role="status"></span> <button type="button" class="chip-btn" id="mu-logout">Выйти</button> <button type="button" class="chip-btn" id="mu-retry">Повторить</button> <button type="button" class="chip-btn" id="mu-clear">Очистить кэш</button>';
    }
    el('mu-logout').onclick=logout;
    el('mu-retry').onclick=async()=>{
      try {await repo.retryWrites(true);await repo.flush();}catch(e){status(e.message);}
    };
    if(el('mu-clear')) el('mu-clear').onclick=async()=>{
      try {await repo.clearCache();logout();} catch(e) {status(e.message);}
    };
    node.hidden=false;
    repo.notify();
  }
  async function login(email,password) {
    repo?.stop();
    const next=repo=new CourseRepository();
    next.denied=logout;
    next.onstatus=status;
    try {
      await next.login(email,password);
      if(next!==repo) throw Error('Сессия изменена');
      return next;
    } catch(e) {
      next.stop();
      if(repo===next)repo=null;
      throw e;
    }
  }
  function gate(ready) {
    const dialog=document.createElement('dialog');
    dialog.style.cssText='max-width:92vw;border:0;border-radius:20px;padding:24px;margin:auto;background:var(--bg-card,Canvas);color:var(--text-main,CanvasText)';
    dialog.innerHTML=`<form id="auth-form" style="display:grid;gap:14px;min-width:240px">
      <strong>Вход в учебную группу</strong>
      <label>Email <input class="input-field" id="auth-email" type="email" autocomplete="username" required></label>
      <label>Пароль <input class="input-field" id="auth-password" type="password" autocomplete="current-password" required></label>
      <button id="btn-auth-submit" type="submit" class="tab-btn is-active">Войти</button><span id="auth-error" role="alert"></span></form>`;
    document.body.append(dialog);
    dialog.oncancel=e=>e.preventDefault();
    dialog.showModal();
    el('auth-form').onsubmit=async e=>{
      e.preventDefault();
      const btn=el('btn-auth-submit');
      btn.disabled=true;
      try {
        const promise=login(el('auth-email').value,el('auth-password').value);
        el('auth-password').value='';
        await promise;
        await ready(repo);
        const account=document.createElement('div');
        account.style.cssText='padding:10px;font-size:13px;text-align:center';
        document.body.prepend(account);
        mount(account);
        dialog.remove();
      } catch(e) {el('auth-error').textContent=e.message;}
      finally {btn.disabled=false;}
    };
  }
  g.Account={get repo(){return repo;},login,gate,mount,status,logout};
})(window);
