// 0.1.2 3차 재검토 반영. 전송은 가짜 fetch 또는 이 시험이 띄운 127.0.0.1 로컬 서버로만 한다(외부 전송 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { rules, NOW } from './helpers.mjs';
import { Q, runPath, ictx, startInterview } from './interview-helpers.mjs';
import { sendConsult, postConsult, newLedger, normalizeContact, notReached, _resetCalcSubmitted, UNCONFIRMED_NOTICE } from '../src/consult.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { mask } from '../src/mask.js';
import { oneYearBefore } from '../src/dates.js';
import { checkStartupTaxReduction } from '../src/tools/reduction.js';

const consent = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '두 동의에 각각 동의합니다.' };
const success = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, id: 'c-20261205-0003' }) }] } };
const okRes = () => new Response(JSON.stringify(success), { status: 200 });
const ON = { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'https://example.invalid/mcp' };
const calcCtx = (fetchImpl, extra = {}) => ({ env: ON, fetchImpl, asOf: rules.as_of, timeoutMs: 50, ...extra });
const intCtx = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, timeoutMs: 50, ...extra });
const err = (code, outer = {}) => Object.assign(new TypeError('fetch failed'), outer, { cause: Object.assign(new Error(code), { code }) });
const BASE = { entity_type: 'individual', startup_date: '2026-03-02', age_at_startup: 29, sido: '서울특별시', sigungu: '강남구', industry: 'software_dev_supply', is_sme: 'yes', exclusion_answers: { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' } };

// ---------- 1. notReached·리다이렉트 ----------
test('1. notReached: 바깥 코드·cause.code·cause.errors[] 중 하나라도 목록 밖이면 미도달로 보지 않는다', () => {
  assert.equal(notReached(err('ECONNREFUSED')), true);
  assert.equal(notReached(err('ECONNREFUSED', { code: 'ECONNRESET' })), false);
  const agg = (codes, extra = {}) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new AggregateError(codes.map(c => Object.assign(new Error(c), { code: c }))), { code: codes[0], ...extra }) });
  assert.equal(notReached(agg(['ECONNREFUSED', 'ECONNREFUSED'])), true);
  assert.equal(notReached(agg(['ECONNREFUSED', 'ECONNRESET'])), false);
  assert.equal(notReached(Object.assign(agg(['ECONNREFUSED']), { code: 'ECONNRESET' })), false);
  assert.equal(notReached(agg(['ECONNREFUSED'], { code: 'UND_ERR_SOCKET' })), false);
  assert.equal(notReached(Object.assign(new TypeError('fetch failed'), { cause: new Error('bad port') })), true);
  assert.equal(notReached(Object.assign(new TypeError('fetch failed'), { code: 'ECONNRESET', cause: new Error('bad port') })), false);
  assert.equal(notReached(new TypeError('fetch failed')), false);
  assert.equal(notReached(err('ETIMEDOUT')), false);
});

test('1. 상담 POST는 리다이렉트를 따라가지 않고(manual), 3xx는 접수 확인 불가로 남긴다(실제 로컬 서버)', async () => {
  let target = 0, first = 0;
  const tgt = http.createServer((req, res) => { target++; res.end('{}'); }).listen(0, '127.0.0.1');
  await new Promise(r => tgt.once('listening', r));
  const red = http.createServer((req, res) => { first++; req.resume(); req.on('end', () => { res.writeHead(307, { location: `http://127.0.0.1:${tgt.address().port}/` }); res.end(); }); }).listen(0, '127.0.0.1');
  await new Promise(r => red.once('listening', r));
  try {
    const seen = [];
    const viaLocal = async (u, init) => { seen.push(init.redirect); return fetch(`http://127.0.0.1:${red.address().port}/`, init); };
    _resetCalcSubmitted();
    const args = { content: '상담 요청', ...consent };
    const a = await sendConsult(args, calcCtx(viaLocal));
    assert.deepEqual(seen, ['manual']);
    assert.equal(first, 1); assert.equal(target, 0);
    assert.equal(a.status, 'receipt_unconfirmed');
    assert.ok(a.error.fixes[0].includes(UNCONFIRMED_NOTICE));
    assert.equal((await sendConsult(args, calcCtx(async () => okRes()))).status, 'receipt_unconfirmed');
  } finally { await new Promise(r => red.close(r)); await new Promise(r => tgt.close(r)); }
});

// ---------- 2. 장부 용량 ----------
test('2. 장부: 한도가 차면 만료·접수 완료 항목만 지우고, 전송 중·확인 불가는 24시간 전에는 지우지 않으며 새 요청을 거절한다', () => {
  const L = newLedger({ ttlMs: 1000, max: 3 });
  assert.equal(L.set('s1', { status: 'sending' }, 0), true);
  assert.equal(L.set('u1', { status: 'unconfirmed' }, 0), true);
  assert.equal(L.set('ok1', { status: 'submitted' }, 0), true);
  assert.equal(L.set('n1', { status: 'sending' }, 10), true); // ok1을 지우고 들어간다
  assert.equal(L.get('ok1', 10), undefined);
  assert.equal(L.get('s1', 10)?.status, 'sending');
  assert.equal(L.set('n2', { status: 'sending' }, 20), false); // 지울 수 있는 항목이 없다
  assert.equal(L.sizeAt(20), 3);
  assert.equal(L.set('s1', { status: 'submitted' }, 20), true); // 있는 키의 상태 변경은 허용
  // 정확히 TTL이 지나는 순간까지 남고, 넘으면 만료
  assert.equal(L.get('u1', 1000)?.status, 'unconfirmed');
  assert.equal(L.sizeAt(1001), 2);
  assert.equal(L.set('n3', { status: 'sending' }, 1001), true);
});

test('2. 계산기: 장부가 전송 중·확인 불가로 가득 차면 보내지 않고 「잠시 뒤 또는 전화」 오류', async () => {
  _resetCalcSubmitted();
  const { _calcLedgerForTest } = await import('../src/consult.js');
  const L = _calcLedgerForTest();
  for (let i = 0; i < 500; i++) assert.equal(L.set(`k${i}`, { status: i % 2 ? 'unconfirmed' : 'sending' }), true);
  let calls = 0;
  const r = await sendConsult({ content: '새 상담', ...consent }, calcCtx(async () => { calls++; return okRes(); }));
  assert.equal(calls, 0);
  assert.equal(r.sent, false); assert.equal(r.status, 'busy');
  assert.match(r.error.fixes[0], /잠시 뒤 다시 시도하거나 전화 02-2088-2270/);
  _resetCalcSubmitted();
});

test('2. 인터뷰: 장부가 가득 차면 보내지 않는다', async () => {
  _resetSubmitted();
  const { _interviewLedgerForTest } = await import('../src/interview/consult.js');
  const L = _interviewLedgerForTest();
  for (let i = 0; i < 500; i++) L.set(`k${i}`, { status: 'unconfirmed' });
  let calls = 0;
  const r = await requestInterviewConsult({ state: runPath(Q.Q2).report.state, ...consent }, intCtx(async () => { calls++; return okRes(); }));
  assert.equal(calls, 0); assert.equal(r.status, 'busy');
  _resetSubmitted();
});

test('2. README: 두 상담 도구가 각각 최대 500건', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /각각 최대 500건/);
  assert.match(readme, /다시 시작하면 기록이 사라집니다/);
});

// ---------- 3. HTTP 상태 분류 ----------
test('3. 5xx·408·409는 접수 확인 불가(다시 보내지 않음), 400·401·403·404·413·425·429는 다시 시도 가능', async () => {
  for (const status of [500, 502, 503, 504, 408, 409]) {
    _resetCalcSubmitted();
    const args = { content: `상담 ${status}`, ...consent };
    const a = await sendConsult(args, calcCtx(async () => new Response('', { status })));
    assert.equal(a.status, 'receipt_unconfirmed', String(status));
    assert.match(a.error.fixes[0], new RegExp(`\\(${status}\\)`));
    assert.equal((await sendConsult(args, calcCtx(async () => okRes()))).status, 'receipt_unconfirmed');
  }
  for (const status of [400, 401, 403, 404, 413, 425, 429]) {
    _resetCalcSubmitted();
    const args = { content: `상담 ${status}`, ...consent };
    assert.equal((await sendConsult(args, calcCtx(async () => new Response('', { status })))).status, 'send_failed', String(status));
    assert.equal((await sendConsult(args, calcCtx(async () => okRes()))).status, 'submitted');
  }
  _resetSubmitted();
  const iargs = { state: runPath(Q.Q2).report.state, ...consent };
  assert.equal((await requestInterviewConsult(iargs, intCtx(async () => new Response('', { status: 502 })))).status, 'receipt_unconfirmed');
  assert.equal((await requestInterviewConsult(iargs, intCtx(async () => okRes()))).status, 'receipt_unconfirmed');
});

// ---------- 4. 연락처 정규화 ----------
test('4. 연락처: +82·82 국제 표기를 국내 0 시작 번호로 통일', async () => {
  for (const c of ['+82 1012345678', '+82 (0)10-1234-5678', '+82-10-1234-5678', '821012345678', '(+82)10 1234 5678', '010-1234-5678']) assert.equal(normalizeContact(c), '01012345678', c);
  assert.equal(normalizeContact('+82 2-123-4567'), '021234567');
  _resetCalcSubmitted();
  let calls = 0;
  const c = calcCtx(async () => { calls++; return okRes(); });
  assert.equal((await sendConsult({ content: '상담', ...consent, contact: '+82 10-1234-5678' }, c)).status, 'submitted');
  assert.equal((await sendConsult({ content: '상담', ...consent, contact: '010-1234-5678' }, c)).status, 'already_submitted');
  assert.equal(calls, 1);
});

// ---------- 5. now 한 번 계산·대체 기록 ----------
test('5. 잘못된 ctx.now는 현재 시각으로 대체하고 now_replaced로 남긴다. 인터뷰 상담은 한 번만 계산한다', async () => {
  const bad = new Date('invalid');
  const s = startInterview({}, { ...ictx, now: bad });
  assert.equal(s.now_replaced, true);
  assert.equal(startInterview({}, ictx).now_replaced, undefined);
  const r = runPath(Q.Q5, 'all', {}, { ...ictx, now: bad }).report;
  assert.equal(r.now_replaced, true);
  const calc = checkStartupTaxReduction(BASE, { rules, now: bad });
  assert.equal(calc.now_replaced, true);
  assert.equal(checkStartupTaxReduction(BASE, { rules, now: NOW }).now_replaced, undefined);
  // 인터뷰 상담: now 접근은 한 번(같은 기준 시각 재사용)
  _resetSubmitted();
  let reads = 0;
  const ctx = intCtx(async () => okRes());
  Object.defineProperty(ctx, 'now', { get() { reads++; return NOW; } });
  const out = await requestInterviewConsult({ state: runPath(Q.Q2).report.state, ...consent }, ctx);
  assert.equal(out.status, 'submitted');
  assert.equal(reads, 1);
  _resetSubmitted();
  const o2 = await requestInterviewConsult({ state: runPath(Q.Q3).report.state, ...consent }, intCtx(async () => okRes(), { now: bad }));
  assert.equal(o2.now_replaced, true);
});

// ---------- 6. mask 보완 ----------
test('6. mask: 연속 공백·가림 문자 변형·하이픈 없는 가린 주민번호·(+82)·4자리 연도·괄호 생년월일', () => {
  for (const s of ['010  1234 5678', '(02)  1234-5678', '(+82)10-1234-5678', '(+82) 10 1234 5678', '010 - 1234 - 5678']) assert.equal(mask(`전화 ${s} 입니다`), '전화 [전화번호 가림] 입니다', s);
  for (const s of ['900102-1••••••', '900102-1●●●●●●', '900102-1XXXXXX', '900102-1xxxxxx', '9001021******', '900102-•••••••']) {
    const m = mask(`주민 ${s}`);
    assert.equal(m, '주민 [주민등록번호 가림]', `${s} → ${m}`);
  }
  for (const s of ['생년월일 1899-01-02', '생년월일: [1990년 1월 2일]', '생일 (1990.01.02)', '1899.1.2생']) {
    const m = mask(s);
    assert.ok(m.includes('[생년월일 가림]') && !/1899|1990/.test(m), `${s} → ${m}`);
  }
  for (const s of ['기준일 2026-12-05', '창업일(예정일): 2027-03-02', '계좌 1234567890123456', '매출 100000000원', '2026-12-05 생성']) assert.equal(mask(s), s, s);
});

// ---------- 윤년 1년 경계 ----------
test('윤년: 「1년 안」은 달력 기준 1년 전 같은 날(없으면 그 달 말일)부터', () => {
  assert.equal(oneYearBefore('2028-02-29'), '2027-02-28');
  assert.equal(oneYearBefore('2027-03-01'), '2026-03-01');
});
