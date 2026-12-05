// 0.1.2 4차(최종 검토) 반영. 전송은 가짜 fetch만 쓴다(외부 전송 없음).
// 서버 응답 계약은 상담 접수 서버 코드(startup-guide worker src/index.js의 rpc·call·intakeSave)를 읽어 정했다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rules, NOW } from './helpers.mjs';
import { Q, runPath } from './interview-helpers.mjs';
import { sendConsult, postConsult, newLedger, operatorContent, clip, normalizeContact, hashKey, _resetCalcSubmitted, _calcLedgerForTest, LEDGER_FULL } from '../src/consult.js';
import { requestInterviewConsult, buildConsultContent, _resetSubmitted } from '../src/interview/consult.js';
import { mask } from '../src/mask.js';

const consent = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '두 동의에 각각 동의합니다.' };
// 서버의 실제 성공 형식: result.content[0].text = JSON.stringify({ id: crypto.randomUUID(), message: '상담 신청을 접수했습니다. …' })
const UUID = '3f2b8c1e-1d2a-4c3b-9a8e-0f1e2d3c4b5a';
const serverOk = (id = UUID) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id, message: '상담 신청을 접수했습니다. 공인회계사 임지훈이 직접 답변합니다.' }) }] } });
const res = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const ON = { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'https://example.invalid/mcp' };
const calcCtx = (fetchImpl, extra = {}) => ({ env: { ...ON }, fetchImpl, asOf: rules.as_of, timeoutMs: 50, ...extra });
const intCtx = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, timeoutMs: 50, ...extra });
const MCP_LIMIT = '잠시 후 다시 시도하거나 웹 페이지(https://insight.byndtax.com/startup-guide/)의 상담 신청을 이용해 주세요';
const post = body => postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: async () => (body instanceof Response ? body : res(body)) });

// ---------- F1 ----------
test('F1. 장부: 24시간 전 기록은 상태와 관계없이 지우지 않고, 만료 정리 뒤에도 차 있으면 새 키를 받지 않는다', () => {
  const L = newLedger({ ttlMs: 1000, max: 1 });
  assert.equal(L.set('A', { status: 'submitted' }, 0), true);
  assert.equal(L.set('B', { status: 'sending' }, 1), false);
  assert.equal(L.get('A', 2)?.status, 'submitted');
  assert.equal(L.set('A', { status: 'submitted', consult_id: 'x' }, 3), true); // 있는 키 갱신은 허용
  assert.equal(L.set('B', { status: 'sending' }, 1004), true); // A 만료 뒤
  assert.equal(L.get('A', 1004), undefined);
});

test('F1. 계산기: 접수 완료 기록 500건으로 차 있어도 지우지 않고 busy', async () => {
  _resetCalcSubmitted();
  const L = _calcLedgerForTest();
  for (let i = 0; i < 500; i++) L.set(`k${i}`, { status: 'submitted' });
  let calls = 0;
  const r = await sendConsult({ content: '새 상담', ...consent }, calcCtx(async () => { calls++; return res(serverOk()); }));
  assert.equal(calls, 0); assert.equal(r.status, 'busy');
  assert.deepEqual(r.error.fixes, [LEDGER_FULL]);
  assert.equal(L.get('k0')?.status, 'submitted');
  _resetCalcSubmitted();
});

// ---------- F2 ----------
test('F2. 200 응답: 서버 성공 형식(텍스트 JSON의 id)일 때만 접수 성공', async () => {
  const ok = await post(serverOk());
  assert.equal(ok.ok, true); assert.equal(ok.consult_id, UUID);
  for (const body of [
    { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'bogus' }] } },
    { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '접수했습니다.' }] } },
    { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ message: '접수' }) }] } },
    { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: 'bad id!' }) }] } },
    { jsonrpc: '2.0', id: 2, result: serverOk().result },
    { jsonrpc: '1.0', id: 1, result: serverOk().result },
    { jsonrpc: '2.0', id: 1, result: serverOk().result, error: { code: -32600, message: 'x' } }
  ]) {
    const r = await post(body);
    assert.equal(r.ok, false, JSON.stringify(body)); assert.equal(r.status, 'receipt_unconfirmed', JSON.stringify(body));
  }
});

test('F2. 200 응답의 오류: 버전·id·형식을 먼저 검사하고, 형식이 어긋난 오류는 접수 확인 불가', async () => {
  for (const body of [
    { error: { message: 'internal' } },
    { jsonrpc: '2.0', id: 2, error: { code: -32600, message: '요청을 처리할 수 없습니다.' } },
    { jsonrpc: '2.0', id: 1, error: { message: '코드 없음' } },
    { jsonrpc: '2.0', id: 1, error: { code: -32000, message: '알 수 없는 서버 오류' } }
  ]) assert.equal((await post(body)).status, 'receipt_unconfirmed', JSON.stringify(body));
});

// ---------- F3 ----------
test('F3. 저장 전 실패가 서버 코드로 확실한 응답만 다시 시도 가능', async () => {
  // 저장 전 실패(재시도 허용): HTTP 400·403·404·405·413·415·429, JSON-RPC 요청 오류(-32700·-32600·-32601·-32602), 호출 한도 isError
  const retry = [res({ error: 'x' }, 400), res({}, 403), res({}, 404), res({}, 405), res({}, 413), res({}, 415), res({}, 429),
    res({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '잘못된 JSON입니다.' } }),
    res({ jsonrpc: '2.0', id: 1, error: { code: -32600, message: '요청을 처리할 수 없습니다.' } }),
    res({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: '요청을 처리할 수 없습니다.' } }),
    res({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: '요청을 처리할 수 없습니다.' } }),
    res({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: MCP_LIMIT }] } })];
  for (const r of retry) {
    const out = await post(r);
    assert.equal(out.ok, false); assert.equal(out.status, undefined, `${r.status} 재시도 허용이어야 함`);
  }
  // 그 밖: 접수 확인 불가
  const unsure = [res({}, 401), res({}, 408), res({}, 409), res({}, 410), res({}, 422), res({}, 423), res({}, 425), res({}, 500), res({}, 503),
    res({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: '요청을 처리할 수 없습니다. 입력·동의를 확인해 주세요.' }] } }),
    res({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'contact 형식 오류' }] } })];
  for (const r of unsure) assert.equal((await post(r)).status, 'receipt_unconfirmed', String(r.status));
  // 호출부: 접수 확인 불가면 다시 보내지 않음
  _resetCalcSubmitted();
  let calls = 0;
  const args = { content: '상담 422', ...consent };
  await sendConsult(args, calcCtx(async () => { calls++; return res({}, 422); }));
  assert.equal((await sendConsult(args, calcCtx(async () => { calls++; return res(serverOk()); }))).status, 'receipt_unconfirmed');
  assert.equal(calls, 1);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /서버가 저장하기 전에 거절한 것이 확실한 응답/);
});

// ---------- F4 ----------
test('F4. 동의 폼을 기다리는 동안 off로 바뀌면 보내지 않는다(계산기·인터뷰), postConsult 직접 호출도 차단', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return res(serverOk()); };
  const env = { ...ON };
  const elicit = async () => { env.KR_DEV_TAX_CONSULT = 'off'; return { action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true } }; };
  _resetCalcSubmitted();
  const a = await sendConsult({ content: '상담' }, { env, fetchImpl, asOf: rules.as_of, elicit, protocolVersion: '2025-06-18' });
  assert.equal(calls, 0); assert.equal(a.sent, false); assert.equal(a.status, 'consult_disabled');
  // 다시 켜면 보낼 수 있다(장부에 남지 않음)
  env.KR_DEV_TAX_CONSULT = 'on';
  assert.equal((await sendConsult({ content: '상담', ...consent }, { env, fetchImpl, asOf: rules.as_of })).status, 'submitted');
  _resetSubmitted();
  const ienv = {};
  const ielicit = async () => { ienv.KR_DEV_TAX_CONSULT = ' No '; return { action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true } }; };
  calls = 0;
  const b = await requestInterviewConsult({ state: runPath(Q.Q2).report.state }, { rules, now: NOW, env: ienv, fetchImpl, elicit: ielicit, protocolVersion: '2025-06-18' });
  assert.equal(calls, 0); assert.equal(b.status, 'consult_disabled');
  const d = await postConsult({ content: '상담', contact: 'dev@example.com' }, { env: { KR_DEV_TAX_CONSULT: 'false' }, fetchImpl });
  assert.equal(calls, 0); assert.equal(d.ok, false); assert.equal(d.status, 'consult_disabled');
});

// ---------- F5 ----------
test('F5. 계산기 장부 키는 실제 송신본(가림·절단 뒤)·정규화 연락처·출처', async () => {
  _resetCalcSubmitted();
  const sent = [];
  const c = calcCtx(async (u, init) => { sent.push(JSON.parse(init.body).params.arguments.content); return res(serverOk()); });
  assert.equal((await sendConsult({ content: '문의 번호 010-1234-5678', ...consent }, c)).status, 'submitted');
  assert.equal((await sendConsult({ content: '문의 번호 010-9876-5432', ...consent, contact: ' DEV@example.com' }, c)).status, 'already_submitted');
  assert.equal(sent.length, 1);
  // 출처가 다르면 다른 요청
  assert.equal((await sendConsult({ content: '문의 번호 010-1234-5678', ...consent, trigger_id: 'DEV-MCP-REDUCTION' }, c)).status, 'submitted');
  const L = _calcLedgerForTest();
  assert.ok(L.get(hashKey({ content: clip(sent[0]), contact: normalizeContact('dev@example.com'), source: 'DEV-MCP-DEVTAX' })));
});

// ---------- F6 ----------
test('F6. 계산기 폼 경로: 폼에 적은 추가 질문을 본문에 넣는다', async () => {
  _resetCalcSubmitted();
  const sent = [];
  const elicit = async () => ({ action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true, message: '기존 세무대리인이 있는데 이전 가능한가요?' } });
  const r = await sendConsult({ content: '법인 전환 상담' }, calcCtx(async (u, init) => { sent.push(JSON.parse(init.body).params.arguments.content); return res(serverOk()); }, { elicit, protocolVersion: '2025-06-18' }));
  assert.equal(r.status, 'submitted');
  assert.ok(sent[0].includes('법인 전환 상담'));
  assert.ok(sent[0].includes('기존 세무대리인이 있는데 이전 가능한가요?'));
});

// ---------- F7 ----------
test('F7. 길이 배분: 기준 정보를 먼저 확보하고 나머지를 줄여 2,000자 안에서 기준 줄이 잘리지 않는다', () => {
  const basis = '\n\n[기준] 규칙 기준일 2026-12-02, kr-dev-tax-mcp 0.1.2, 출처 코드 DEV-MCP-DEVTAX';
  const o = operatorContent('H\n', 'Q'.repeat(500), 'A'.repeat(2001), basis);
  assert.ok(o.length <= 2000, String(o.length));
  assert.ok(o.endsWith(basis));
  assert.ok(o.includes('(이하 생략)'));
  const o2 = operatorContent('H'.repeat(2500), 'Q', '', basis);
  assert.ok(o2.length <= 2000 && o2.endsWith(basis));
  // 인터뷰 본문: 아주 긴 질문·요약에서도 기준 줄 보존
  const rep = runPath(Q.Q2).report;
  const big = { ...rep, report: { ...rep.report, conclusion: '결론 '.repeat(800) } };
  const content = buildConsultContent(big, { situation: 'run_corp', stage: 'run', topic: 'all', outsource_list: [], revenue_list: [] }, '질문 '.repeat(600), rules);
  assert.ok(content.length <= 2000, String(content.length));
  assert.match(content, /\[기준\] 규칙 기준일 2026-12-02, kr-dev-tax-mcp [\d.]+, 인터뷰 \d+문항, 출처 코드 DEV-MCP-INTERVIEW-all$/);
});

// ---------- 가림 ----------
test('가림: 구분자 주변 공백이 있는 주민번호', () => {
  for (const s of ['900102 - 1234567', '900102 -1234567', '900102- 1234567', '900102 1234567', '9001021234567']) assert.equal(mask(`주민 ${s}`), '주민 [주민등록번호 가림]', s);
  assert.equal(mask('계좌 1234567890123456'), '계좌 1234567890123456');
});

// ---------- U1 ----------
test('U1. README 한계: 도구 방식의 동의 원문은 이 도구가 실제 이용자 발언인지 확인할 수 없다', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /실제 이용자가 한 말인지 확인할 수 없/);
});
