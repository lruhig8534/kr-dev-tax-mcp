// 0.1.2 2차 검토 반영. 전송은 가짜 fetch 또는 이 시험이 띄운 127.0.0.1 로컬 서버로만 한다(외부 전송 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { rules, NOW } from './helpers.mjs';
import { Q, PATHS, runPath, ictx } from './interview-helpers.mjs';
import { runR } from './persona3-cases.mjs';
import { sendConsult, postConsult, newLedger, normalizeContact, CALC_LEDGER_MAX, CALC_LEDGER_TTL_MS, _resetCalcSubmitted, UNCONFIRMED_NOTICE } from '../src/consult.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { firstFiling } from '../src/interview/filing.js';
import { TREE } from '../src/interview/index.js';
import { mask } from '../src/mask.js';
import { seoulToday, seoulYear, fiscalYearLabel } from '../src/dates.js';
import { checkStartupTaxReduction } from '../src/tools/reduction.js';

const consent = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '두 동의에 각각 동의합니다.' };
const success = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0003-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } };
const okRes = () => new Response(JSON.stringify(success), { status: 200, headers: { 'content-type': 'application/json' } });
const ON = { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'https://example.invalid/mcp' };
const calcCtx = (fetchImpl, extra = {}) => ({ env: ON, fetchImpl, asOf: rules.as_of, timeoutMs: 50, ...extra });
const intCtx = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, timeoutMs: 50, ...extra });
const action = r => r.report.actions.find(a => a.id.startsWith('ACT-FIRST-FILING'))?.text;
const nodeErr = (code, Cls = Error) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Cls(`connect ${code}`), { code }) });
const BASE = { entity_type: 'corporation', age_at_startup: 45, sido: '서울특별시', sigungu: '강남구', industry: 'software_dev_supply', is_sme: 'yes', is_largest_shareholder: 'yes', exclusion_answers: { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' } };

/** 로컬 서버: 요청 본문을 다 받은 뒤 소켓을 끊는다(서버는 받았지만 응답이 없는 상황) */
async function resetServer() {
  let hits = 0;
  const s = http.createServer(req => { req.on('data', () => {}); req.on('end', () => { hits++; req.socket.destroy(); }); }).listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  return { url: `http://127.0.0.1:${s.address().port}/`, hits: () => hits, close: () => new Promise(r => s.close(r)) };
}
/** 닫힌 로컬 포트 */
async function closedPort() {
  const s = net.createServer().listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  const port = s.address().port;
  await new Promise(r => s.close(r));
  return `http://127.0.0.1:${port}/`;
}

// ---------- A1. 200 + 깨진 JSON·빈 본문 ----------
test('A1. 200인데 빈 본문·깨진 JSON은 계산기·인터뷰 모두 접수 확인 불가로 남고 다시 보내지 않는다', async () => {
  for (const make of [() => new Response('', { status: 200 }), () => new Response('{"jsonrpc":"2.0",', { status: 200 }), () => new Response('<html>ok</html>', { status: 200 })]) {
    _resetCalcSubmitted(); _resetSubmitted();
    let calls = 0;
    const bad = async () => { calls++; return make(); };
    const good = async () => { calls++; return okRes(); };
    const args = { content: '상담 요청', ...consent };
    assert.equal((await sendConsult(args, calcCtx(bad))).status, 'receipt_unconfirmed');
    const again = await sendConsult(args, calcCtx(good));
    assert.equal(again.status, 'receipt_unconfirmed'); assert.equal(again.sent, false);
    const iargs = { state: runPath(Q.Q2).report.state, ...consent };
    assert.equal((await requestInterviewConsult(iargs, intCtx(bad))).status, 'receipt_unconfirmed');
    assert.equal((await requestInterviewConsult(iargs, intCtx(good))).status, 'receipt_unconfirmed');
    assert.equal(calls, 2);
  }
});

// ---------- A2. 인터뷰 finally는 unconfirmed를 지우지 않는다 ----------
test('A2. 인터뷰: 확인 불가 뒤에도 장부가 남아 세 번째 호출까지 보내지 않고, 폼 경로 동시 요청은 폼을 한 번만 띄운다', async () => {
  _resetSubmitted();
  let calls = 0;
  const iargs = { state: runPath(Q.Q2).report.state, ...consent };
  await requestInterviewConsult(iargs, intCtx(async () => { calls++; return new Response('', { status: 200 }); }));
  for (let i = 0; i < 2; i++) {
    const r = await requestInterviewConsult(iargs, intCtx(async () => { calls++; return okRes(); }));
    assert.equal(r.status, 'receipt_unconfirmed');
    assert.ok(r.error.fixes.join('').includes(UNCONFIRMED_NOTICE));
  }
  assert.equal(calls, 1);
  // 동의 폼(비동기) 대기 중 같은 진단서로 다시 부르면 이미 전송 중
  _resetSubmitted();
  let forms = 0, release;
  const gate = new Promise(r => (release = r));
  const elicit = async () => { forms++; await gate; return { action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true } }; };
  const st = runPath(Q.Q2).report.state;
  let sent = 0;
  const c = intCtx(async () => { sent++; return okRes(); }, { elicit, protocolVersion: '2025-06-18' });
  const p = Promise.all([requestInterviewConsult({ state: st }, c), requestInterviewConsult({ state: st }, c)]);
  release();
  const [a, b] = await p;
  assert.equal(forms, 1); assert.equal(sent, 1);
  assert.equal(a.status, 'submitted'); assert.equal(b.status, 'already_sending');
});

// ---------- A3. 네트워크 오류 분류 ----------
test('A3. 서버가 받은 뒤 끊김(실제 로컬 서버)·원인 없는 TypeError는 접수 확인 불가, 다시 보내지 않음', async () => {
  const srv = await resetServer();
  try {
    _resetCalcSubmitted();
    const viaLocal = async (u, init) => fetch(srv.url, init);
    const args = { content: '상담 요청', ...consent };
    const a = await sendConsult(args, calcCtx(viaLocal));
    assert.equal(srv.hits(), 1);
    assert.equal(a.status, 'receipt_unconfirmed');
    assert.ok(a.error.fixes[0].includes(UNCONFIRMED_NOTICE));
    assert.equal((await sendConsult(args, calcCtx(async () => okRes()))).status, 'receipt_unconfirmed');
    _resetSubmitted();
    const iargs = { state: runPath(Q.Q2).report.state, ...consent };
    assert.equal((await requestInterviewConsult(iargs, intCtx(viaLocal))).status, 'receipt_unconfirmed');
    assert.equal(srv.hits(), 2);
  } finally { await srv.close(); }
  for (const err of [new TypeError('fetch failed'), nodeErr('ECONNRESET'), nodeErr('UND_ERR_SOCKET'), nodeErr('EPIPE'), new Error('socket hang up')]) {
    const r = await postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: async () => { throw err; } });
    assert.equal(r.status, 'receipt_unconfirmed', String(err.cause?.code || err.message));
  }
});

test('A3. 서버에 닿지 않은 것이 분명한 오류(연결 거부·DNS·잘못된 주소·https 아님)와 4xx·5xx는 다시 시도할 수 있다', async () => {
  const closed = await closedPort();
  const real = [async (u, init) => fetch(closed, init), async (u, init) => fetch(closed.replace('127.0.0.1', 'localhost'), init), async (u, init) => fetch('not a url', init)];
  const synthetic = ['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED'].map(code => async () => { throw nodeErr(code); });
  const http4 = [async () => new Response('', { status: 400 }), async () => new Response('', { status: 404 })]; // 3차: 5xx는 접수 확인 불가
  for (const f of [...real, ...synthetic, ...http4]) {
    _resetCalcSubmitted();
    const args = { content: '상담 요청', ...consent };
    const a = await sendConsult(args, calcCtx(f));
    assert.equal(a.status, 'send_failed', JSON.stringify(a.error));
    assert.equal((await sendConsult(args, calcCtx(async () => okRes()))).status, 'submitted');
  }
  _resetCalcSubmitted();
  const h = await sendConsult({ content: '상담 요청', ...consent }, calcCtx(async () => okRes(), { env: { KR_DEV_TAX_CONSULT_URL: 'http://x.invalid' } }));
  assert.equal(h.status, 'send_failed');
  assert.equal((await sendConsult({ content: '상담 요청', ...consent }, calcCtx(async () => okRes()))).status, 'submitted');
});

// ---------- A4. 계산기 장부 보존 기간·최대 건수·연락처 정규화 ----------
test('A4. 장부: 24시간 보존, 최대 건수를 넘으면 오래된 것부터 삭제', () => {
  assert.equal(CALC_LEDGER_TTL_MS, 24 * 3600000);
  assert.equal(CALC_LEDGER_MAX, 500);
  const L = newLedger({ ttlMs: 1000, max: 3 });
  L.set('a', { status: 'submitted' }, 0);
  assert.equal(L.get('a', 999)?.status, 'submitted');
  assert.equal(L.get('a', 1001), undefined);
  // 4차: 만료 전 기록은 상태와 관계없이 지우지 않고, 차 있으면 새 키를 받지 않는다
  const res = ['b', 'c', 'd', 'e'].map(k => L.set(k, { status: 'submitted' }, 2000));
  assert.deepEqual(res, [true, true, true, false]);
  assert.equal(L.sizeAt(2000), 3);
  assert.equal(L.get('b', 2000)?.status, 'submitted');
  assert.equal(L.get('e', 2000), undefined);
});

test('A4. 계산기: 연락처 표기만 다른 같은 요청은 다시 보내지 않고, 24시간이 지나면 새 요청으로 본다', async () => {
  assert.equal(normalizeContact(' 010-1234-5678 '), '01012345678');
  assert.equal(normalizeContact('+82 10 1234 5678'), '01012345678'); // 3차: 국제 표기를 국내 번호로
  assert.equal(normalizeContact(' Dev@Example.COM '), 'dev@example.com');
  _resetCalcSubmitted();
  let calls = 0, t = Date.parse('2026-12-05T00:00:00Z');
  const c = calcCtx(async () => { calls++; return okRes(); }, { clock: () => t });
  const args = { content: '상담 요청', ...consent, contact: '010-1234-5678' };
  assert.equal((await sendConsult(args, c)).status, 'submitted');
  assert.equal((await sendConsult({ ...args, contact: '01012345678' }, c)).status, 'already_submitted');
  assert.equal((await sendConsult({ ...args, contact: '010 1234 5678' }, c)).status, 'already_submitted');
  const e = { ...args, contact: 'Dev@Example.com' };
  assert.equal((await sendConsult(e, c)).status, 'submitted');
  assert.equal((await sendConsult({ ...e, contact: ' dev@example.com ' }, c)).status, 'already_submitted');
  assert.equal(calls, 2);
  t += 24 * 3600000 + 1;
  assert.equal((await sendConsult(args, c)).status, 'submitted');
  assert.equal(calls, 3);
});

// ---------- A5. 가림 ----------
test('A5. mask: 한글·생 표기 생년월일, 뒤를 가린 주민번호, 괄호·공백 전화번호를 가리고 긴 숫자열 오탐은 없앤다', () => {
  for (const s of ['1990년 1월 2일생입니다', '1990.1.2생', '1990년1월2일생', '생년월일 1990년 1월 2일']) assert.ok(mask(s).includes('[생년월일 가림]'), `${s} → ${mask(s)}`);
  for (const s of ['주민번호 앞자리: 900102-******', '주민번호 900102-1******', '900102 - *******']) {
    const m = mask(s);
    assert.ok(!m.includes('900102'), `${s} → ${m}`);
  }
  for (const s of ['(02) 123-4567', '(031)123-4567', '010 1234 5678', '+82 10-1234-5678', '+82 (0)10-1234-5678', '+82-2-123-4567']) {
    const m = mask(`전화 ${s} 입니다`);
    assert.equal(m, '전화 [전화번호 가림] 입니다', `${s} → ${m}`);
  }
  for (const s of ['계좌 1234567890123456', '계좌 110-123-456789', '계좌 3333-01-1234567', '주문 2026120512345678', '매출 100000000원', '기준일 2026-12-05', '창업일(예정일): 2027-03-02', '첫해 2027년 1월 2일 개업']) assert.equal(mask(s), s, s);
  assert.equal(mask('주민 900101-1234567'), '주민 [주민등록번호 가림]');
  assert.equal(mask('주민 9001011234567'), '주민 [주민등록번호 가림]');
  assert.equal(mask('사업자 123-45-67890'), '사업자 [사업자등록번호 가림]');
  assert.equal(mask('번호 0123-45-678901'), '번호 0123-45-678901');
});

// ---------- B1. 다음 해 운영 사업자의 첫 신고 안내 ----------
test('B1. 개업 2026-08-01·오늘 2027-02-01: 법인은 다음 예정 기간 조건부 안내, 개인은 지난 간이과세 기한 문구가 나온다', () => {
  const now = new Date('2027-02-01T03:00:00Z');
  const corp = runPath({ ...Q.Q2, G3: { start_date: '2026-08-01' } }, 'all', {}, { ...ictx, now }).report;
  const ct = action(corp);
  assert.ok(ct, JSON.stringify(corp.report.actions.map(a => a.id)));
  assert.match(ct, /예정 기간\(2027-01-01~2027-03-31\)/);
  assert.match(ct, /직전 과세기간\(2026-08-01~2026-12-31\)의 공급가액/);
  assert.match(ct, /징수할 금액이 500,000원 미만이면 징수하지 않습니다/);
  const ind = runPath({ ...Q.Q3, G3: { start_date: '2026-08-01' } }, 'all', {}, { ...ictx, now }).report;
  const it = action(ind);
  assert.ok(it, JSON.stringify(ind.report.actions.map(a => a.id)));
  assert.match(it, /간이과세자라면 첫 부가가치세 확정신고 기한은 2027-01-25로, 이미 지났습니다/);
  const f = firstFiling('individual', '2026-08-01', '2027-02-01');
  assert.equal(f.first_vat.date, '2027-01-25');
});

test('B1. 개업 2024년·오늘 2026년이면 첫 신고 안내를 넣지 않는다', () => {
  assert.ok(!runR('R4').report.report.actions.some(x => x.id.startsWith('ACT-FIRST-FILING')));
  assert.ok(!action(runPath(Q.Q3).report)); // 2024-01-02 개업 개인
  assert.ok(!action(runPath({ ...Q.Q3, G3: { start_date: '2024-09-02' } }).report));
  assert.ok(!action(runPath({ ...Q.Q2, G3: { start_date: '2024-09-02' } }).report));
});

// ---------- B2. 감면 엔진의 사업연도 라벨 ----------
test('B2. 감면 엔진은 종료연도 라벨로 과세연도·매출 키·첫 사업연도 연환산을 해석한다(6월·3월 결산)', () => {
  const ctx = { rules, now: NOW };
  const six = checkStartupTaxReduction({ ...BASE, startup_date: '2026-12-21', fiscal_year_end_month: 6, revenue_by_year: { 2027: 50000000 } }, ctx);
  assert.equal(six.result.period?.start ?? six.result.scenarios?.[0]?.period?.start, '2027');
  const y6 = (six.result.years || six.result.scenarios[0].years).find(y => y.year === '2027');
  assert.ok(y6, '2027 사업연도 행');
  assert.ok(!(six.result.years || six.result.scenarios[0].years).some(y => y.year === '2026'));
  const three = checkStartupTaxReduction({ ...BASE, startup_date: '2026-05-11', fiscal_year_end_month: 3, revenue_by_year: { 2027: 50000000, 2028: 90000000 } }, ctx);
  assert.equal(three.result.period.start, '2027');
  assert.equal(fiscalYearLabel('2026-03-31', 3), 2026);
  assert.equal(fiscalYearLabel('2026-04-01', 3), 2027);
  // 진단서: 3월 결산 법인의 매출 키·감면 과세연도·신고 기한이 같은 사업연도
  const prefill = [{ question_id: 'G3', answer: { start_date: '2026-12-21', fiscal_year_end_month: 3 }, user_quote: '12월 21일 설립, 3월 결산입니다.' }];
  const r = runPath({ ...Q.Q5, A5: { revenue_y1: 30000000, revenue_y2: 200000000 } }, 'all', { prefill }).report;
  const out = r.engine_outputs.reduction.find(x => x.main && x.entity === 'corporation').output;
  assert.deepEqual(out.inputs_echo.revenue_by_year, { 2027: 30000000, 2028: 200000000 });
  assert.equal(out.result.period.start, '2027');
  assert.match(action(r), /첫 사업연도를 2027-03-31에 끝낸다고 보면 법인세 신고 기한은 2027-06-30/);
  assert.match(r.report_markdown, /\| 2027 \| [^\n]*연환산/);
  assert.ok(!/\| 2026 \| /.test(r.report_markdown));
});

test('B2. 벤처확인 대안 비교 연도도 법인 사업연도 라벨을 쓴다', () => {
  const v = checkStartupTaxReduction({ ...BASE, startup_date: '2026-12-21', fiscal_year_end_month: 6 }, { rules, now: NOW }).result.venture_alternative;
  assert.equal(v.assumed_years[0], '2027');
  const v12 = checkStartupTaxReduction({ ...BASE, startup_date: '2026-12-21' }, { rules, now: NOW }).result.venture_alternative;
  assert.equal(v12.assumed_years[0], '2026');
});

test('B2. 개인·법인 동시 비교에서 결산월이 12월이 아니면 첫 소득 연도 설명에 두 기준을 함께 적는다', () => {
  const prefill = [{ question_id: 'G3', answer: { start_date: '2027-08-02', fiscal_year_end_month: 6 }, user_quote: '8월 2일 개업 예정, 법인이면 6월 결산입니다.' }];
  const r = runPath({ ...PATHS.p1, G1: { situation: 'pre_undecided' }, G3: { start_date: '2027-08-02' }, A3: { largest_shareholder: 'yes_solo' }, B1: { annual_profit: 30000000 }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, 'all', { prefill }).report;
  const corp = r.engine_outputs.reduction.find(x => x.main && x.entity === 'corporation').output;
  assert.equal(corp.result.period.start, '2028');
  assert.match(r.report_markdown, /첫 소득이 발생한 과세연도를 창업연도\(개인 2027년, 법인 2028년에 끝나는 사업연도\)로 가정했습니다/);
});

// ---------- B3. 잘못된 now·입력 ----------
test('B3. ctx.now가 null·잘못된 Date면 현재 시각으로 처리하고, fiscalYearLabel은 입력을 검사한다', () => {
  const today = seoulToday();
  for (const bad of [null, new Date('x'), 'not-a-date', 0 / 0]) {
    assert.equal(seoulToday(/** @type {any} */ (bad)), today);
    assert.equal(seoulYear(/** @type {any} */ (bad)), Number(today.slice(0, 4)));
  }
  const r = runPath(Q.Q5, 'all', {}, { ...ictx, now: /** @type {any} */ (new Date('invalid')) }).report;
  assert.equal(r.type, 'report');
  assert.throws(() => fiscalYearLabel('2026-13-01', 6), RangeError);
  assert.throws(() => fiscalYearLabel('abc', 6), RangeError);
  assert.equal(fiscalYearLabel('2026-08-01', 0), 2026); // 결산월이 잘못되면 12월
  assert.equal(fiscalYearLabel('2026-08-01', 13), 2026);
  assert.equal(fiscalYearLabel('2026-08-01', 6), 2027);
});

// ---------- B4. 공유 객체 오염 ----------
test('B4. 진단서 문장 치환은 요청별 복사본에만 하고 트리 원본과 다음 진단에 남지 않는다', () => {
  const before = JSON.stringify(TREE.actions);
  const a = action(runPath(Q.Q5, 'all', { prefill: [{ question_id: 'G3', answer: { start_date: '2026-12-21', fiscal_year_end_month: 6 }, user_quote: '6월 결산' }] }).report);
  const b = action(runPath(PATHS.p1).report);
  assert.match(a, /2027-06-30/);
  assert.ok(!b.includes('첫 사업연도') && b.includes('2027-03-02'));
  assert.equal(JSON.stringify(TREE.actions), before);
  assert.match(TREE.actions['ACT-FIRST-FILING-CORP'].text, /\{vat_label\}/);
});

// ---------- C1. 확정 문장 ----------
test('C1. 확정 문장 반영', async () => {
  const A = TREE.actions, R = TREE.report;
  assert.equal(A['ACT-FIRST-FILING-CORP'].pre_next, '그 전에 예정 기간({S}~{P})이 있습니다. 직전 과세기간({prevS}~{prevE})의 공급가액이 {threshold} 이상이면 {pvat}까지 예정신고하세요. {threshold} 미만이면 세무서가 직전 과세기간 납부세액의 {ratio}를 예정고지합니다. 다만, 징수할 금액이 {min} 미만이면 징수하지 않습니다.');
  assert.equal(R.first_filing.simple_past, '간이과세자라면 첫 부가가치세 확정신고 기한은 {date}로, 이미 지났습니다. 해당 기한에 신고했는지 확인해 주세요.');
  assert.equal(R.consult_fees.monthly_entity, '지금 계약하시면 직전 사업연도 매출을 기준으로 월 기장료를 정합니다({entity} 월 {amount}부터, 부가가치세 별도)');
  assert.equal(UNCONFIRMED_NOTICE, '같은 내용을 다시 보내지 마시고 전화 02-2088-2270으로 문의해 주세요.');
  assert.match(rules.values.vat_preliminary_notice_min.note, /징수하지 않음/);
  const t = await postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))), timeoutMs: 10 });
  assert.equal(t.reason, '상담 접수 서버가 15초 안에 응답하지 않았습니다. 접수됐는지 확인할 수 없습니다. 같은 내용을 다시 보내지 마시고 전화 02-2088-2270으로 문의해 주세요.');
  const b = await postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: async () => new Response('', { status: 200 }) });
  assert.equal(b.reason, '접수 확인 불가: 상담 서버의 응답으로는 접수됐는지 확인할 수 없습니다. 같은 내용을 다시 보내지 마시고 전화 02-2088-2270으로 문의해 주세요.');
  _resetCalcSubmitted();
  let release; const gate = new Promise(r => (release = r));
  const c = calcCtx(async () => { await gate; return okRes(); });
  const p = Promise.all([sendConsult({ content: '상담', ...consent }, c), sendConsult({ content: '상담', ...consent }, c)]);
  release();
  const [, dup] = await p;
  assert.deepEqual(dup.error.fixes, ['처음 보낸 요청의 접수 결과를 기다려 주세요. 같은 요청을 다시 보내지 않았습니다.']);
  assert.equal((await sendConsult({ content: '상담', ...consent }, c)).message, '같은 내용의 상담 요청이 이미 접수되어 다시 보내지 않았습니다. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.');
  _resetCalcSubmitted();
  await sendConsult({ content: '상담2', ...consent }, calcCtx(async () => new Response('', { status: 200 })));
  const rep = await sendConsult({ content: '상담2', ...consent }, calcCtx(async () => okRes()));
  assert.deepEqual(rep.error.fixes, ['앞선 요청이 접수됐는지 확인하지 못해 다시 보내지 않았습니다. 같은 내용을 다시 보내지 마시고 전화 02-2088-2270으로 문의해 주세요.']);
  _resetSubmitted();
  const iargs = { state: runPath(Q.Q2).report.state, ...consent };
  await requestInterviewConsult(iargs, intCtx(async () => new Response('', { status: 200 })));
  assert.equal((await requestInterviewConsult(iargs, intCtx(async () => okRes()))).error.message, '앞선 상담 신청이 접수됐는지 확인하지 못했습니다.');
});
