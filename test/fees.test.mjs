// 진단서 ⑥ 요금 구간·첫 달 확인 항목·법인 연결 문장·대시보드 예시(대표 결정 2026-12-02).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, NOW, FORBIDDEN, stripAllowed } from './helpers.mjs';
import { PATHS, NEW_ANSWERS, ictx, startInterview, answerInterview, Q, Q4_PREFILL } from './interview-helpers.mjs';
import { TREE } from '../src/interview/index.js';
import { monthlyFee, settlementFee, shortWon, firstMonthItems } from '../src/interview/fees.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';

const E = 1e8;
const ON = { ...ictx, consultEnabled: true };
const OFF = { ...ictx, env: { KR_DEV_TAX_CONSULT: 'off' }, consultEnabled: false };
const C = TREE.report;
const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);

/** 상담 켜짐 상태로 끝까지 답한다. start: startInterview 인자(topic, prefill) */
function run(answers, ctx = ON, start = {}) {
  let r = startInterview(start, ctx);
  for (let i = 0; i < 40 && r.type === 'question'; i++) {
    const a = answers[r.question_id] ?? NEW_ANSWERS[r.question_id] ?? (r.question_id === 'G0' ? { focus: 'all' } : undefined);
    if (a === undefined) throw new Error(`답 없음: ${r.question_id}`);
    r = answerInterview({ state: r.state, question_id: r.question_id, answer: a }, ctx);
    if (r.error) throw new Error(JSON.stringify(r.error));
  }
  return r;
}
const six = r => r.report_markdown.split('## ⑥')[1].split('## ⑦')[0];
/** 요금 블록에서 결산·세무조정료 줄 */
const settleLine = f => f.lines.find(x => x.startsWith('결산·세무조정료'));

// Q2~Q5 사례와 Q4_PREFILL은 interview-helpers.mjs로 옮겼다(다른 테스트 파일에서 이 파일을 가져오면 테스트가 두 번 돈다).

test('요금 데이터: 기준일 2026-12-01, 요율표 §4 금액과 구간이 그대로 옮겨졌다', () => {
  assert.equal(rules.fees.as_of, '2026-12-01');
  assert.deepEqual(rules.fees.monthly.individual.map(x => x.amount), [80000, 100000, 120000, 140000, 180000, 240000, 300000]);
  assert.deepEqual(rules.fees.monthly.corporation.map(x => x.amount), [150000, 180000, 200000, 230000, 300000, 400000, 550000, 750000, 1000000]);
  assert.deepEqual(rules.fees.starting_from, { individual: 80000, corporation: 150000 });
  assert.equal(rules.fees.dashboard_monthly, 50000);
});

test('월 기장료 경계값: 개인 1억/1억1원/1.5억/1.5억1원, 법인 1억/1억1원/3억/3억1원/6억/6억1원, 최상위 구간', () => {
  const m = (e, r) => monthlyFee(rules, e, r).amount;
  assert.equal(m('individual', 0), 80000);
  assert.equal(m('individual', 1 * E), 80000);
  assert.equal(m('individual', 1 * E + 1), 100000);
  assert.equal(m('individual', 1.5 * E), 100000);
  assert.equal(m('individual', 1.5 * E + 1), 120000);
  assert.equal(m('individual', 3 * E), 120000);
  assert.equal(m('individual', 6 * E + 1), 180000);
  assert.equal(m('individual', 20 * E + 1), 300000);
  assert.equal(monthlyFee(rules, 'individual', 20 * E + 1).at_least, true);
  assert.equal(m('corporation', 1 * E), 150000);
  assert.equal(m('corporation', 1 * E + 1), 180000);
  assert.equal(m('corporation', 3 * E), 180000);
  assert.equal(m('corporation', 3 * E + 1), 200000);
  assert.equal(m('corporation', 6 * E), 200000);
  assert.equal(m('corporation', 6 * E + 1), 230000);
  assert.equal(m('corporation', 50 * E + 1), 550000);
  assert.equal(m('corporation', 200 * E), 750000);
  assert.equal(m('corporation', 200 * E + 1), 1000000);
  assert.equal(monthlyFee(rules, 'corporation', 3 * E + 1).label, '3억원 초과 6억원 이하');
});

test('결산·세무조정료 산식 검산: 요율표 §2 실효값(1억 60만·3억 95만·5억 125만 등), §3(1.5억 45만·3억 66만 등)', () => {
  const s = (e, r) => settlementFee(rules, e, r).amount;
  const corp = { 1: 600000, 2: 775000, 3: 950000, 4: 1100000, 5: 1250000, 10: 2000000, 20: 2900000, 30: 3600000, 50: 5000000, 100: 7000000 };
  for (const [k, v] of Object.entries(corp)) assert.equal(s('corporation', Number(k) * E), v, `법인 ${k}억`);
  assert.equal(s('corporation', 0.5 * E), 600000);
  const ind = { 0.7: 450000, 1.5: 450000, 3: 660000, 4: 770000, 6: 990000, 10: 1390000, 20: 2290000, 50: 4090000, 60: 4490000 };
  for (const [k, v] of Object.entries(ind)) assert.equal(s('individual', Number(k) * E), v, `개인 ${k}억`);
  // 구간 경계 연속(1원 넘을 때 천원 단위 반올림으로 같은 값)
  assert.equal(s('corporation', 3 * E + 1), 950000);
  assert.equal(s('individual', 1.5 * E + 1), 450000);
  // 법인 100억원 초과는 별도 산정, 매출 0은 무실적 행(법인은 총비용 1억원 이하 조건)
  assert.deepEqual(settlementFee(rules, 'corporation', 100 * E + 1), { kind: 'separate', amount: null, limit: 100 * E });
  assert.deepEqual(settlementFee(rules, 'corporation', 0), { kind: 'no_revenue', amount: 300000, cost_max: 1 * E });
  assert.deepEqual(settlementFee(rules, 'individual', 0), { kind: 'no_revenue', amount: 300000 });
  assert.equal(shortWon(50000), '5만원');
  assert.equal(shortWon(1 * E), '1억원');
  assert.equal(shortWon(300000), '30만원');
});

test('매출 모름(첫해 아님): 구간 계산 없이 「개인 월 8만원부터 / 법인 월 15만원부터(부가가치세 별도)」만', () => {
  const NOT_FIRST = { ...Q.Q4, G3: { start_date: '2025-02-03' } }; // 2025년 개업 개인, 청년이라 매출 질문이 없다
  const r = run(NOT_FIRST);
  const f = r.report.consult.fees;
  assert.equal(f.monthly, null);
  assert.equal(f.settlement, null);
  assert.deepEqual(f.lines, ['지금 계약하시면 직전 사업연도 매출을 기준으로 월 기장료를 정합니다(개인 월 8만원부터, 부가가치세 별도)', C.consult_fees.scope, C.consult_fees.filing_only.line, '재무 대시보드는 선택 사항이며 월 5만원이 추가됩니다.', '직원 수·사업장 추가 등 가산 항목과 전체 요금: https://insight.by' + 'ndtax.com/pricing']);
  assert.equal(f.footnote, null); // 개인 예정이면 자산 별도 협의 각주 없음
  assert.ok(!six(r).includes('결산·세무조정료'));
});

test('운영 중 매출: 현재 계약분 계산 없이 내년 1월 구간 안내(Q3 개인 4억)', () => {
  const r = run(Q.Q3);
  const f = r.report.consult.fees;
  assert.equal(f.entity, 'individual');
  assert.equal(f.lines[0], '지금 계약하시면 직전 사업연도 매출을 기준으로 월 기장료를 정합니다(개인 월 8만원부터, 부가가치세 별도)');
  assert.equal(settleLine(f), '결산·세무조정료(연 1회): 예상 770,000원. 해당 사업연도 확정 매출로 정하며 계약 전에 산식과 예상 금액을 안내합니다.');
  assert.equal(f.first_year, false);
});

const FIRST = amt => `월 기장료(창업 첫해, 가장 낮은 구간 적용): ${amt}원, 부가가치세 별도. 이듬해 1월에 직전 연도 실적으로 다시 정합니다.`;

test('신설·창업 첫해: 월 기장료는 예상 매출과 관계없이 가장 낮은 구간(요율표 §1), 법인 매출 0은 조정료를 조건부로(Q5)', () => {
  const r = run(Q.Q5);
  const f = r.report.consult.fees;
  assert.equal(f.entity, 'corporation');
  assert.equal(f.first_year, true);
  assert.equal(f.lines[0], FIRST('150,000'));
  assert.ok(r.report_markdown.includes('결산 전 잠정'));
  assert.equal(settleLine(f), '결산·세무조정료(연 1회): 매출이 없고 총비용이 1억원 이하이면 30만원. 해당 사업연도 확정 매출로 정합니다. 계약 전에 산식과 예상 금액을 받아보실 수 있습니다.');
  assert.equal(f.footnote, C.consult_fees.asset_note);
  assert.ok(six(r).includes(`※ ${C.consult_fees.asset_note}`));
  // 첫해 예상 매출 2억 법인: 월 기장료는 150,000원(가장 낮은 구간), 조정료는 2억으로 산식 계산(연환산 없음)
  const r2 = run({ ...Q.Q5, A5: { revenue_y1: 200000000, revenue_y2: null } });
  assert.equal(r2.report.consult.fees.lines[0], FIRST('150,000'));
  assert.equal(r2.report.consult.fees.monthly.amount, 150000);
  assert.ok(settleLine(r2.report.consult.fees).includes('예상 775,000원'));
  // 12월 21일 설립이라 첫 사업연도가 열흘 남짓이어도 연환산하지 않는다(입력 매출 그대로)
  const r3 = run({ ...Q.Q5, A5: { revenue_y1: 50000000, revenue_y2: null } });
  assert.ok(settleLine(r3.report.consult.fees).includes('예상 600,000원'));
  // 개인 예정이면 80,000원, 매출 질문이 없어도(청년) 첫해 월 기장료는 표시하고 조정료 줄은 없다
  const p1 = run(PATHS.p1).report.consult.fees;
  assert.equal(p1.lines[0], FIRST('80,000'));
  assert.equal(p1.settlement, null);
  // 운영 중이라도 창업연도가 올해(2026)이면 첫해: p4는 2026-01-05 개업, 예상 9천만
  const p4 = run(PATHS.p4).report.consult.fees;
  assert.equal(p4.first_year, true);
  assert.equal(p4.lines[0], FIRST('80,000'));
  assert.ok(settleLine(p4).includes('예상 450,000원'));
  // 개인·법인 미정이면 형태를 몰라 「부터」 줄
  const und = run({ ...PATHS.p1, G1: { situation: 'pre_undecided' }, A3: { largest_shareholder: 'yes_solo' }, B1: { annual_profit: 30000000 }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } });
  assert.equal(und.report.consult.fees.lines[0], '개인 월 8만원부터 / 법인 월 15만원부터(부가가치세 별도)');
});

test('청년 경로처럼 매출 질문이 없어도 대화 중 말씀하신 매출(prefill)이 있으면 그 값으로 계산한다(Q4 개인 7천만)', () => {
  // Q4는 2026년 개업이라 첫해: 월 기장료는 매출과 관계없이 80,000원, 조정료 줄은 매출을 알 때만
  const plain = run(Q.Q4);
  assert.equal(plain.report.consult.fees.monthly.amount, 80000);
  assert.equal(plain.report.consult.fees.settlement, null);
  const r = run(Q.Q4, ON, Q4_PREFILL);
  assert.equal(r.report.consult.fees.monthly.amount, 80000);
  assert.equal(r.report.consult.fees.first_year, true);
  assert.ok(settleLine(r.report.consult.fees).includes('예상 450,000원'));
});

test('1. 법인 연결 문장: 법인 예정·미정·전환 고민·전환, 또는 비교에서 법인이 유리할 때만', () => {
  const line = C.consult_continuity.line;
  assert.equal(line, '법인 설립·전환 자문부터 이후 법인 기장까지 같은 회계사가 이어서 맡습니다.');
  const has = r => r.report.consult.continuity === line && six(r).includes(line);
  assert.ok(has(run(Q.Q5)), 'pre_corp');
  assert.ok(has(run(Q.Q3)), 'run_ind');
  assert.ok(has(run(PATHS.p5)), 'ind_to_corp');
  assert.ok(has(run({ ...PATHS.p1, G1: { situation: 'pre_undecided' }, A3: { largest_shareholder: 'yes_solo' }, B1: { annual_profit: 30000000 }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } })), 'pre_undecided');
  assert.ok(!has(run(PATHS.p1)), 'pre_ind');
  assert.ok(!has(run(Q.Q2)), 'run_corp');
  assert.ok(!has(run(Q.Q4)), 'run_ind_stay(법인 계획 없음)');
  // 개인 예정이라도 개인·법인 비교에서 법인이 유리하면 넣고, 개인이 유리하면 넣지 않는다.
  const conv = p => run({ G1: { situation: 'pre_ind' }, B1: { annual_profit: p }, B2: { ceo_salary: 60000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, ON, { topic: 'conversion' });
  assert.ok(has(conv(150000000)));
  assert.ok(!has(conv(30000000)));
});

test('2. 첫 달 확인 항목: 장부·증빙·계약서로 확인할 것만 최대 3개, 법령 해석 항목 제외, 없으면 블록 생략', () => {
  const fm = C.consult_first_month;
  assert.equal(fm.intro, '기장을 맡기시면 첫 달에 장부와 증빙을 살펴 아래 항목을 확인합니다.');
  // ③ 순서 먼저, 그다음 ⑤
  const p3 = run(PATHS.p3).report.consult.first_month;
  assert.deepEqual(p3.items, ['원천징수 처리 여부', '해외 대금 입금 내역', '해외 결제대행사 정산 통화']);
  const q4 = run(Q.Q4).report.consult.first_month;
  assert.deepEqual(q4.items, ['앱마켓 국가별 정산 내역', '해외 외주 계약·작업 장소', '사업자등록 업종코드']);
  for (const k of ['p1', 'p2', 'p3', 'p4', 'p5']) assert.ok(run(PATHS[k]).report.consult.first_month.items.length <= fm.max);
  // 법령 해석이 필요한 확인 항목(조약 적용, 인구감소지역 목록 등)은 넣지 않는다.
  const titles = fm.items.map(x => x.title).join(' ');
  for (const w of ['조약', '인구감소', '감면', '고시']) assert.ok(!titles.includes(w), w);
  const law = [{ item: '수도권 인구감소지역 목록은 도구에 들어 있지 않습니다.' }, { item: '조세조약 적용 여부' }, { item: '재정경제부령으로 정하는 수령 방법의 범위' }];
  assert.deepEqual(firstMonthItems(TREE, [], law), []);
  assert.deepEqual(firstMonthItems(TREE, [{ id: 'ACT-REDUCTION-FILE' }, { id: 'ACT-WITHHOLDING-FIX' }], [{ item: '업종 선택과 사업자등록 업종코드' }]), ['원천징수 처리 여부', '사업자등록 업종코드']);
  // 해당 항목이 없으면 블록 자체가 없다.
  const none = run({ G1: { situation: 'pre_ind' }, B1: { annual_profit: 30000000 }, B2: { ceo_salary: 60000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, ON, { topic: 'conversion' });
  assert.equal(none.report.consult.first_month, null);
  assert.ok(!six(none).includes(fm.intro));
});

test('⑥ 배치: 안내 3줄 아래 → 법인 연결 → 첫 달 확인 → 요금 구간 → 대시보드 예시 → 상담 신청 문장', () => {
  const md = six(run(Q.Q3));
  const order = [C.consult_about[2], C.consult_continuity.line, C.consult_first_month.intro, '요금 구간(요금표 기준일 2026-12-01)', '재무 대시보드 화면 예시(가상 데모 회사, 실제 고객 데이터 아님): https://dashboard.by' + 'ndtax.com/?demo=1', C.consult_line.split('\n\n').pop()];
  const idx = order.map(x => md.indexOf(x));
  assert.ok(idx.every(i => i >= 0), JSON.stringify(idx));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
});

test('꺼짐 상태: ⑥·JSON 어디에도 법인 연결·첫 달·요금·대시보드 예시가 없다', () => {
  const r = run(Q.Q3, OFF);
  const c = r.report.consult;
  for (const k of ['continuity', 'first_month', 'fees', 'demo']) assert.ok(!(k in c), k);
  for (const s of [C.consult_continuity.line, C.consult_first_month.intro, '요금 구간', '월 기장료', C.consult_demo.url, C.consult_fees.pricing_url]) assert.ok(!r.report_markdown.includes(s), s);
});

test('① 3문장 규칙 유지, 새 문구 금지어 없음(URL 예외 두 주소만), 비교 표현·성과 숫자 없음', () => {
  for (const ans of [...Object.values(PATHS), ...Object.values(Q)]) {
    const r = run(ans);
    assert.ok(sentences(r.report.conclusion).length <= 3, r.report.conclusion);
    const md = six(r);
    assert.ok(FORBIDDEN.every(w => !stripAllowed(md).toLowerCase().includes(w.toLowerCase())), md);
    assert.ok(!stripAllowed(md).includes('http'), '허용 주소 밖 URL');
  }
  const all = JSON.stringify([C.consult_continuity, C.consult_first_month, C.consult_fees, C.consult_demo]);
  for (const w of ['다른 세무사', '타 세무', '보다 저렴', '최저', '%', '고객 수', '건 이상']) assert.ok(!stripAllowed(all).includes(w), w);
});

test('상담 전송 본문에 월 기장료 구간 한 줄이 들어간다', async () => {
  _resetSubmitted();
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0006-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } }) }; };
  const state = run(Q.Q2).state;
  await requestInterviewConsult({ state, contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '네, 개인정보 수집·이용에 동의하고 국외 이전에도 동의합니다.' }, { rules, now: NOW, env: {}, fetchImpl });
  const body = calls[0].params.arguments.content;
  assert.ok(body.includes('[요금 구간] 지금 계약하시면 직전 사업연도 매출을 기준으로 월 기장료를 정합니다(법인 월 15만원부터, 부가가치세 별도)'), body);
  // 매출을 모르면 시작 금액 줄
  _resetSubmitted();
  await requestInterviewConsult({ state: run({ ...Q.Q4, G3: { start_date: '2025-02-03' } }).state, contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '네, 개인정보 수집·이용에 동의하고 국외 이전에도 동의합니다.' }, { rules, now: NOW, env: {}, fetchImpl });
  assert.ok(calls[1].params.arguments.content.includes('[요금 구간] 지금 계약하시면 직전 사업연도 매출을 기준으로 월 기장료를 정합니다(개인 월 8만원부터, 부가가치세 별도)'));
});
