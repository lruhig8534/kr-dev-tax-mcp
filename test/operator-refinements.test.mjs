import test from 'node:test';
import assert from 'node:assert/strict';
import {runPath, PATHS, Q, ictx} from './interview-helpers.mjs';
import {R3P, runR} from './persona3-cases.mjs';
import {FORBIDDEN, stripAllowed} from './helpers.mjs';
import {TREE, resolveState} from '../src/interview/index.js';
import {plan} from '../src/interview/flow.js';
import {selectConsultTraps} from '../src/interview/report.js';
import {buildConsultContent} from '../src/interview/consult.js';
import {OPERATOR_HEADER} from '../src/consult.js';

// 운영 재현 조건. 지정하지 않은 질문은 「잘 모르겠어요」로 답한다.
export const OPERATING_ANSWERS = {
  G1:{situation:'pre_undecided'}, G2:{origin:'new'}, G3:{start_date:'2026-12-14'},
  G4:{sido:'서울특별시',sigungu:'강남구'}, A1:{age:45}, A2:{industry:'game_dev_supply'},
  A5:{revenue_y1:null,revenue_y2:null}
};
export const operatingReport = (over={}) => runPath(q => ({...OPERATING_ANSWERS,...over})[q.question_id] ?? Object.fromEntries(q.fields.map(f => [f.name, f.enum ? (f.required===false ? f.enum[0] : 'unknown') : f.type==='boolean' ? false : null]))).report;
export const mail = r => buildConsultContent(r,plan(TREE,resolveState({state:r.state},ictx).state,ictx).vars,'',ictx.rules);
const strict = s => s.split(/(?<=[다요]\.|\)\.)\s+/).filter(Boolean);
const synthetic = ids => ids.map(id => ({id,title:TREE.traps[id].title}));

test('상담 첫 줄은 접수 사실 한 문장만 남긴다',()=>{
 assert.equal(OPERATOR_HEADER,'이용자가 진단을 마치고 상담을 신청했습니다.');
 const c=mail(operatingReport());
 assert.equal(c.split('\n')[0],OPERATOR_HEADER);
 assert.ok(!c.includes('연락처는 위'));
});
test('미정·서울·게임·비청년·매출 모름의 같은 감면 결과는 진단서와 메일에 한 번만 쓴다',()=>{
 const r=operatingReport(),c=mail(r);
 const expected=TREE.report.undecided_same_reduction.replace('{result}','수입금액 104,000,000원 이하인 해에만 50%');
 for(const text of [r.report.conclusion,r.report_markdown,c]){
  assert.ok(text.includes(expected));
  assert.ok(!text.includes('개인사업자로 시작하면'));
  assert.ok(!text.includes('법인으로 시작하면'));
 }
 assert.equal((r.report.conclusion.match(/수입금액 104,000,000원 이하인 해에만 50%/g)||[]).length,1);
 assert.ok(strict(r.report.conclusion).length<=3);
});
test('개인과 법인 결과가 다르면 기존 두 형태 비교를 유지한다',()=>{
 const r=operatingReport({A1:{age:29},A3:{largest_shareholder:'no'}});
 for(const s of [r.report.conclusion,r.report_markdown,mail(r)]){
  assert.ok(s.includes('개인사업자로 시작하면 50%'),s);
  assert.ok(s.includes('법인으로 시작하면 수입금액 104,000,000원 이하인 해에만 50%'),s);
  assert.ok(!s.includes('어느 쪽으로 시작해도'));
 }
});
test('상담은 최대 세 함정이며 일반 안내보다 답변 발생 함정을 우선한다',()=>{
 const r=operatingReport();
 assert.equal(r.report.traps.length,6);
 assert.deepEqual(r.report.consult_traps.map(t=>t.id),['T-01','T-22','T-03']);
 const line=mail(r).split('\n').find(s=>s.startsWith('- 핵심 함정:'));
 assert.equal(line.split(' / ').length,3);
 for(const id of TREE.report.consult_traps.general_ids)assert.ok(!line.includes(TREE.traps[id].title));
});
test('① 핵심 함정은 일반 안내 여부·기존 중요도와 무관하게 첫째로 온다',()=>{
 const xs=synthetic(['T-23','T-06','T-22','T-03','T-10']);
 assert.deepEqual(selectConsultTraps(TREE,xs,'T-10').map(t=>t.id),['T-10','T-22','T-03']);
 assert.deepEqual(selectConsultTraps(TREE,xs,'T-23').map(t=>t.id),['T-23','T-22','T-03']);
 assert.deepEqual(xs.map(t=>t.id),['T-23','T-06','T-22','T-03','T-10']);
});
test('함정이 없거나 세 개 미만이면 개수를 늘리거나 중복하지 않는다',()=>{
 assert.deepEqual(selectConsultTraps(TREE,[],null),[]);
 assert.deepEqual(selectConsultTraps(TREE,synthetic(['T-23','T-10']),null).map(t=>t.id),['T-10','T-23']);
});
test('①에 실제로 오른 원화 정산·원천징수 핵심은 ④에서 잘려도 메일 첫째로 보존한다',()=>{
 const pg=runR('R3').report;
 const withholding=runPath(q=>({...R3P.R4,C2a:{withholding_done:'partly'}})[q.question_id] ?? Object.fromEntries(q.fields.map(f=>[f.name,f.enum?(f.required===false?f.enum[0]:'unknown'):f.type==='boolean'?false:null]))).report;
 for(const [r,id] of [[pg,'T-10'],[withholding,'T-18a']]){
  assert.equal(r.report.key_trap_id,id);
  assert.equal(r.report.consult_traps[0].id,id);
  assert.ok(mail(r).includes('- 핵심 함정: '+r.report.consult_traps[0].title));
 }
 const all=synthetic(['T-01','T-23','T-22','T-06','T-03','T-07','T-10']);
 assert.ok(!all.slice(0,TREE.report.max_traps).some(t=>t.id==='T-10'));
 assert.equal(selectConsultTraps(TREE,all,'T-10')[0].id,'T-10','④의 6개 제한과 독립적으로 선택');
});
test('대표 경로의 ① 세 문장·상담 세 함정·새 문구 금지어 검사를 유지한다',()=>{
 const reps=[operatingReport(),...Object.values(PATHS).map(a=>runPath(a).report),...Object.values(Q).map(a=>runPath(a).report),...Object.keys(R3P).map(k=>runR(k,k==='R5'?'conversion':'all').report)];
 for(const r of reps){
  assert.ok(strict(r.report.conclusion).length<=3,r.report.conclusion);
  assert.ok(r.report.consult_traps.length<=TREE.report.consult_traps.max);
  if(r.report.key_trap_id)assert.equal(r.report.consult_traps[0].id,r.report.key_trap_id);
  for(const s of [r.report_markdown,mail(r)]){
   for(const word of FORBIDDEN) assert.ok(!stripAllowed(s).toLowerCase().includes(word.toLowerCase()),word);
  }
 }
 for(const word of FORBIDDEN) assert.ok(!JSON.stringify([TREE.report.undecided_same_reduction,OPERATOR_HEADER]).toLowerCase().includes(word.toLowerCase()));
});
