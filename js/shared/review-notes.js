(function(g){
  'use strict';
  const cache=new Map();
  const {check}=CourseCatalog;
  const pathFor=entry=>entry.submissionId?'submission/'+entry.authorUid+'/'+entry.submissionId:
    'catalog/'+entry.kind+'/'+entry.entityId;
  const conflict='Запись изменена, обновите строку';
  const empty=()=>({version:0,text:''});
  function attach(row,notes){
    const repo=Account.repo;
    const path=pathFor(row.entry);
    const key=repo.lang(row.lang)+'/reviewNotes/'+path;
    const current=path.split('/').reduce((value,k)=>value?.[k],notes) || empty();
    let state=cache.get(key);
    if(!state || (!state.busy && !state.error && !state.dirty)){
      state={key,path,saved:current,value:current.text,repo};
      cache.set(key,state);
    }
    row.note=state.saved;
    row.noteState=state;
    const box=document.createElement('div'),input=document.createElement('textarea');
    row.noteField=box;
    input.setAttribute('aria-label','Комментарий к записи');
    input.rows=3;input.maxLength=8192;input.value=state.value;
    const status=document.createElement('small');
    status.setAttribute('role','status');
    const retry=document.createElement('button');
    retry.type='button';retry.textContent='Повторить';
    box.append(input,status,retry);
    state.update=()=>{
      row.note=state.saved;
      status.textContent=state.error || (state.busy || state.dirty?'Сохранение…':state.saved.text.trim()?'На доработке':'Без замечаний');
      retry.hidden=!state.error;
      Workbench.updateBulk();
    };
    state.update();
    input.oninput=()=>{
      state.value=input.value;
      state.dirty=true;
      state.error='';
      clearTimeout(state.timer);
      state.timer=setTimeout(()=>save(state),500);
      state.update();
    };
    input.onblur=()=>save(state);
    retry.onclick=()=>save(state);
  }
  async function save(s){
    clearTimeout(s.timer);
    if(s.busy || !s.dirty || s.repo!==Account.repo)return;
    s.busy=true;s.error='';s.update();
    try{
      while(s.dirty){
        const text=s.value;
        const {data,etag}=await s.repo.request(s.key,{version:true});
        check(etag && (data?.version || 0)===s.saved.version,conflict);
        const body={text,version:s.saved.version+1,moderatorUid:s.repo.uid,updatedAt:Date.now()};
        try{await s.repo.request(s.key,{method:'PUT',body,etag});}
        catch(error){
          const stored=await s.repo.request(s.key);
          if(stored?.version!==body.version || stored.updatedAt!==body.updatedAt || stored.moderatorUid!==body.moderatorUid || stored.text!==text)
            throw error;
        }
        s.saved=body;
        s.dirty=text!==s.value;
      }
    }catch(error){s.error=[403,412].includes(error.status)?conflict:error.message;}
    finally{s.busy=false;s.update();}
  }
  function stateFor(lang,entry){
    return cache.get(Account.repo.lang(lang)+'/reviewNotes/'+pathFor(entry));
  }
  async function clearPatch(lang,entry,body,expected){
    const s=stateFor(lang,entry);
    check(!s?.dirty && !s?.busy && !s?.error,'Сначала сохраните комментарий');
    const path='reviewNotes/'+pathFor(entry);
    const actual=await Account.repo.request(Account.repo.lang(lang)+'/'+path) || empty();
    check(actual.version===(expected ?? s?.saved.version ?? 0),conflict);
    body[path]={version:actual.version+1,text:'',moderatorUid:Account.repo.uid,updatedAt:Date.now()};
  }
  g.ReviewNotes={attach,clearPatch,stateFor,flush:async(retryErrored=false)=>{
    const targets=[...cache.values()].filter(s=>s.dirty && (retryErrored || !s.error));
    await Promise.all(targets.map(s=>save(s)));
    return {attempted:targets.length,failed:[...cache.values()].filter(s=>s.error).length};
  }};
})(window);
