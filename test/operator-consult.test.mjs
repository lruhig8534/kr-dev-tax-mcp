import test from 'node:test';
import assert from 'node:assert/strict';
import {runR} from './persona3-cases.mjs';
import {runPath,Q,ictx} from './interview-helpers.mjs';
import {TREE,resolveState} from '../src/interview/index.js';
import {plan} from '../src/interview/flow.js';
import {buildConsultContent,buildConsultTitle} from '../src/interview/consult.js';
import {consultQuestion,sendConsult,OPERATOR_HEADER} from '../src/consult.js';
const ctx={...ictx,consultEnabled:true};
for(const key of ['R1','Q5','Q3']) test(`${key}: 운영자 메일 제목·필수 절·진단 숫자·요금·마스킹`,()=>{
  const rep=key==='R1'?runR(key,'all',{},ctx).report:runPath(Q[key],'all',{},ctx).report;
  const v=plan(TREE,resolveState({state:rep.state},ctx).state,ctx).vars;
  const title=buildConsultTitle(v);
  assert.match(title,/^개발자 세무진단 · 전체 진단 · .+ · 경기도$/);
  assert.ok(title.length<=60 && !title.includes('DEV-MCP'));
  for(const message of ['', '모르겠어요', '잘 모르겠어요.', '기존 세무대리인이 있어요. 법인전환도 맡기고 싶습니다.', '010-1234-5678 900101-1234567 123-45-67890 '.repeat(25)]){
    const c=buildConsultContent(rep,v,message,ctx.rules);
    assert.ok(c.startsWith(OPERATOR_HEADER+'\n'));
    for(const name of ['이용자 요청','요약','진단 결과','먼저 확인할 것','요금 안내 기준','기준']) assert.ok(c.includes(`[${name}]`),name);
    assert.ok(c.length<=2000);
    assert.ok(!c.includes('⑤') && !c.includes('010-1234-5678') && !c.includes('900101-1234567') && !c.includes('123-45-67890'));
    assert.ok(c.endsWith('출처 코드 DEV-MCP-INTERVIEW-all'));
    for(const a of rep.report.assumptions_top) assert.ok(c.includes(a.item));
    assert.ok(c.includes('월 기장료') && !c.includes('月'));
    if(!message || /모르겠/.test(message)) assert.ok(c.includes('추가 질문 없음'));
    if(message.startsWith('기존')) assert.ok(c.includes('기존 세무대리인 있음'));
  }
  const c=buildConsultContent(rep,v,'',ctx.rules);
  if(key==='Q3') assert.ok(c.includes('17,530,143원') && c.includes('160,000,000원'));
  if(key==='R1') assert.ok(c.includes('2,911,963~4,208,411원') && c.includes('외주 없음'));
  if(key==='Q5') assert.ok(c.includes('2026년 50%, 2027년 0%') && c.includes('프리랜서 원천징수: 미응답'));
});
test('관심 주제는 G0를 사용하고 미정도 명시한다',()=>{
 for(const [focus,word] of [['reduction','창업감면'],['conversion','개인·법인 비교'],['devtax','개발자 세무 이슈'],['unknown','관심 주제 미정']]){
 const title=buildConsultTitle({focus,topic:'all',situation:'pre_corp',sido:'서울'});
 assert.equal(title,`개발자 세무진단 · ${word} · 법인 설립 예정 · 서울특별시`);
 assert.ok(title.length<=60);
 }
});
test('무의미한 추가 질문만 정규화하고 구체 요청은 그대로 보존한다',()=>{
 for(const s of ['', ' ', '모르겠어요', '잘 모르겠어요.', '모르겠습니다', '없음']) assert.equal(consultQuestion(s),'추가 질문 없음');
 assert.equal(consultQuestion('모르겠어요. 법인전환이 유리할까요?'),'모르겠어요. 법인전환이 유리할까요?');
});
test('계산기 최대 길이 요청도 출처와 버전을 잃지 않는다(모의 전송만)',async()=>{
 let wire;
 const result=await sendConsult({content:'가'.repeat(1980)+'010-1234-5678',contact:'dev@example.com',consent:true,consentTransfer:true,consent_quote:'수집·이용과 국외 이전 모두 동의합니다',trigger_id:'DEV-MCP-REDUCTION'}, {env:{},asOf:ctx.rules.as_of,fetchImpl:async(_,init)=>{wire=JSON.parse(init.body).params.arguments;return {ok:true,status:200,json:async()=>({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:JSON.stringify({id:'0b1c2d3e-0006-4a5b-8c6d-7e8f90a1b2c3',message:'상담 신청을 접수했습니다.'})}]}})};}});
 assert.equal(result.sent,true);assert.ok(wire.content.length<=2000);assert.ok(wire.content.endsWith('출처 코드 DEV-MCP-REDUCTION'));assert.ok(wire.content.startsWith(OPERATOR_HEADER));assert.ok(wire.trigger_id.includes('창업감면'));assert.ok(!wire.content.includes('010-1234-5678'));
});

test('세무대리인이 없다는 답을 기존 대리인 있음으로 바꾸지 않는다',()=>{
 const r=runR('R1','all',{},ctx).report;
 const v=plan(TREE,resolveState({state:r.state},ctx).state,ctx).vars;
 for(const q of ['기존 세무대리인 없음', '세무사가 없어요']) assert.ok(!buildConsultContent(r,v,q,ctx.rules).includes('기존 세무대리인 있음'));
});
