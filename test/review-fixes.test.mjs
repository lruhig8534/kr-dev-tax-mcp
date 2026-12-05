import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, NOW, FORBIDDEN, stripAllowed } from './helpers.mjs';
import { Q, runPath, ictx, startInterview, answerInterview } from './interview-helpers.mjs';
import { runR } from './persona3-cases.mjs';
import { feeBlock } from '../src/interview/fees.js';
import { TREE } from '../src/interview/index.js';
import { firstFiling } from '../src/interview/filing.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { postConsult, sendConsult, _resetCalcSubmitted } from '../src/consult.js';
const consent = { contact:'dev@example.com', consent:true, consentTransfer:true, consent_quote:'두 동의에 각각 동의합니다.' };
const response = body => ({ ok:true, status:200, json:async()=>body });
const success = { jsonrpc:'2.0', id:1, result:{ content:[{type:'text',text:JSON.stringify({id:'0b1c2d3e-0006-4a5b-8c6d-7e8f90a1b2c3',message:'상담 신청을 접수했습니다.'})}] } };
const done = () => runPath(Q.Q2).report.state;
const ctx = fetchImpl => ({rules, now:NOW, env:{}, fetchImpl});
const action = r => r.report.actions.find(a => a.id.startsWith('ACT-FIRST-FILING'))?.text;

test('1. 운영 중 현재 계약분 월 기장료는 매출 답 유무와 관계없이 구간을 확정하지 않는다',()=>{
  for(const entity of ['run_ind','run_corp']) for(const revenue_y1 of [undefined,0,400000000]) {
    const f=feeBlock(TREE,rules,{situation:entity,stage:'run',start_date:'2025-01-01',revenue_y1},null,2026);
    assert.equal(f.monthly,null);
    assert.match(f.monthly_line,/지금 계약하시면.*직전 사업연도 매출/);
    assert.equal(f.next_year?.revenue,revenue_y1);
  }
});
test('2. 첫해 내년 구간은 revenue_y1만 사용하며 revenue_y2 변경에 영향받지 않는다',()=>{
  const fees = revenue_y2 => feeBlock(TREE,rules,{situation:'pre_corp',stage:'pre',start_date:'2026-12-21',revenue_y1:0,revenue_y2},null,2026);
  assert.deepEqual(fees(200000000),fees(900000000));
  assert.equal(fees(0).next_year.amount,150000);
});
test('3. 결산월별 첫 사업연도와 법인세 신고 기한(연도 넘김·윤년·주말)',()=>{
  for(const [start,month,end,due] of [['2026-08-10',6,'2027-06-30','2027-09-30'],['2026-02-10',2,'2026-02-28','2026-06-01'],['2027-12-10',2,'2028-02-29','2028-05-31']]){
    const f=firstFiling('corporation',start,'2026-01-01',{fiscal_year_end_month:month});
    assert.equal(f.fy_end,end); assert.equal(f.corp.date,due);
  }
});
test('3. 결산월 prefill은 질문을 늘리지 않고 실제 진단서 기한에 반영한다',()=>{
  const prefill=[{question_id:'G3',answer:{start_date:'2026-12-21',fiscal_year_end_month:6},user_quote:'12월 21일 설립하고 6월 결산입니다.'}];
  const r=runPath(Q.Q5,'all',{prefill}).report;
  assert.match(action(r),/2027-06-30.*2027-09-30/);
  assert.ok(!action(r).includes('12월 결산 법인 기준'));
  assert.match(action(runPath(Q.Q5).report),/12월 결산 법인 기준이며/);
});
test('3. 결산월 prefill 입력 범위 검증과 기존 G3 질문 유지',()=>{
  for(const month of [0,13,1.5]) {
    const r=startInterview({prefill:[{question_id:'G3',answer:{start_date:'2026-12-21',fiscal_year_end_month:month},user_quote:'결산월입니다.'}]},ictx);
    assert.ok(JSON.stringify(r.prefill_result).includes('받지 못했습니다'));
  }
  const s=startInterview({},ictx);
  // 새 질문이나 과세유형 필드는 추가하지 않았다.
  assert.equal(TREE.questions.G3.fields.length,1);
  assert.ok(!Object.values(TREE.questions).some(q => q.fields?.some(f => f.name==='tax_type')));
});
test('4. 개인 상반기 개업은 일반과세 7월, 간이과세 다음 1월 확정신고를 함께 안내',()=>{
  const f=firstFiling('individual','2026-03-02','2026-03-02');
  assert.equal(f.vat.date,'2026-07-27'); assert.equal(f.simple.date,'2027-01-25');
  const r=runPath({...Q.Q4,G3:{start_date:'2026-03-02'}}).report;
  assert.match(action(r),/간이과세자라면 첫 부가가치세 확정신고 기한은 2027-01-25입니다/);
});
test('5. 사전등록 신청일로 일반·간이 과세기간을 계산하되 소득세는 개업연도 기준',()=>{
  const f=firstFiling('individual','2027-03-02','2026-12-01',{apply_date:'2026-12-10'});
  assert.equal(f.S,'2026-12-10'); assert.equal(f.vat.date,'2027-01-25');
  assert.equal(f.simple.date,'2027-01-25'); assert.equal(f.income.date,'2028-05-31');
  const later=firstFiling('individual','2027-03-02','2026-12-01',{apply_date:'2027-04-01'});
  assert.equal(later.S,'2027-03-02');
});
test('5. 신청일 prefill 진단서와 법인 예정신고에 같은 기산일 반영',()=>{
  const r=runPath(Q.Q5,'all',{prefill:[{question_id:'G3',answer:{start_date:'2026-12-21',apply_date:'2026-06-01'},user_quote:'6월 1일 등록 신청했고 12월 21일 설립 예정입니다.'}]}).report;
  // 0.1.2: 신청일을 받아 반영했으면 「기한이 달라질 수 있습니다」를 붙이지 않는다.
  assert.ok(!action(r).includes('기한이 달라질 수 있습니다'));
  const c=firstFiling('corporation','2027-08-03','2027-01-01',{apply_date:'2027-03-01'});
  assert.equal(c.S,'2027-03-01'); assert.equal(c.P,'2027-03-31'); assert.equal(c.pvat.date,'2027-04-26');
});
test('6. Promise.all 동시 전송은 한 번만 호출하고 두 번째는 이미 전송 중',async()=>{
  _resetSubmitted(); let calls=0,release;
  const gate=new Promise(r=>release=r);
  const c=ctx(async()=>{calls++;await gate;return response(success);});
  const args={state:done(),...consent};
  const pending=Promise.all([requestInterviewConsult(args,c),requestInterviewConsult(args,c)]);
  release(); const [a,b]=await pending;
  assert.equal(calls,1); assert.equal(a.status,'submitted'); assert.equal(b.status,'already_sending'); assert.equal(b.sent,false);
  assert.equal((await requestInterviewConsult(args,c)).status,'already_submitted');
});
test('6. 전송 실패·동의 거부 시 예약 해제되어 다시 시도 가능',async()=>{
  for(const refusal of [false,true]) {
    _resetSubmitted(); const args={state:done(),...consent};
    const fail=await requestInterviewConsult({...args,...(refusal?{consent:false}:{})},ctx(async()=>{throw Object.assign(new TypeError('fetch failed'),{cause:Object.assign(Error('connect ECONNREFUSED'),{code:'ECONNREFUSED'})});}));
    assert.equal(fail.sent,false);
    assert.equal((await requestInterviewConsult(args,ctx(async()=>response(success)))).status,'submitted');
  }
});
test('7. HTTP 200이지만 JSON-RPC 접수 구조가 없으면 전화 문의 안내',async()=>{
  for(const body of [null,{}, {ok:true},{jsonrpc:'2.0',id:1,result:{}},{jsonrpc:'2.0',id:1,result:{content:[]}}, {jsonrpc:'2.0',id:2,result:success.result},{jsonrpc:'2.0',id:1,result:{content:[{type:'text'}]}}, {jsonrpc:'2.0',id:1,result:{content:success.result.content,isError:'false'}}]) {
    const r=await postConsult({content:'상담',contact:'dev@example.com'},ctx(async()=>response(body)));
    assert.equal(r.ok,false); assert.equal(r.status,'receipt_unconfirmed'); assert.match(r.reason,/접수 확인 불가.*02-2088-2270/);
  }
  const invalid=await postConsult({content:'상담',contact:'dev@example.com'},ctx(async()=>({ok:true,status:200,json:async()=>{throw Error('JSON');}})));
  assert.equal(invalid.status,'receipt_unconfirmed');
});
// 0.1.2: 확인 불가는 잠금을 남겨 다시 보내지 않는다(종전: 예약 해제).
test('7. 확인 불가 응답은 인터뷰·계산기 모두 성공 확정하지 않고 다시 보내지 않음',async()=>{
  _resetSubmitted(); _resetCalcSubmitted(); const args={state:done(),...consent}; const c=ctx(async()=>response({}));
  const r=await requestInterviewConsult(args,c); assert.equal(r.sent,false); assert.equal(r.status,'receipt_unconfirmed');
  assert.match(r.error.fixes.join(''),/02-2088-2270/);
  const s=await sendConsult({content:'상담',...consent},{...c,asOf:rules.as_of}); assert.equal(s.sent,false); assert.equal(s.status,'receipt_unconfirmed');
  assert.equal((await requestInterviewConsult(args,ctx(async()=>response(success)))).status,'receipt_unconfirmed');
});
test('새 문구 금지어 및 Q2·Q5·R1 결론 3문장 유지',()=>{
  for(const r of [runPath(Q.Q2,'all',{}, {...ictx,consultEnabled:true}).report,runPath(Q.Q5,'all',{}, {...ictx,consultEnabled:true}).report,runR('R1','all',{}, {...ictx,consultEnabled:true}).report]){
    assert.ok(r.report.conclusion.split(/(?<=다\.)\s+/).length<=3);
    const text=stripAllowed(JSON.stringify([r.report.consult.fees.lines,action(r)]));
    for(const w of FORBIDDEN) assert.ok(!text.includes(w),w);
  }
});
