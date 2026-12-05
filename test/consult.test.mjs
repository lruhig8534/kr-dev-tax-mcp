import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { sendConsult, consultEnabled, TRIGGER_IDS, DEFAULT_CONSULT_URL, _resetCalcSubmitted } from '../src/consult.js';
import { listTools } from '../src/tools.js';
import { createHandler } from '../src/rpc.js';
import { rules } from './helpers.mjs';

// 0.1.2: 같은 내용·연락처는 한 번만 보내므로 시험마다 장부를 비운다.
test.beforeEach(() => _resetCalcSubmitted());

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const ON = { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'https://example.invalid/mcp' };
// 2026-12-02: 도구 방식 전송에는 이용자 동의 원문(consent_quote)이 필요하다.
const good = { content: '법인 전환 상담을 원합니다. 전화 010-1234-5678, 사업자 123-45-67890', contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '네, 두 가지 모두 동의합니다', trigger_id: 'DEV-MCP-CONVERSION' };
const mockFetch = (calls, ok = true) => async (url, init) => { calls.push({ url, init }); return { ok, status: ok ? 200 : 500, json: async () => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0005-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } }) }; };

test('기본값은 켬(2026-12-02 사용자 결정): 환경변수 없으면 도구 8개, off면 6개이고 전송 시도 없음', async () => {
  assert.equal(consultEnabled({}), true);
  assert.equal(listTools({}).length, 8);
  assert.equal(consultEnabled({ KR_DEV_TAX_CONSULT: 'off' }), false);
  const calls = [];
  const r = await sendConsult(good, { env: { KR_DEV_TAX_CONSULT: 'off' }, fetchImpl: mockFetch(calls), asOf: '2026-12-01' });
  assert.equal(r.sent, false);
  assert.equal(calls.length, 0);
});

test('KR_DEV_TAX_CONSULT=on이면 상담 도구 2개(send_consult_request 포함)가 보이고 readOnlyHint false', () => {
  const t = listTools(ON);
  assert.equal(t.length, 8);
  const c = t.find(x => x.name === 'send_consult_request');
  assert.equal(c.annotations.readOnlyHint, false);
  assert.equal(c.annotations.openWorldHint, true);
  assert.equal(listTools({ KR_DEV_TAX_CONSULT: 'ON' }).length, 8);
  assert.equal(listTools({ KR_DEV_TAX_CONSULT: 'off' }).length, 6);
});

test('동의 2종이 모두 true가 아니면 모의 fetch도 호출되지 않는다', async () => {
  for (const patch of [{ consent: false }, { consentTransfer: false }, { consent: undefined }]) {
    const calls = [];
    const r = await sendConsult({ ...good, ...patch }, { env: ON, fetchImpl: mockFetch(calls), asOf: '2026-12-01' });
    assert.equal(r.sent, false);
    assert.equal(calls.length, 0);
  }
});

test('전송 시 mask 적용, 필수 인자, trigger_id, JSON-RPC request_consult 형식', async () => {
  const calls = [];
  const r = await sendConsult(good, { env: ON, fetchImpl: mockFetch(calls), asOf: '2026-12-01' });
  assert.equal(r.sent, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ON.KR_DEV_TAX_CONSULT_URL);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.method, 'tools/call');
  assert.equal(body.params.name, 'request_consult');
  const a = body.params.arguments;
  assert.equal(a.consent, true); assert.equal(a.consentTransfer, true);
  assert.equal(a.trigger_id, '개발자 세무진단 · 개인·법인 비교 · 상황 확인 전 · 지역 확인 전');
  assert.ok(a.content.startsWith('이용자가 진단을 마치고 상담을 신청했습니다.'));
  assert.ok(a.content.endsWith('출처 코드 DEV-MCP-CONVERSION'));
  assert.ok(a.content.includes(`[기준] 규칙 기준일 2026-12-01, ${pkg.name} ${pkg.version}, 계산기 상담`));
  assert.ok(a.content.length <= 2000);
  assert.ok(a.content.includes('[전화번호 가림]') && a.content.includes('[사업자등록번호 가림]'));
  assert.ok(!a.content.includes('010-1234-5678') && !a.content.includes('123-45-67890'));
  assert.ok(a.contact === 'dev@example.com');
});

test('입력 오류: 연락처 형식, 2,000자 초과, 알 수 없는 trigger_id, URL 미설정·http', async () => {
  const run = (a, env = ON) => sendConsult(a, { env, fetchImpl: mockFetch([]), asOf: '2026-12-01' });
  assert.equal((await run({ ...good, contact: 'abc' })).sent, false);
  assert.equal((await run({ ...good, content: 'a'.repeat(2001) })).sent, false);
  assert.equal((await run({ ...good, trigger_id: 'X' })).sent, false);
  // URL 미설정이면 이제 기본 주소를 쓴다(모의 fetch라 실제 전송 없음). http 주소는 여전히 거절
  const calls = [];
  assert.equal((await sendConsult(good, { env: { KR_DEV_TAX_CONSULT: 'on' }, fetchImpl: mockFetch(calls), asOf: '2026-12-01' })).sent, true);
  assert.equal(calls[0].url, DEFAULT_CONSULT_URL);
  _resetCalcSubmitted();
  assert.equal((await run(good, { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'http://x.invalid' })).sent, false);
  assert.deepEqual(TRIGGER_IDS, ['DEV-MCP-REDUCTION', 'DEV-MCP-CONVERSION', 'DEV-MCP-DEVTAX']);
});

test('서버 오류·네트워크 실패는 sent:false로 돌려주고 예외를 던지지 않는다', async () => {
  const bad = await sendConsult(good, { env: ON, fetchImpl: mockFetch([], false), asOf: '2026-12-01' });
  assert.equal(bad.sent, false);
  const thrown = await sendConsult(good, { env: ON, fetchImpl: async () => { throw new Error('boom'); }, asOf: '2026-12-01' });
  assert.equal(thrown.sent, false);
});

test('rpc 경유 tools/call send_consult_request(모의 fetch): off면 알 수 없는 도구 오류', async () => {
  const off = createHandler({ env: { KR_DEV_TAX_CONSULT: 'off' }, rules });
  const r0 = await off({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_consult_request', arguments: good } });
  assert.equal(r0.error.code, -32602);
  const calls = [];
  const on = createHandler({ env: ON, rules, fetchImpl: mockFetch(calls) });
  const r1 = await on({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_consult_request', arguments: good } });
  assert.equal(r1.result.structuredContent.sent, true);
  assert.equal(calls.length, 1);
});
