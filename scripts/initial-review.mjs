// Offline: take the immutable transition snapshot from an export in maintenance.
// Output only relative multi-path updates for the operator; never rewrite the tree.
import { readFileSync,writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export function initialReview(tree) {
  const {activeDatasetId:id,mode,schemaVersion}=tree.control;
  const dataset=tree.datasets[id];
  if(mode!=='maintenance' || schemaVersion!==2 || dataset?.meta?.state!=='ready')
    throw Error('Нужен активный набор схемы 2 в режиме обслуживания');
  const patch={};
  for(const lang of ['nl','en','fr']) {
    const branch=dataset.languages[lang];
    if(branch.initialReview)throw Error('Снимок уже создан: '+lang);
    const snapshot={_frozen:true};
    for(const [author,entries] of Object.entries(branch.submissions || {}))
      for(const [key,item] of Object.entries(entries))
        if(item.status==='pending')(snapshot[author] ||= {})[key]=true;
    patch['datasets/'+id+'/languages/'+lang+'/initialReview']=snapshot;
  }
  return patch;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  writeFileSync(process.argv[3],JSON.stringify(initialReview(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2),{flag:'wx'});
