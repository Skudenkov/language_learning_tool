(function(g) {
  'use strict';
  const {check,id,languages} = g.CourseCatalog;
  const compare = (a,b) => a.occurredAt-b.occurredAt || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
  function resolve(map,key) {
    const seen = new Set();
    while (Object.hasOwn(map,key)) {
      check(!seen.has(key),'Цикл перенаправлений');
      seen.add(key);
      key = map[key].toId || map[key];
    }
    return key;
  }
  function seed(states) {
    const sorted = states.filter(Boolean).sort((a,b)=>(b.lastReview||0)-(a.lastReview||0) || b.reps-a.reps);
    const [a,...rest] = sorted;
    for (const b of rest) if (a.lastReview === b.lastReview && a.reps === b.reps) {
      check(['status','due','lapses','stability','difficulty'].every(k=>a[k] === b[k]),'Нужен выбор начального состояния FSRS');
    }
    return a;
  }
  function project(base, events, aliases={}, aliasRev=0) {
    const changes = {};
    for (const e of [...new Map(events.map(e=>[e.eventId,e])).values()].sort(compare)) {
      check(e.schedulerVersion === 1,'Неизвестный планировщик');
      const ratings = new Map();
      for (const [key,effect] of Object.entries(e.effects)) {
        const k = resolve(aliases,key);
        if (!ratings.has(k) || effect.rating < ratings.get(k).rating) ratings.set(k,{rating:effect.rating,source:key});
      }
      const scheduler = new g.FSRS6SchedulerShared(undefined,e.requestRetention);
      for (const [k,{rating,source}] of ratings) changes[k] = {
        ...scheduler.review(changes[k] || base[k],rating,e.occurredAt),lastEventId:e.eventId,aliasRev,...source!==k && {lastSourceId:source}
      };
    }
    return changes;
  }
  // One graded presentation counts once, even when it updates several verb forms.
  function countAnswers(stats,events) {
    for (const event of events) {
      const score = stats[event.lang+'/'+event.mode] ||= {total:0,correct:0};
      score.total++;
      if (Object.values(event.effects).every(effect=>effect.correct)) score.correct++;
    }
    return stats;
  }
  function score(queue,lang,mode) {
    const key = lang+'/'+mode;
    const pending = countAnswers({},queue.events)[key];
    const saved = queue.stats?.[key];
    return {
      total:(saved?.total || 0)+(pending?.total || 0),
      correct:(saved?.correct || 0)+(pending?.correct || 0)
    };
  }
  function reserve(queue) {
    if (queue.batch || queue.events.length < 20) return queue.batch;
    const answers = Object.fromEntries(queue.events.slice(0,20).map((e,i)=>['a'+String(i).padStart(2,'0'),e]));
    queue.batch = {batchId:id('B'),answers,deviceId:queue.deviceId,committedAt:Date.now()};
    if (Object.keys(queue.notes).length) queue.batch.notes = queue.notes;
    queue.notes = {};
    return queue.batch;
  }
  function patch(batch,rev,changes) {
    const {batchId,...record} = batch;
    const body = {head:{rev,batchId},['batches/'+batchId]:{...record,rev}};
    const slots = Object.entries(batch.answers);
    check(slots.length === 20 && new Set(slots.map(([,e])=>e.eventId)).size === 20,'Неполный пакет');
    for (const [slot,event] of slots) {
      body['eventIds/'+event.eventId] = batchId;
      for (const key of Object.keys(event.effects)) body[['byTarget',event.lang,key,event.eventId].join('/')] = {batchId,slot};
    }
    for (const lang of languages) for (const [key,value] of Object.entries(changes[lang] || {}))
      body['progress/'+lang+'/'+key] = {...value,rev};
    return body;
  }
  g.Learning = {resolve,seed,project,reserve,patch,compare,countAnswers,score};
})(window);
