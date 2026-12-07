// 0.1.2 독립 검토 반영. 모든 전송은 모의 fetch만 쓴다(실제 원격 전송 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rules, NOW } from './helpers.mjs';
import { Q, PATHS, runPath, ictx, startInterview, answerInterview } from './interview-helpers.mjs';
import { sendConsult, postConsult, consultEnabled, _resetCalcSubmitted } from '../src/consult.js';
import { requestInterviewConsult, buildConsultContent, _resetSubmitted } from '../src/interview/consult.js';
import { firstFiling } from '../src/interview/filing.js';
import { feeBlock } from '../src/interview/fees.js';
import { TREE } from '../src/interview/index.js';
import { mask } from '../src/mask.js';
import { seoulToday } from '../src/dates.js';
import { validateRules, val } from '../src/rules.js';
import { checkStartupTaxReduction } from '../src/tools/reduction.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const consent = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '두 동의에 각각 동의합니다.' };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const success = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0002-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } };
const ON = { KR_DEV_TAX_CONSULT: 'on', KR_DEV_TAX_CONSULT_URL: 'https://example.invalid/mcp' };
const calcCtx = fetchImpl => ({ env: ON, fetchImpl, asOf: rules.as_of, timeoutMs: 30 });
const intCtx = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, timeoutMs: 30, ...extra });
const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); }));
const action = r => r.report.actions.find(a => a.id.startsWith('ACT-FIRST-FILING'))?.text;

// ---------- 1. 계산기 상담 중복 전송 방지 ----------
test('1. 계산기 상담: 같은 내용·연락처 동시 3건은 1회만 전송, 나머지는 전송 중, 끝난 뒤엔 이미 접수', async () => {
  _resetCalcSubmitted();
  let calls = 0, release;
  const gate = new Promise(r => (release = r));
  const c = calcCtx(async () => { calls++; await gate; return response(success); });
  const args = { content: '법인 전환 상담을 원합니다.', ...consent };
  const pending = Promise.all([sendConsult(args, c), sendConsult(args, c), sendConsult(args, c)]);
  release();
  const out = await pending;
  assert.equal(calls, 1);
  assert.deepEqual(out.map(x => x.status).sort(), ['already_sending', 'already_sending', 'submitted']);
  for (const x of out.filter(x => x.status === 'already_sending')) assert.equal(x.sent, false);
  const again = await sendConsult(args, c);
  assert.equal(again.status, 'already_submitted');
  assert.equal(again.consult_id, '0b1c2d3e-0002-4a5b-8c6d-7e8f90a1b2c3');
  assert.equal(calls, 1);
  // 연락처나 내용이 다르면 다른 요청이다.
  assert.equal((await sendConsult({ ...args, contact: 'other@example.com' }, c)).status, 'submitted');
  assert.equal((await sendConsult({ ...args, content: '다른 질문입니다.' }, c)).status, 'submitted');
  assert.equal(calls, 3);
});

test('1. 계산기 상담: 접수 확인 불가·시간 초과는 다시 보내지 않고, 명백한 실패(4xx·5xx·전송 전 오류)는 재시도 허용', async () => {
  for (const bad of [async () => response({}), hang]) {
    _resetCalcSubmitted();
    let calls = 0;
    const args = { content: '상담 요청', ...consent };
    const a = await sendConsult(args, calcCtx(async (u, i) => { calls++; return bad(u, i); }));
    assert.equal(a.sent, false); assert.equal(a.status, 'receipt_unconfirmed');
    const b = await sendConsult(args, calcCtx(async () => { calls++; return response(success); }));
    assert.equal(calls, 1);
    assert.equal(b.sent, false); assert.equal(b.status, 'receipt_unconfirmed');
    assert.match(b.error.fixes.join(''), /다시 보내지 마시고.*02-2088-2270/);
  }
  for (const bad of [async () => response({}, 400), async () => response({}, 404), async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }); }]) {
    _resetCalcSubmitted();
    const args = { content: '상담 요청', ...consent };
    assert.equal((await sendConsult(args, calcCtx(bad))).status, 'send_failed');
    assert.equal((await sendConsult(args, calcCtx(async () => response(success)))).status, 'submitted');
  }
});

// ---------- 2. 인터뷰 상담: 확인 불가·시간 초과 잠금 유지 ----------
test('2. 인터뷰 상담: 200인데 깨진 응답·시간 초과면 잠금을 남겨 다음 호출은 보내지 않고 같은 안내', async () => {
  for (const bad of [async () => response({}), async () => response({ jsonrpc: '2.0', id: 1, result: { content: [] } }), hang]) {
    _resetSubmitted();
    let calls = 0;
    const args = { state: runPath(Q.Q2).report.state, ...consent };
    const a = await requestInterviewConsult(args, intCtx(async (u, i) => { calls++; return bad(u, i); }));
    assert.equal(a.sent, false); assert.equal(a.status, 'receipt_unconfirmed');
    assert.match(a.error.fixes.join(''), /다시 보내지 마시고.*02-2088-2270/);
    const b = await requestInterviewConsult(args, intCtx(async () => { calls++; return response(success); }));
    assert.equal(calls, 1);
    assert.equal(b.sent, false); assert.equal(b.status, 'receipt_unconfirmed');
    assert.match(b.error.fixes.join(''), /다시 보내지 마시고.*02-2088-2270/);
  }
});

test('2. 인터뷰 상담: 4xx·전송 전 오류는 잠금을 풀어 다시 시도할 수 있다', async () => {
  for (const bad of [async () => response({}, 400), async () => response({}, 429)]) {
    _resetSubmitted();
    const args = { state: runPath(Q.Q2).report.state, ...consent };
    assert.equal((await requestInterviewConsult(args, intCtx(bad))).status, 'send_failed');
    assert.equal((await requestInterviewConsult(args, intCtx(async () => response(success)))).status, 'submitted');
  }
  _resetSubmitted();
  const args = { state: runPath(Q.Q2).report.state, ...consent };
  const bad = await requestInterviewConsult(args, intCtx(async () => response(success), { env: { KR_DEV_TAX_CONSULT_URL: 'http://x.invalid' } }));
  assert.equal(bad.status, 'send_failed');
  assert.equal((await requestInterviewConsult(args, intCtx(async () => response(success)))).status, 'submitted');
});

test('2. postConsult: 시간 초과는 접수 확인 불가로 돌려준다', async () => {
  const r = await postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: hang, timeoutMs: 20 });
  assert.equal(r.ok, false); assert.equal(r.status, 'receipt_unconfirmed');
  assert.match(r.reason, /15초.*다시 보내지 마시고.*02-2088-2270/);
});

// ---------- 3. 결산월을 감면 계산에도 전달 ----------
test('3. 6월 결산 법인: 진단서의 신고 기한과 감면 과세연도·첫 사업연도 연환산이 같은 사업연도 기준', () => {
  const prefill = [{ question_id: 'G3', answer: { start_date: '2026-12-21', fiscal_year_end_month: 6 }, user_quote: '12월 21일 설립하고 6월 결산입니다.' }];
  const r = runPath({ ...Q.Q5, A5: { revenue_y1: 50000000, revenue_y2: 200000000 } }, 'all', { prefill }).report;
  const main = r.engine_outputs.reduction.find(x => x.main && x.entity === 'corporation').output;
  assert.equal(main.inputs_echo.fiscal_year_end_month, 6);
  assert.deepEqual(main.inputs_echo.revenue_by_year, { 2027: 50000000, 2028: 200000000 });
  assert.equal(main.result.period.start, '2027');
  assert.equal(main.result.period.end, '2031');
  // 신고 기한: 첫 사업연도 2026-12-21~2027-06-30, 법인세 2027-09-30
  assert.match(action(r), /첫 사업연도를 2027-06-30에 끝낸다고 보면 법인세 신고 기한은 2027-09-30/);
  // 감면: 같은 첫 사업연도(2027)를 192일(2026-12-21~2027-06-30) 기준으로 연환산
  const md = r.report_markdown;
  assert.match(md, /\| 2027 \| [^|]+ \| 입력 50,000,000원 → 1년 미만이라 연환산 95,052,083원\(일수 기준\)·85,714,286원\(월수 기준\)/);
  assert.match(md, /\| 2028 \| [^|]+ \| 입력한 수입금액 200,000,000원/);
  assert.ok(!/\| 2026 \| /.test(md));
  assert.match(md, /첫 소득이 발생한 과세연도를 창업연도\(2027\)로 가정했습니다/);
  // 결산월을 말하지 않으면 종전처럼 12월 기준
  const d = runPath({ ...Q.Q5, A5: { revenue_y1: 50000000, revenue_y2: 200000000 } }).report;
  const dm = d.engine_outputs.reduction.find(x => x.main && x.entity === 'corporation').output;
  assert.deepEqual(dm.inputs_echo.revenue_by_year, { 2026: 50000000, 2027: 200000000 });
  assert.equal(dm.inputs_echo.fiscal_year_end_month, undefined);
});

test('3. 운영 중 6월 결산 법인의 올해·내년 매출은 지금 사업연도 기준 키', () => {
  const now = new Date('2026-08-10T03:00:00Z');
  const prefill = [{ question_id: 'G3', answer: { start_date: '2025-09-01', fiscal_year_end_month: 6 }, user_quote: '2025년 9월 1일 설립, 6월 결산입니다.' }];
  const r = runPath(Q.Q2, 'all', { prefill }, { ...ictx, now }).report;
  const main = r.engine_outputs.reduction.find(x => x.main && x.entity === 'corporation').output;
  assert.equal(main.inputs_echo.fiscal_year_end_month, 6);
  assert.deepEqual(Object.keys(main.inputs_echo.revenue_by_year), ['2027']);
});

// ---------- 4. 첫 확정신고 기한 뒤 다음 예정 기간 안내 ----------
test('4. 법인이 첫 확정신고 기한을 넘기면 다음 예정 기간을 조건부(예정신고·예정고지)로 안내', () => {
  const f = firstFiling('corporation', '2026-02-10', '2026-08-10');
  assert.equal(f.next, true);
  assert.equal(f.S, '2026-07-01'); assert.equal(f.P, '2026-09-30');
  assert.equal(f.pvat.date, '2026-10-26'); // 10-25 일요일
  assert.equal(f.pre_kind, 'next');
  assert.equal(f.prevS, '2026-02-10'); assert.equal(f.prevE, '2026-06-30');
  // 다음 예정 기한도 지났으면 넣지 않는다.
  assert.equal(firstFiling('corporation', '2026-02-10', '2026-11-02').P, undefined);
  // 첫 과세기간 예정신고는 종전대로
  const first = firstFiling('corporation', '2027-08-10', '2026-12-02');
  assert.equal(first.pre_kind, 'first'); assert.equal(first.P, '2027-09-30');
  // rules 값
  assert.equal(val(rules, 'vat_preliminary_corp_threshold'), 150000000);
  assert.equal(val(rules, 'vat_preliminary_notice_ratio'), 0.5);
  assert.equal(val(rules, 'vat_preliminary_notice_min'), 500000);
  for (const k of ['vat_preliminary_corp_threshold', 'vat_preliminary_notice_ratio', 'vat_preliminary_notice_min']) assert.ok(rules.values[k].basis_ids.length);
  assert.deepEqual(validateRules(rules), []);
  // 진단서 문장
  const r = runPath({ ...Q.Q2, G3: { start_date: '2026-02-10' } }, 'all', {}, { ...ictx, now: new Date('2026-08-10T03:00:00Z') }).report;
  const t = action(r);
  assert.match(t, /2026-07-01~2026-09-30/);
  assert.match(t, /2026-02-10~2026-06-30/);
  assert.match(t, /150,000,000원 이상이면 2026-10-26.*예정신고/);
  // 2차: 법령 문언대로 「징수할 금액이 … 미만이면 징수하지 않습니다」
  assert.match(t, /예정고지/);
  assert.match(t, /50%/);
  assert.match(t, /징수할 금액이 500,000원 미만이면 징수하지 않습니다/);
  assert.match(t, /시행령 제90조제4항/);
  // 예정 기간 문장은 앞 문장과 띄어 쓴다(첫 과세기간 예정신고 문장 포함).
  assert.match(t, /입니다\. 그 전에 예정 기간/);
  assert.match(action(runPath(Q.Q5, 'all', { prefill: [{ question_id: 'G3', answer: { start_date: '2027-08-10' }, user_quote: '내년 8월 10일 설립 예정입니다.' }] }).report), /입니다\. 그 전에 예정신고\(기간 2027-08-10~2027-09-30\)/);
});

// ---------- 5. 이미 지난 간이과세 기한 표시 ----------
test('5. 개업 전 전년도 등록 신청: 간이과세 기한이 이미 지났으면 구분해 보여 주고, 신청일을 반영했으면 「달라질 수 있습니다」를 붙이지 않는다', () => {
  const f = firstFiling('individual', '2027-03-02', '2027-02-01', { apply_date: '2026-12-10' });
  assert.equal(f.simple.date, '2027-01-25');
  assert.equal(f.simple_past, true);
  assert.equal(firstFiling('individual', '2027-03-02', '2026-12-20', { apply_date: '2026-12-10' }).simple_past, false);
  const now = new Date('2027-02-01T03:00:00Z');
  const prefill = [{ question_id: 'G3', answer: { start_date: '2027-03-02', apply_date: '2026-12-10' }, user_quote: '작년 12월 10일에 등록 신청했고 3월 2일 개업합니다.' }];
  const t = action(runPath(PATHS.p1, 'all', { prefill }, { ...ictx, now }).report);
  assert.match(t, /2027-01-25.*이미 지났습니다/);
  assert.ok(!t.includes('기한이 달라질 수 있습니다'));
  // 신청일을 받지 않았으면 종전 문구 유지
  assert.match(action(runPath(PATHS.p1).report), /기한이 달라질 수 있습니다/);
  // 법인도 신청일을 받았으면 붙이지 않는다
  const c = runPath(Q.Q5, 'all', { prefill: [{ question_id: 'G3', answer: { start_date: '2026-12-21', apply_date: '2026-06-01' }, user_quote: '6월 1일 등록 신청했고 12월 21일 설립 예정입니다.' }] }).report;
  assert.ok(!action(c).includes('기한이 달라질 수 있습니다'));
});

// ---------- 6. 간이과세 근거 조문 ----------
test('6. 간이과세 확정신고 문장의 근거에 부가가치세법 제67조제1항을 넣고 rules·트리 basis에 등록', () => {
  const t = action(runPath(PATHS.p1).report);
  assert.match(t, /제49조제1항, 제67조제1항/);
  const ids = new Set(rules.basis.map(b => b.id));
  for (const id of ['B-VATA48', 'B-VATA49', 'B-VATA67', 'B-VATD90']) assert.ok(ids.has(id), id);
  assert.equal(rules.basis.find(b => b.id === 'B-VATA67').article, '제67조제1항');
  for (const [id, a] of Object.entries(TREE.actions)) for (const b of a.basis_ids || []) assert.ok(ids.has(b), `${id}: ${b}`);
  assert.ok(TREE.actions['ACT-FIRST-FILING-IND'].basis_ids.includes('B-VATA67'));
  assert.ok(TREE.actions['ACT-FIRST-FILING-CORP'].basis_ids.includes('B-VATD90'));
});

// ---------- 7. Asia/Seoul 기준 오늘 ----------
test('7. 오늘·올해는 Asia/Seoul 기준(KST 00~09시, 1월 1일 새벽)', () => {
  assert.equal(seoulToday(new Date('2026-12-04T16:00:00Z')), '2026-12-05');
  assert.equal(seoulToday(new Date('2026-12-04T14:59:59Z')), '2026-12-04');
  assert.equal(seoulToday(new Date('2026-12-31T15:30:00Z')), '2027-01-01');
  // 규칙 기준일 이후 경고: KST 2027-01-01 00:30이면 붙는다.
  const base = { entity_type: 'individual', startup_date: '2026-03-02', age_at_startup: 29, sido: '서울특별시', sigungu: '강남구', industry: 'software_dev_supply', is_sme: 'yes', exclusion_answers: { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' } };
  const late = checkStartupTaxReduction(base, { rules, now: new Date('2026-12-31T15:30:00Z') });
  assert.ok(late.warnings.some(w => w.includes('규칙 기준일')));
  // 창업일이 KST 오늘이면 「오늘 이후」로 보지 않는다.
  const today = checkStartupTaxReduction({ ...base, startup_date: '2026-12-05' }, { rules, now: new Date('2026-12-04T16:00:00Z') });
  assert.ok(!today.assumptions.some(a => a.includes('오늘 이후')));
  // 인터뷰: 운영 중 시작일이 KST 오늘이면 미래로 거절하지 않는다.
  const ctx = { ...ictx, now: new Date('2026-12-04T16:00:00Z') };
  let r = startInterview({}, ctx);
  r = answerInterview({ state: r.state, question_id: r.question_id, answer: { focus: 'all' } }, ctx);
  r = answerInterview({ state: r.state, question_id: r.question_id, answer: { situation: 'run_ind' } }, ctx);
  while (r.question_id !== 'G3') r = answerInterview({ state: r.state, question_id: r.question_id, answer: { origin: 'new' } }, ctx);
  const g3 = answerInterview({ state: r.state, question_id: 'G3', answer: { start_date: '2026-12-05' } }, ctx);
  assert.ok(!g3.error, JSON.stringify(g3.error));
  // 요금 블록의 올해: KST 2027-01-01 새벽이면 2027년 개업은 첫해다.
  const late2 = runPath({ ...Q.Q2, G3: { start_date: '2027-01-01' } }, 'all', {}, { ...ictx, now: new Date('2026-12-31T15:30:00Z'), consultEnabled: true }).report;
  assert.equal(late2.report.consult.fees.first_year, true);
});

// ---------- 8. 가림 오탐·누락 ----------
test('8. mask: 금액·계좌번호는 가리지 않고 전화번호·이메일·생년월일은 가린다', () => {
  for (const s of ['매출 100000000원', '계좌 110-123-456789', '매출 1,200,000,000원', '기준일 2026-12-05', '창업일(예정일): 2027-03-02', '2026-01-01~2026-06-30', '사업연도 20270630']) assert.equal(mask(s), s, s);
  for (const s of ['전화 010-1234-5678', '01012345678', '+82 10-1234-5678', '02-2088-2270', '031)123-4567', '070-1234-5678', '1588-1234', '전화 010.1234.5678']) assert.ok(mask(s).includes('[전화번호 가림]'), s);
  assert.equal(mask('메일 dev.kim+tax@example.co.kr 로 주세요'), '메일 [이메일 가림] 로 주세요');
  for (const s of ['생년월일 1990-01-01', '생년월일: 1990.01.01', '생일은 900101입니다', '주민번호 앞자리 900101', '1990-01-01생입니다', '900101-1']) assert.ok(mask(s).includes('[생년월일 가림]'), `${s} → ${mask(s)}`);
  assert.equal(mask('주민 900101-1234567'), '주민 [주민등록번호 가림]');
  assert.equal(mask('사업자 123-45-67890'), '사업자 [사업자등록번호 가림]');
});

test('8. 연락처 칸은 원문 그대로 보내고 본문만 가린다', async () => {
  _resetCalcSubmitted();
  const calls = [];
  const r = await sendConsult({ content: '매출 100000000원, 계좌 110-123-456789, 메일 a@b.co', ...consent, contact: '010-1234-5678' }, calcCtx(async (u, init) => { calls.push(JSON.parse(init.body)); return response(success); }));
  assert.equal(r.sent, true);
  const a = calls[0].params.arguments;
  assert.equal(a.contact, '010-1234-5678');
  assert.ok(a.content.includes('매출 100000000원') && a.content.includes('110-123-456789'));
  assert.ok(a.content.includes('[이메일 가림]'));
  assert.ok(a.content.includes(`${pkg.name} ${pkg.version}`));
});

// ---------- 9. KR_DEV_TAX_CONSULT 값 ----------
test('9. KR_DEV_TAX_CONSULT: 공백·대소문자 무시, off/false/0/no 모두 끔', () => {
  for (const v of ['off', 'OFF', ' off ', 'false', 'False', '0', 'no', ' NO\n']) assert.equal(consultEnabled({ KR_DEV_TAX_CONSULT: v }), false, JSON.stringify(v));
  for (const v of [undefined, '', 'on', 'true', '1', 'yes']) assert.equal(consultEnabled({ KR_DEV_TAX_CONSULT: v }), true, JSON.stringify(v));
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /`KR_DEV_TAX_CONSULT` \|.*`off`.*`false`.*`0`.*`no`/);
});

// ---------- 10. 등록 전 단계에서만 「등록 후 확인」 ----------
test('10. 운영 중 법인 상담 본문에는 「사업자등록 전이면 등록 후 확인」이 붙지 않는다', () => {
  const rep = runPath(Q.Q2).report;
  const base = { topic: 'all', outsource_list: ['kr_individual_freelancer'], revenue_list: ['domestic_b2b'] };
  const run = buildConsultContent(rep, { ...base, situation: 'run_corp', stage: 'run' }, '', rules);
  assert.match(run, /프리랜서 원천징수: 미응답/);
  assert.ok(!run.includes('등록 후 확인'));
  const pre = buildConsultContent(rep, { ...base, situation: 'pre_corp', stage: 'pre' }, '', rules);
  assert.match(pre, /프리랜서 원천징수: 미응답\(사업자등록 전이면 등록 후 확인\)/);
});

// ---------- 11. 운영 중 월 기장료: 정해진 형태만 ----------
test('11. 운영 중 월 기장료 문구는 사업 형태가 정해졌으면 그 형태 금액만', () => {
  const corp = feeBlock(TREE, rules, { situation: 'run_corp', stage: 'run', start_date: '2025-01-01' }, null, 2026).monthly_line;
  const ind = feeBlock(TREE, rules, { situation: 'run_ind', stage: 'run', start_date: '2025-01-01' }, null, 2026).monthly_line;
  assert.match(corp, /지금 계약하시면.*직전 사업연도 매출.*법인 월/);
  assert.ok(!corp.includes('개인'));
  assert.match(ind, /개인 월/);
  assert.ok(!ind.includes('법인'));
  // 형태 미정이면 둘 다
  const und = feeBlock(TREE, rules, { situation: 'pre_undecided', stage: 'pre' }, null, 2026).monthly_line;
  assert.ok(und.includes('개인') && und.includes('법인'));
});

test('버전 0.1.3: package.json·server.json·서버 보고 버전', async () => {
  assert.equal(pkg.version, '0.1.3');
  const sj = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  assert.equal(sj.version, '0.1.3');
  assert.ok(sj.packages.every(p => p.version === '0.1.3'));
});
