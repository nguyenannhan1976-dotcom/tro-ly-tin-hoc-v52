/** Offline logic regression suite. Does not connect to AI, Firestore, Sheets or real student data.
 * Run: node --test tests/regression-v5.mjs (Node 24+).
 * XLSX is stubbed because no workbook operation is exercised.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {registerHooks, stripTypeScriptTypes} from 'node:module';
import {fileURLToPath} from 'node:url';
registerHooks({
  resolve(s,c,next) {
    if(s==='xlsx') return {url:'data:text/javascript,export%20const%20utils%3D%7B%7D',shortCircuit:true};
    if(s.startsWith('.')&&c.parentURL?.startsWith('file:')) {
      const url=new URL(s,c.parentURL);
      if(!existsSync(fileURLToPath(url)) || s.endsWith('/types') || fileURLToPath(url).endsWith('/types')) {
        for(const suffix of ['.ts','/index.ts']) {
          const candidate=new URL(url.href+suffix);
          if(existsSync(fileURLToPath(candidate))) return next(candidate.href,c);
        }
      }
    }
    return next(s,c);
  },
  load(url,c,next) {
    if(url.endsWith('.ts')) {
      // Existing V4 modules use TS-elided type imports; emulate this for native Node.
      const source=readFileSync(fileURLToPath(url),'utf8')
        .replace(/import\s*\{([^}]+)\}\s*from\s*(['"])(?:\.\.\/)+types\2;/g, m=>m.replace('import','import type'));
      return {format:'module',source:stripTypeScriptTypes(source),shortCircuit:true};
    }
    return next(url,c);
  }
});
const {gradeWorksheetSubmission:grade, calculateWorksheetProgress:progress, buildWorksheetQuestionSnapshots:snapshots}=await import('../src/utils/submissionGrader.ts');
const {analyzeWorksheetSubmission:analyze}=await import('../src/utils/assessmentAnalytics.ts');
const {getSchoolYear}=await import('../src/utils/schoolYear.ts');
const {normalizeMatchingPairs}=await import('../src/services/worksheetValidator.ts');
const {renderWorksheetPrintHtml,renderWorksheetWordHtml}=await import('../src/components/modules/worksheetRenderers.ts');
const {buildWorksheetFromLibraryItems:buildWorksheet, buildGameFromLibraryItems:buildGame,validateLibraryItem}=await import('../src/utils/libraryCodec.ts');
const exercise=(id,type,data={})=>({id,type,title:'Câu '+id,instruction:'Chọn đáp án',content:'Kiến thức kiểm thử '+id,questionText:'Kiến thức kiểm thử '+id,answerAreaLines:1,...data});
const exs=[
  exercise('1','multiple_choice',{options:['Một','Hai','Ba','Bốn'],correctOption:'B',teacherAnswerKey:'B'}),
  exercise('2','multiple_choice',{options:['Không tạo hiệu ứng','Chèn hình','Chọn Transitions','In phiếu'],correctOption:'C',teacherAnswerKey:'C. Chọn Transitions để thiết lập hiệu ứng chuyển trang.'}),
  exercise('3','multiple_choice',{options:['Một','Hai','Ba','Bốn'],correctOption:'C'}),
  exercise('4','multiple_choice',{options:['Chèn trang','Xóa trang','In','Lưu'],correctOption:'A',explanation:'Chèn trang tạo thêm trang chiếu mới.'}),
  exercise('5','true_false',{isTrueStatement:true,teacherAnswerKey:'Đúng'}),
  exercise('6','true_false',{isTrueStatement:true,teacherAnswerKey:'Đúng. Hiệu ứng chuyển trang xuất hiện giữa hai trang chiếu.'}),
];
const ws={id:'test-ws',grade:'Lớp 5',lessonTitle:'Kiểm thử',schoolName:'Trường TEST',studentType:'Phiếu củng cố',exercises:exs,createdAt:'2026-12-22T09:00:00+07:00'};
const answers={mc:{1:'B',2:'A',3:'C',4:'B',5:'Đúng',6:'Sai'}};
const outcome=grade(ws,answers);
const sub={id:'fake',worksheetId:ws.id,grade:ws.grade,studentName:'TEST',className:'5/TEST',computerNumber:'TEST',submittedAt:'2026-12-22',answers:outcome.answers,exerciseScores:outcome.exerciseScores,detailedResults:outcome.detailedResults,questionSnapshots:snapshots(ws)};
test('6 responses including Đúng/Sai: progress 100%, 3/6 correct, 5/10',()=>{assert.equal(progress(ws,answers),100);assert.equal(outcome.score,5);assert.equal(outcome.correctCount,3);assert.equal(outcome.incorrectCount,3);assert.equal(outcome.unansweredCount,0)});
test('empty=0%; one of 6=17%; false/Sai counts as answer',()=>{assert.equal(progress(ws,{}),0);assert.equal(progress(ws,{mc:{6:'Sai'}}),17)});
test('matching, blanks, practice and ordering response progress follows grader',()=>{
 const x={lessonTitle:'Test',exercises:[exercise('m','matching',{matchingPairs:[['a','1'],['b','2']]}),exercise('f','fill_in_blank',{fillAnswers:['x','y']}),exercise('p','practice_task',{practiceSteps:['mở'] }),exercise('o','ordering',{orderingItems:['a','b']})]};
 assert.equal(progress(x,{matching:{m:{0:0}},fib:{f:{0:'x'}},practiceChecks:{p:[0]},text:{o:'2 - 1'}}),100);
 assert.equal(progress(x,{fib:{f:{0:'   '}}}),0);
});
test('teacher detail uses actual choice texts, key and source explanation',()=>{
 const q=analyze(sub);
 assert.equal(q[1].studentAnswer,'A. Không tạo hiệu ứng');
 assert.equal(q[1].correctAnswer,'C. Chọn Transitions');
 assert.match(q[1].teacherCoaching,/Chọn Transitions để thiết lập/);
 assert.match(q[3].explanation,/Chèn trang tạo thêm trang/);
 assert.match(q[5].teacherCoaching,/xuất hiện giữa hai trang chiếu/);
 assert.equal(q[5].status,'incorrect');
});
test('historical snapshot not overwritten by changed current question',()=>{
 const changed=exs.map(x=>({...x,explanation:'ĐÃ CHỈNH SỬA',correctOption:'D'}));
 const q=analyze(sub,changed);
 assert.match(q[1].explanation,/Transitions/);assert.doesNotMatch(q[1].explanation,/ĐÃ CHỈNH SỬA/);
 assert.equal(q[1].correctAnswer,'C. Chọn Transitions');
});
test('missing explanations clearly reported, no invented source',()=>{
 const q=analyze(sub); assert.match(q[0].explanation,/chưa có lời giải chi tiết/);
});
test('year September boundary in Vietnam and preserved older year',()=>{
 assert.equal(getSchoolYear('2026-08-31T16:59:59Z'),'2025 - 2026');
 assert.equal(getSchoolYear('2026-08-31T17:00:00Z'),'2026 - 2027');
 assert.equal(getSchoolYear('2027-03-15'),'2026 - 2027');
 assert.equal(getSchoolYear('bad',null,new Date('2026-12-22')),'2026 - 2027');
 assert.equal(getSchoolYear('2026-12-22','2024-2025'),'2024 - 2025');
});
test('print and Word header are dated by worksheet creation',()=>{
 assert.match(renderWorksheetPrintHtml(ws),/Năm học 2026 - 2027/);
 assert.match(renderWorksheetWordHtml(ws),/Năm học 2026 - 2027/);
 assert.match(renderWorksheetPrintHtml({...ws,createdAt:'2025-10-01'}),/Năm học 2025 - 2026/);
});
const scope={grade:'Lớp 5',lessonTitle:'Kiểm thử',sourceMaterialId:'mat-test',analysisVersion:'v2'};
const matching={...scope,...exercise('m','matching',{matchingPairs:[['Transitions','Chuyển trang'],['Animations','Hoạt ảnh']]}),reviewStatus:'approved',isApproved:true};
test('matching tuples and legacy object pairs round-trip; no conversion to MCQ',()=>{
 const pairs=normalizeMatchingPairs([{leftText:'Transitions',rightText:'Chuyển trang'},{leftText:'Animations',rightText:'Hoạt ảnh'}]);
 assert.deepEqual(pairs,matching.matchingPairs);
 const result=validateLibraryItem('worksheetExercises',{...matching,matchingPairs:pairs});
 assert(result.ok);assert.equal(result.normalized.type,'matching');assert.deepEqual(result.normalized.matchingPairs,pairs);
 assert.equal(result.normalized.sourceMaterialId,'mat-test');
 assert(!validateLibraryItem('worksheetExercises',{...matching,matchingPairs:[pairs[0]]}).ok);
});
test('bank rejects inconsistent approval flags; does not promote edited draft',()=>{
 const r=validateLibraryItem('worksheetExercises',{...matching,reviewStatus:'draft',isApproved:true});
 assert(r.ok);assert.equal(r.normalized.reviewStatus,'draft');assert.equal(r.normalized.isApproved,false);
});
test('approved matching worksheet uses bank, zero AI; filters out draft and wrong version',()=>{
 const params={...scope,schoolName:'TEST',studentType:'Phiếu củng cố',requestedCount:1};
 assert.equal(buildWorksheet({...params,pool:[matching]}).worksheet.exercises[0].type,'matching');
 assert(!buildWorksheet({...params,pool:[{...matching,reviewStatus:'draft',isApproved:false}]}).ok);
 assert(!buildWorksheet({...params,pool:[{...matching,analysisVersion:'v1'}]}).ok);
});
test('game bank generation still works for approved questions',()=>{
 const q={...scope,id:'g',question:'Câu kiểm thử',options:['a','b','c','d'],correctAnswerIndex:1,reviewStatus:'approved',isApproved:true};
 assert(buildGame({...scope,gameType:'speed_quiz',difficulty:'Vừa',requestedCount:1,pool:[q]}).ok);
 assert(!buildGame({...scope,gameType:'speed_quiz',difficulty:'Vừa',requestedCount:1,pool:[{...q,reviewStatus:'draft',isApproved:false}]}).ok);
});
// Exercise actual production merge function without importing Firebase/auth, using only pure helper section.
const cloud=readFileSync(new URL('../src/services/firestoreSyncService.ts',import.meta.url),'utf8');
const start=cloud.indexOf('export function isQuestionBankItemTeacherEdited');
const end=cloud.indexOf('function mergeQbItemsPreservingApproved',start);
const pure=cloud.slice(start,end);
const merge=Function(stripTypeScriptTypes('function parseIsoTimestampMs(v: unknown): number { const n=Date.parse(String(v||"")); return Number.isFinite(n)?n:0; }\n'+pure.replaceAll('export function','function'))+'\nreturn mergeQuestionBankItemSafe')();
test('new edited draft stays draft when merged against stale approval in either direction',()=>{
 const old={...matching,editedByTeacher:true,teacherEditedAt:'2026-12-22T12:00:00Z',updatedAt:'2026-12-22T12:00:00Z'};
 const newer={...old,reviewStatus:'draft',isApproved:false,teacherEditedAt:'2026-12-22T12:01:00Z',updatedAt:'2026-12-22T12:01:00Z'};
 for(const x of [merge(old,newer),merge(newer,old)]){assert.equal(x.reviewStatus,'draft');assert.equal(x.isApproved,false)}
 const approved={...newer,reviewStatus:'approved',isApproved:true,teacherEditedAt:'2026-12-22T12:02:00Z',updatedAt:'2026-12-22T12:02:00Z'};
 assert.equal(merge(newer,approved).reviewStatus,'approved');
 assert.equal(merge(approved,newer).reviewStatus,'approved');
});
test('failed cloud pre-read returns before write (static source check)',()=>{
 const section=cloud.slice(cloud.indexOf('export async function saveQuestionBankEntryToCloudStrict'),cloud.indexOf('const shards = shardQuestionBankItemsByCountAndBytes',cloud.indexOf('export async function saveQuestionBankEntryToCloudStrict')));
 assert.match(section,/Never write a possibly incomplete bank[\s\S]+return \{ ok: false, savedShards: 0/);
});
const cloudSection=cloud.slice(cloud.indexOf('async function listOwnWorksheetIdsForSubmissions'),cloud.indexOf('export async function fetchAllSubmissionsFromCloud()'));
const firestoreMock=(fail=false)=>{
 const reads=[];
 const doc=(id,value)=>({id,data:()=>value});
 const rows={alpha:[doc('s1',{worksheetId:'alpha',submittedAt:'2026-12-21'})],beta:[doc('s2',{worksheetId:'beta',submittedAt:'2026-12-22'})]};
 const collection=(db,...parts)=>parts.join('/');
 const query=(path,...criteria)=>({path,criteria});
 const where=(...args)=>args;
 const getDocsFromServer=async p=>{
   reads.push(p);
   if(p.path==='worksheets'){assert.deepEqual(p.criteria,[['ownerUid','==','teacher']]);return {docs:[{id:'alpha'},{id:'beta'}]}}
   const id=p.split('/')[1];if(fail&&id==='beta')throw new Error('permission-denied');
   return {docs:rows[id]};
 };
 const listeners=[];
 const onSnapshot=(path,onData,onError)=>{listeners.push({path,onData,onError});return ()=>{}};
 const code=stripTypeScriptTypes(cloudSection.replaceAll('export async function','async function').replaceAll('export function','function'));
 const funcs=Function('auth','db','collection','query','where','getDocsFromServer','decodeFromFirestore','onSnapshot',code+'\nreturn {fetchAllSubmissionsFromCloudStrict,subscribeAllSubmissionsFromCloud}'); 
 return {reads,listeners,rows,...funcs({currentUser:{uid:'teacher'}},{},collection,query,where,getDocsFromServer,x=>x,onSnapshot)};
};
test('per-worksheet Firestore fallback reads only owner worksheets, sorts all records',async()=>{
 const m=firestoreMock();
 const rows=await m.fetchAllSubmissionsFromCloudStrict();
 assert.deepEqual(rows.map(x=>x.id),['s2','s1']);
 assert.deepEqual(m.reads.slice(1),['worksheets/alpha/submissions','worksheets/beta/submissions']);
});
test('permission failure does not return an empty successful result',async()=>{
 const m=firestoreMock(true);await assert.rejects(m.fetchAllSubmissionsFromCloudStrict(),/permission-denied/);
});
test('live read waits for all own worksheet snapshots and does not write',async()=>{
 const m=firestoreMock();let result;const stop=m.subscribeAllSubmissionsFromCloud(x=>{result=x});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(m.listeners.length,2);
 m.listeners[0].onData({docs:m.rows.alpha});
 assert.equal(result,undefined);
 m.listeners[1].onData({docs:m.rows.beta});
 assert.equal(result.length,2);stop();
});
test('Firestore reordered map preserves saved question indices',()=>{
 const reverse=Object.fromEntries(Object.entries(sub.questionSnapshots).reverse());
 const result=analyze({...sub,questionSnapshots:reverse});
 assert.deepEqual(result.map(q=>q.id),['1','2','3','4','5','6']);
 assert.deepEqual(result.filter(q=>q.status==='incorrect').map(q=>q.index),[2,4,6]);
});
test('legacy snapshots restore order from same exact worksheet IDs',()=>{
 const reversed=Object.fromEntries(Object.entries(sub.questionSnapshots).reverse().map(([id,q])=>{const {orderIndex,...legacy}=q;return [id,legacy]}));
 const result=analyze({...sub,questionSnapshots:reversed},exs);
 assert.deepEqual(result.map(q=>q.id),['1','2','3','4','5','6']);
 assert.deepEqual(result.filter(q=>q.status==='incorrect').map(q=>q.index),[2,4,6]);
});
