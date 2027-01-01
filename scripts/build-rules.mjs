// Compile fixed slots at development time. No grants at fan-out roots.
import { writeFileSync } from 'node:fs';
const active = "auth != null && root.child('members').child(auth.uid).child('active').val() == true";
const live = active + " && root.child('control/activeDatasetId').val() == $ds && root.child('control/mode').val() == 'live' && root.child('datasets').child($ds).child('meta/state').val() == 'ready'";
const owner = live + ' && auth.uid == $uid';
const language = "($lang == 'nl' || $lang == 'en' || $lang == 'fr')";
const mod = live + ' && ' + language + " && root.child('members').child(auth.uid).child('role').val() == 'moderator'";
const up = n => 'newData' + '.parent()'.repeat(n);
const required = keys => `newData.hasChildren([${keys.split(' ').map(k=>"'"+k+"'").join(',')}])`;
const next = key => `newData.child('${key}').isNumber() && ((!data.child('${key}').exists() && newData.child('${key}').val() == 1) || (data.child('${key}').exists() && newData.child('${key}').val() == data.child('${key}').val() + 1))`;
const validate = expr => ({'.validate':expr});
const string = validate("newData.isString() && newData.val().length > 0 && newData.val().length <= 512");
const number = validate("newData.isNumber() && newData.val() >= 0 && newData.val() % 1 == 0");
const bool = validate('newData.isBoolean()');
const strict = (keys, fields, extra='true') => ({
  ...validate(required(keys)+' && '+extra), ...fields, $other:validate(false)
});
const read = {'.read':owner};
const write = {'.write':owner+' && newData.exists()'};
const append = {'.write':owner+' && !data.exists() && newData.exists()'};
const index = {'.indexOn':['rev']};
const slots = Array.from({length:20},(_,i)=>'a'+String(i).padStart(2,'0'));
const answers = strict(slots.join(' '),{});
for (const [i,slot] of slots.entries()) {
  const event = "newData.child('eventId').val()";
  const checks = [`${up(4)}.child('eventIds').child(${event}).val() == $batch`,
    ...slots.slice(0,i).map(other=>`${event} != newData.parent().child('${other}/eventId').val()`)];
  answers[slot] = strict('eventId presentationId lang mode sessionKind entityId entityVersion occurredAt schedulerVersion requestRetention effects',{
    eventId:string,presentationId:string,entityId:string,entityVersion:number,occurredAt:number,mode:string,
    lang:validate(language.replaceAll('$lang','newData.val()')),
    sessionKind:validate("newData.val() == 'control' || newData.val() == 'normal'"),
    schedulerVersion:validate('newData.val() == 1'),
    requestRetention:validate('newData.isNumber() && newData.val() >= 0.8 && newData.val() <= 0.97'),
    effects:{...validate('newData.hasChildren()'),$target:strict('rating correct',{
      rating:validate('newData.isNumber() && newData.val() % 1 == 0 && newData.val() >= 1 && newData.val() <= 4'),correct:bool
    },`${up(6)}.child('byTarget').child(${up(2)}.child('lang').val()).child($target).child(${up(2)}.child('eventId').val()).child('slot').val() == '${slot}'`)}
  },checks.join(' && '));
}
const bid = "newData.child('head/batchId').val()";
const current = `newData.child('batches').child(${bid})`;
const ref = `${up(4)}.child('batches').child(newData.child('batchId').val()).child('answers').child(newData.child('slot').val())`;
const learning = {
  ...read,...validate(`${next('head/rev')} && !data.child('batches').child(${bid}).exists() && ${current}.child('rev').val() == newData.child('head/rev').val()`),
  head:{...write,...strict('rev batchId',{rev:number,batchId:string})},
  batches:{...index,$batch:{...append,...strict('rev deviceId answers committedAt',{
    rev:number,deviceId:string,answers,committedAt:number,
    notes:{$note:strict('presentationId occurredAt correct',{presentationId:string,occurredAt:number,correct:bool})}
  },"newData.parent().parent().child('head/batchId').val() == $batch")}},
  eventIds:{$event:{...append,...validate(`newData.val() == ${up(2)}.child('head/batchId').val() && (`+
    slots.map(s=>`${up(2)}.child('batches').child(newData.val()).child('answers/${s}/eventId').val() == $event`).join(' || ')+')')}},
  byTarget:{$lang:{$target:{$event:{...append,...strict('batchId slot',{batchId:string,slot:string},
    `newData.child('batchId').val() == ${up(4)}.child('head/batchId').val() && ${ref}.child('eventId').val() == $event && ${ref}.child('lang').val() == $lang && ${ref}.child('effects').hasChild($target)`)}}}},
  progress:{$lang:{...index,$target:{...write,...strict('rev status due lastReview stability difficulty reps lapses lastEventId aliasRev',{
    rev:number,status:validate("newData.isString() && newData.val().matches(/^(learning|review|relearning|new)$/)"),
    due:number,lastReview:number,stability:validate('newData.isNumber() && newData.val() >= 0'),
    difficulty:validate('newData.isNumber() && newData.val() >= 1 && newData.val() <= 10'),
    reps:number,lapses:number,lastEventId:string,lastSourceId:string,aliasRev:number
  },`${language} && newData.child('rev').val() == ${up(3)}.child('head/rev').val() && ${up(3)}.child('byTarget').child($lang).child(newData.hasChild('lastSourceId') ? newData.child('lastSourceId').val() : $target).hasChild(newData.child('lastEventId').val())`)}}}
};
const versioned = (keys,fields,extra='true')=>({...write,...strict((keys+' version updatedAt').trim(),{...fields,version:number,updatedAt:number},next('version')+' && '+extra)});
const proposed = {lexemes:validate('newData.hasChildren()'),sentences:validate('newData.hasChildren()'),tasks:validate('newData.hasChildren()'),$other:validate(false),...validate('newData.hasChildren()')};
const draftFields = {entityId:string,kind:validate("newData.val() == 'lexemes' || ($lang == 'nl' && newData.val() == 'tasks')"),
  baseVersions:{...validate('newData.hasChildren()'),$type:{$record:number}},origin:string,proposed,previousId:string};
const identifies = "newData.child('proposed').child(newData.child('kind').val()).hasChild(newData.child('entityId').val()) && newData.child('baseVersions').child(newData.child('kind').val()).hasChild(newData.child('entityId').val())";
const users = {$uid:{
  learning,
  exports:{...read,$batch:{...append,...strict('lang mode promptType createdAt items',{
    lang:validate("newData.val() == 'en' || newData.val() == 'nl' || newData.val() == 'fr'"),
    mode:validate("newData.isString() && newData.val().matches(/^(complete|review|generate|remark)$/)"),
    promptType:string,createdAt:number,items:{$ref:strict('kind',{kind:string,id:string,word:string,owner:string,revision:number,
      authorUid:string,submissionId:string,noteVersion:number,unit:string,
      wire:validate("newData.isString() && newData.val().length <= 1048576")})}
  },"newData.child('promptType').val() == newData.child('mode').val()+'.'+newData.child('lang').val()+'.2'")}},
  importResults:{...read,$batch:{$ref:{...append,...strict('operationId appliedAt result resultVersions',{
    operationId:string,appliedAt:number,result:validate("newData.isString() && newData.val().length <= 1048576"),
    resultVersions:{$kind:{$key:number}}
  },"root.child('datasets').child($ds).child('users').child(auth.uid).child('exports').child($batch).child('items').hasChild($ref)")}}},
  flags:{...read,$lang:{$id:versioned('value',{value:bool,merged:{$source:validate('newData.val() == true')}},language)}},
  settings:{...read,$key:versioned('value',{value:validate('newData.isString() && newData.val().length <= 8192')},"$key == 'trainer' || $key == 'columns' || $key == 'palette' || $key == 'seedChoices' || $key == 'legacyImports'")},
  positions:{...read,nl:{$track:versioned('',{started:validate('newData.val() == false'),lessonId:string},
    "($track == 'Mond' || $track == 'Schrif') && (newData.hasChild('lessonId') != newData.hasChild('started')) && (!newData.hasChild('lessonId') || root.child('datasets').child($ds).child('languages/nl/catalog/lessons').child(newData.child('lessonId').val()).child('track').val() == $track)")}},
  drafts:{...read,$lang:{$id:versioned('entityId kind proposed origin baseVersions',draftFields,language+" && newData.child('entityId').val() == $id && "+identifies)}}
}};
const moderatorWrite = {'.write':mod+' && newData.exists()'};
const op = "newData.child('head/operationId').val()";
const change = `newData.child('changes').child(${op})`;
const submission = `newData.parent().child('submissions').child(${change}.child('authorUid').val()).child(${change}.child('submissionId').val())`;
// A moderator's stale decision must not commit while a newer note survives.
// For a decision, the note is always cleared in the same multi-path write.
const cleared=(before,after)=>`(${after}.child('text').val() == '' && ${after}.child('moderatorUid').val() == auth.uid && ${after}.child('version').val() == (${before}.exists() ? ${before}.child('version').val() + 1 : 1))`;
const decisionNote=base=>base+".parent().parent().parent().child('reviewNotes/submission').child($author).child($id)";
const catalog = {
  '.read':live+' && '+language,
  ...validate(`${next('head/rev')} && !data.child('changes').child(${op}).exists() && ${change}.child('rev').val() == newData.child('head/rev').val() && (${change}.child('action').val() != 'publish' || (${submission}.child('status').val() == 'approved' && ${change}.child('paths').child(${submission}.child('kind').val()).hasChild(${submission}.child('entityId').val()) && newData.child(${submission}.child('kind').val()).child(${submission}.child('entityId').val()).child('version').val() == ${submission}.child('baseVersions').child(${submission}.child('kind').val()).child(${submission}.child('entityId').val()).val() + 1 && ${submission}.child('decision/operationId').val() == ${op}))`),
  head:{...moderatorWrite,...strict('rev operationId updatedAt',{rev:number,operationId:string,updatedAt:number})},
  changes:{...index,$op:{'.write':mod+' && !data.exists() && newData.exists()',...strict('rev action paths moderatorUid resultVersions updatedAt origin',{
    rev:number,action:validate("newData.isString() && newData.val().matches(/^(publish|directPublish|archive|restore|merge)$/)"),
    moderatorUid:validate('newData.val() == auth.uid'),updatedAt:number,origin:string,
    resultVersions:{...validate('newData.hasChildren()'),$kind:{$key:validate(
      "($kind == 'lexemes' || $kind == 'tasks' || $kind == 'sentences') && newData.isNumber() && newData.val() == "+up(5)+".child($kind).child($key).child('version').val() && "+up(3)+".child('paths').child($kind).hasChild($key)")}},
    authorUid:string,submissionId:string,paths:{$kind:{$key:validate('newData.val() == true')},...validate('newData.hasChildren()')}
  },"newData.parent().parent().child('head/operationId').val() == $op && (newData.child('action').val() == 'publish' ? newData.hasChildren(['authorUid','submissionId']) : !newData.hasChild('submissionId') && newData.child('authorUid').val() == auth.uid)")}},
  aliases:{$kind:{$key:{'.write':mod+' && !data.exists() && newData.exists()',...strict('kind toId rev',{kind:string,toId:string,rev:number},
    "($kind == 'lexemes' || $kind == 'tasks' || $kind == 'targets') && newData.parent().parent().parent().child('changes').child(newData.parent().parent().parent().child('head/operationId').val()).child('action').val() == 'merge' && newData.child('kind').val() == $kind && newData.child('toId').val() != $key && !newData.parent().hasChild(newData.child('toId').val()) && newData.child('rev').val() == newData.parent().parent().parent().child('head/rev').val()")}}}
};
const text = validate('newData.isString() && newData.val().length <= 8192');
const list = {...validate("newData.hasChild('0')"),$index:string};
const noPrivate = validate("!newData.hasChild('fsrs') && !newData.hasChild('flagged') && !newData.hasChild('settings') && !newData.hasChild('progress')");
const stage = strict('prompt',{prompt:text,answers:list,sentenceId:string,hint:text,instruction:text,explanation:text,grammar:noPrivate,links:noPrivate,targets:noPrivate},
  "newData.hasChild('answers') || newData.hasChild('sentenceId')");
const lesson = validate("newData.isString() && root.child('datasets').child($ds).child('languages/nl/catalog/lessons').hasChild(newData.val())");
const outsideCourse=validate("$lang == 'nl' && newData.val() == true");
const formInfo=strict('text',{text,base:text,slot:text,number:text,formId:string});
const schema = {
  lexemes:{
    kind:string,lemmaFormId:string,category:text,vocab:bool,
    grammar:strict('pos',{pos:string,irregular:bool,slots:{$slot:list},auxiliary:list,hasPerfectum:bool,separablePrefix:text,conjugation:noPrivate,distractors:noPrivate}),
    forms:{$form:strict('text',{text:string,senseId:string,lessonId:lesson})},
    senses:{$sense:strict('ru',{ru:list,outsideCourse,lessonId:lesson,cue:text,lesson:text,source:text}, "($lang != 'nl' || newData.hasChild('lessonId') != newData.hasChild('outsideCourse'))")},
    groups:{$group:strict('code slots',{code:string,slots:list,grouped:bool})},
    examples:{$example:strict('sentenceId order',{sentenceId:string,senseId:string,order:number,lessonId:lesson,slot:text,person:text,pronoun:text,tense:text,
      hasError:bool,brokenExample:bool,isError:bool,error:noPrivate,auxiliary:noPrivate})},
    display:{emoji:text,emojiBySense:{$sense:text},$other:validate(false)},classification:noPrivate,relations:noPrivate,translationPairs:noPrivate
  },
  sentences:{text,ru:text,originalNl:text,form:formInfo,
    targets:{$group:strict('lexemeId senseId',{lexemeId:string,senseId:string,form:formInfo},"$group.matches(/^[1-9][0-9]*$/)")},
    context:strict('sourceField',{sourceField:string}),links:noPrivate},
  tasks:{lessonId:validate("newData.val() == 'basic' || "+lesson['.validate']),topic:text,source:text,order:number,
    stages:{...validate('newData.hasChildren()'),build:stage,write:stage,rule:stage,$other:validate(false)}}
};
for (const [kind,fields] of Object.entries({lexemes:'kind forms senses grammar lemmaFormId',sentences:'text',tasks:'stages lessonId order'})) {
  const cat = up(2), log = `${cat}.child('changes').child(${cat}.child('head/operationId').val())`;
  const action=log+".child('action').val()";
  const transition=`(${action} == 'merge' || (${action} == 'archive' ? data.child('state').val() == 'active' && newData.child('state').val() == 'archived' : newData.child('state').val() == 'active' && (${action} == 'restore' ? data.child('state').val() == 'archived' : !data.exists() || data.child('state').val() == 'active')))`;
  const source=`${cat}.parent().child('submissions').child(${log}.child('authorUid').val()).child(${log}.child('submissionId').val())`;
  const submitted=`(${action} != 'publish' || (${source}.child('proposed/${kind}').hasChild($id) && ${source}.child('baseVersions/${kind}').child($id).val() == newData.child('version').val() - 1))`;
  const previousNote="data.parent().parent().parent().child('reviewNotes/catalog/"+kind+"').child($id)";
  const nextNote="newData.parent().parent().parent().child('reviewNotes/catalog/"+kind+"').child($id)";
  const guardNote=`(${action} != 'directPublish' || !${previousNote}.exists() || ${cleared(previousNote,nextNote)})`;
  const markup="($lang == 'nl' ? newData.child('markup').val() == 'NL-2' : ($lang == 'en' ? newData.child('markup').val() == 'EN-2' : !newData.hasChild('markup')))";
  schema[kind].markup=string;
  proposed[kind]={...validate('newData.hasChildren()'),$record:strict(fields,schema[kind],markup)};
  catalog[kind] = {$id:{...moderatorWrite,...strict(fields+' version authorUid updatedAt state',{
    version:number,authorUid:string,updatedAt:number,state:validate("newData.val() == 'active' || newData.val() == 'archived'"),
    ...schema[kind]
  },`${markup} && ${guardNote} && ${log}.child('resultVersions/${kind}').child($id).val() == newData.child('version').val() && ${next('version')} && ${transition} && ${submitted} && ${log}.child('paths/${kind}').hasChild($id) && (data.exists() ? newData.child('authorUid').val() == data.child('authorUid').val() : ((${action} == 'publish' || ${action} == 'directPublish') && newData.child('authorUid').val() == ${log}.child('authorUid').val()))`)}};
}
// Only private drafts can defer a lesson. Submissions and the shared catalog stay strict.
const privateProposal = structuredClone(proposed);
const privateSense = privateProposal.lexemes.$record.senses.$sense;
privateSense.lessonPending = validate("$lang == 'nl' && newData.val() == true");
privateSense['.validate'] = required('ru')+" && ($lang != 'nl' || (newData.hasChild('lessonId') != newData.hasChild('outsideCourse') && !newData.hasChild('lessonPending')) || (!newData.hasChild('lessonId') && !newData.hasChild('outsideCourse') && newData.hasChild('lessonPending')))";
users.$uid.drafts.$lang.$id.proposed = privateProposal;
// Set once during the maintenance migration. A normal edit drops this flag.
users.$uid.drafts.$lang.$id.privatePractice = validate('data.val() == true && newData.val() == true');
const pending = "data.child('status').val() == 'pending'";
const decision = `${mod} && newData.parent().child('status').val() != 'pending' && data.parent().child('status').val() == 'pending' && newData.exists()`;
const submissions = {'.read':mod,$author:{'.read':live+' && '+language+' && auth.uid == $author',$id:{
  '.write':live+' && '+language+" && auth.uid == $author && !data.exists() && newData.child('status').val() == 'pending' && !newData.hasChild('decision')",
  ...strict('status authorUid createdAt entityId kind origin proposed baseVersions draftVersion',{
    ...draftFields,authorUid:string,authorName:validate("newData.isString() && newData.val().length > 0 && newData.val() == root.child('members').child($author).child('displayName').val()"),createdAt:number,draftVersion:number,
    status:{'.write':decision,...validate("newData.isString() && newData.val().matches(/^(pending|approved|changes|rejected|duplicate)$/)")},
    decision:{'.write':decision,...strict('moderatorUid decidedAt operationId status',{moderatorUid:string,decidedAt:number,operationId:string,status:string,comment:string,mapping:validate('newData.hasChildren()')},
      "newData.child('moderatorUid').val() == auth.uid && newData.child('status').val() == newData.parent().child('status').val() && (newData.child('status').val() == 'approved' || (newData.child('status').val() == 'duplicate' ? newData.hasChild('mapping/toId') && newData.hasChild('mapping/targets') : newData.hasChild('comment')))")}
  },`${identifies} && newData.child('authorUid').val() == $author && (!data.exists() || (${pending} && ${cleared(decisionNote('data'),decisionNote('newData'))} && newData.hasChild('decision') && (newData.child('status').val() != 'approved' || (${up(3)}.child('catalog/head/operationId').val() == newData.child('decision/operationId').val() && ${up(3)}.child('catalog/changes').child(newData.child('decision/operationId').val()).child('submissionId').val() == $id && ${up(3)}.child('catalog/changes').child(newData.child('decision/operationId').val()).child('authorUid').val() == $author))))`)
}}};
const note={...moderatorWrite,...strict('text version moderatorUid updatedAt',{text,version:number,moderatorUid:string,updatedAt:number},
  next('version')+" && newData.child('moderatorUid').val() == auth.uid")};
const reviewNotes={'.read':mod,submission:{$author:{$id:note}},catalog:{lexemes:{$id:note},tasks:{$id:note},sentences:{$id:note}}};
const rules = {'.read':false,'.write':false,control:{'.read':active},members:{$uid:{'.read':'auth != null && auth.uid == $uid'}},
  datasets:{$ds:{meta:{'.read':live},users,languages:{$lang:{catalog,submissions,reviewNotes,initialReview:{'.read':mod}}}}}};
writeFileSync('database.rules.json',JSON.stringify({rules},null,2)+'\n');
