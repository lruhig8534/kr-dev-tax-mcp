// 3차 페르소나 시험(2026-12-02) 결함 1~7 회귀 테스트. 번호는 작업 지시의 항목 번호를 따른다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, NOW, FORBIDDEN, stripAllowed } from './helpers.mjs';
import { runPath, ictx, startInterview, answerInterview } from './interview-helpers.mjs';
import { R3P, R2_PREFILL, runR } from './persona3-cases.mjs';
import { TREE } from '../src/interview/index.js';
import { derive, cond, normalizeAnswer, presentQuestion } from '../src/interview/flow.js';
import { firstFiling, shiftWeekend } from '../src/interview/filing.js';

const ctx = { rules, now: NOW };
const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);
const CODE = /\b[A-Z]\d{1,2}[a-z]?\b|\bT-\d|[a-z]{2,}_[a-z_]+/g;
const ALL = () => [['R1', runR('R1').report], ['R2', runR('R2', 'all', R2_PREFILL).report], ['R4', runR('R4').report], ['R5', runR('R5', 'conversion').report]];
const A6T = TREE.question_titles.A6;

test('1. 벤처확인 「계획이 없어요」「준비 중」은 ⑤에 「잘 모르겠어요」로 적지 않는다(R4), 모름은 그대로 적는다', () => {
  const r4 = runR('R4').report;
  assert.ok(runR('R4').seq.includes('A6'));
  assert.ok(!r4.report.assumptions.some(a => a.item.startsWith(A6T)), JSON.stringify(r4.report.assumptions.filter(a => a.item.startsWith(A6T))));
  for (const status of ['planning', 'no']) {
    const r = runPath(q => ({ ...R3P.R4, A6: { venture_status: status } })[q.question_id] ?? Object.fromEntries(q.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null]))).report;
    assert.ok(!r.report.assumptions.some(a => a.item.startsWith(A6T)), status);
  }
  const unk = runPath(q => ({ ...R3P.R4, A6: { venture_status: 'unknown' } })[q.question_id] ?? Object.fromEntries(q.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null]))).report;
  assert.ok(unk.report.assumptions.some(a => a.item === `${A6T}(잘 모르겠어요)`));
  // 정규화: 확인받지 않았으면 확인일은 비우고 상태는 그대로 둔다.
  assert.deepEqual(normalizeAnswer(TREE, 'A6', {}, { venture_status: 'no' }).value, { venture_status: 'no', venture_date: null });
  assert.deepEqual(normalizeAnswer(TREE, 'A6', {}, { venture_status: '계획이 없어요' }).value, { venture_status: 'no', venture_date: null });
});

test('2. 지난해 이전에 세운 운영 중 법인은 벤처확인을 묻고(R2), 「이미 부여함」 스톡옵션은 비과세 안내를 유지한다', () => {
  const { seq, report } = runR('R2', 'all', R2_PREFILL);
  assert.ok(seq.includes('A6') && seq.length <= 12, seq.join(','));
  assert.ok(!report.report.assumptions.some(a => a.item.startsWith(A6T)));
  assert.ok(report.report.basis.some(b => b.result.includes('확인일이 기한 안에 있어')));
  const base = { topic: 'all', situation: 'run_corp', origin: 'new', sido: '서울특별시', sigungu: '성동구', age: 31, industry: 'software_dev_supply', largest_shareholder: 'yes' };
  assert.ok(cond(TREE.questions.A6.show_if, derive({ ...base, start_date: '2025-03-04' }, ctx)));
  assert.ok(!cond(TREE.questions.A6.show_if, derive({ ...base, start_date: '2026-03-04' }, ctx)), '올해 세운 청년 법인은 종전처럼 묻지 않음');
  const so = TREE.questions.C3.variants[0].fields.find(f => f.name === 'stock_option');
  assert.ok(so.options.some(o => o.value === 'granted' && o.label === '이미 부여함'));
  const dv = runPath({ G1: { situation: 'run_corp' }, G5: { revenue_types: ['domestic_b2b'] }, C2: { outsourcing_types: ['none'] }, C3: { rnd: 'no', stock_option: 'granted' }, A6: { venture_status: 'confirmed', venture_date: '2025-09' } }, 'devtax').report;
  const s1 = dv.engine_outputs.devtax.result.items.find(i => i.id === 'S-1');
  assert.ok(s1 && s1.todo.includes('제16조의2') && !s1.todo.includes('벤처기업 확인 여부를 먼저'), JSON.stringify(s1)); // 엔진 입력 yes(부여 계획 있음)와 같은 결과
  assert.ok(dv.report.traps.some(t => t.title === TREE.traps['T-21'].title), JSON.stringify(dv.report.traps.map(t => t.title)));
});

test('3. 순이익이 0 이하이면 결손 문장(①이나 ②), 숫자 없음, 이익이면 없음', () => {
  const L = TREE.report.loss_line;
  assert.ok(!/\d/.test(L));
  const r2 = runR('R2', 'all', R2_PREFILL).report;
  const where = r => r.report.conclusion.includes(L) || r.report.basis.some(b => b.result === L);
  assert.ok(where(r2));
  assert.ok(sentences(r2.report.conclusion).length <= 3);
  assert.ok(!where(runR('R2').report), '말하지 않으면 넣지 않음');
  const conv = p => runPath({ G1: { situation: 'run_ind' }, B0: { current_reduction_rate: '0' }, B1: { annual_profit: p }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 0, retained_plan: 'retain' } }, 'conversion').report;
  assert.ok(where(conv(-1000000)) && where(conv(0)));
  assert.ok(!where(conv(50000000)));
  assert.ok(!JSON.stringify(r2).includes('이월공제 기간'));
});

test('4. 업종 둘(R4): 두 번째 업종은 선택 항목, 하나라도 확인 필요 업종이면 ⑤에 구분경리 확인, 조문 번호 없음', () => {
  const q = presentQuestion(TREE, 'A2', { a_open: true });
  const f2 = q.fields.find(f => f.name === 'industry_second');
  assert.ok(f2 && f2.required === false && f2.enum[0] === 'none');
  assert.equal(normalizeAnswer(TREE, 'A2', {}, { industry: 'programming' }).value.industry_second, 'none');
  const r4 = runR('R4').report;
  const row = r4.report.assumptions_top.find(a => a.item === TREE.report.mixed_industry.item);
  assert.ok(row && row.why.includes('구분경리(업종별 장부 구분)가 필요할 수 있습니다'), JSON.stringify(r4.report.assumptions_top));
  assert.ok(!r4.report_markdown.includes('제143조'));
  const both = runPath(x => ({ ...R3P.R4, A2: { industry: 'programming', industry_second: 'software_dev_supply' } })[x.question_id] ?? Object.fromEntries(x.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null]))).report;
  assert.ok(!both.report.assumptions.some(a => a.item === TREE.report.mixed_industry.item));
});

test('5. ④ 수입금액 문단: 두 지역 경우의 결과가 같으면 한 번만 쓴다(R4)', () => {
  const t = runR('R4').report.report.traps.find(x => x.id === 'T-06');
  assert.ok(t, '수입금액 문단 있음');
  assert.equal(t.text.split('2026년은 수입금액').length - 1, 1, t.text);
  assert.ok(!t.text.includes('법인·수도권'), t.text);
});

test('6. 법인전환 주제: 감면율을 모르면 개업일·지역·나이를 묻고 엔진으로 지금 감면율을 정한다(R5), 상한 10 유지', () => {
  const { seq, report } = runR('R5', 'conversion');
  assert.deepEqual(seq, ['G1', 'B0', 'G3', 'G4', 'A1', 'A1a', 'B1', 'B2', 'B3']);
  assert.ok(seq.length <= TREE.limits.topic_max);
  assert.deepEqual(report.engine_outputs.conversion.filter(x => x.retained_mode === 'retain').map(x => x.reduction?.individual_rate ?? 0).filter((x, i, a) => a.indexOf(x) === i), [0.5, 1]);
  assert.ok(report.report.conclusion.includes('현재 개인사업 감면율은 50%'), report.report.conclusion);
  assert.ok(sentences(report.report.conclusion).length <= 3);
  assert.ok(!report.report.basis.some(b => b.result.includes('0% 또는 50%')));
  // 개업일·지역을 모르면 「알면 특정할 수 있습니다」
  const hint = runPath({ G1: { situation: 'run_ind' }, B0: { current_reduction_rate: 'unknown' }, G3: { start_date: null }, G4: { sido: 'unknown' }, A1: { age: null }, B1: { annual_profit: 150000000 }, B2: { ceo_salary: 60000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, 'conversion').report;
  const H = TREE.report.conversion_rate.hint;
  assert.ok(hint.report.conclusion.includes(H) || hint.report.basis.some(b => b.result.includes(H)));
  // 감면율을 알면 종전처럼 묻지 않는다.
  assert.deepEqual(runPath({ G1: { situation: 'run_ind' }, B0: { current_reduction_rate: '50' }, B1: { annual_profit: 80000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, 'conversion').seq, ['G1', 'B0', 'B1', 'B2', 'B3']);
  // 다른 주제의 질문 순서는 그대로
  assert.equal(startInterview({ topic: 'conversion' }, ictx).question_id, 'G1');
});

test('7. 개업 첫해: ③에 첫 부가가치세 확정신고와 첫 종합소득세·법인세 기한(R1), 공휴일 미계산 안내', () => {
  const r1 = runR('R1').report;
  const a = r1.report.actions.find(x => x.id === 'ACT-FIRST-FILING-IND');
  assert.ok(a, JSON.stringify(r1.report.actions.map(x => x.id)));
  assert.ok(a.text.includes('2026-08-03~2026-12-31') && a.text.includes('2027-01-25') && a.text.includes('2027-05-31') && a.text.includes('공휴일·대체공휴일·노동절은 계산하지 않았으니'));
  // 정본 시험값과 같은 결과(창업 세무 가이드 CALC-P-FIRST-FILING tests)
  const p1 = firstFiling('individual', '2027-03-15', '2026-12-02');
  assert.deepEqual([p1.S, p1.E, p1.vat.date, p1.vat.moved, p1.income.date], ['2027-03-15', '2027-06-30', '2027-07-26', true, '2028-05-31']);
  const p2 = firstFiling('individual', '2027-08-10', '2026-12-02');
  assert.deepEqual([p2.E, p2.vat.date, p2.income.date], ['2027-12-31', '2028-01-25', '2028-05-31']);
  const c = firstFiling('corporation', '2027-08-10', '2026-12-02');
  assert.deepEqual([c.P, c.pvat.date, c.vat.date, c.corp.date], ['2027-09-30', '2027-10-25', '2028-01-25', '2028-03-31']);
  assert.deepEqual(shiftWeekend(new Date(Date.UTC(2027, 6, 25))), { date: '2027-07-26', raw: '2027-07-25', moved: true });
  // 등록 전 법인
  const pre = runPath({ G0: { focus: 'all' }, G1: { situation: 'pre_corp' }, G2: { origin: 'new' }, G3: { start_date: '2027-08-10' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, G5: { revenue_types: ['domestic_b2b'] }, A1: { age: 30 }, A2: { industry: 'programming' }, A3: { largest_shareholder: 'yes_solo' }, A3a: { dilution_risk: 'no' }, C2: { outsourcing_types: ['none'] }, C3: { rnd: 'no', stock_option: 'no' } }).report;
  const ca = pre.report.actions.find(x => x.id === 'ACT-FIRST-FILING-CORP');
  assert.ok(ca && ca.text.includes('2028-01-25') && ca.text.includes('2027-10-25') && ca.text.includes('2028-03-31'), JSON.stringify(pre.report.actions));
  // 지난해 이전 개업은 넣지 않는다
  assert.ok(!runR('R4').report.report.actions.some(x => x.id.startsWith('ACT-FIRST-FILING')));
  // 근거 조문은 정본 basis에 있는 것만
  for (const id of ['ACT-FIRST-FILING-IND', 'ACT-FIRST-FILING-CORP']) for (const m of TREE.actions[id].text.match(/제\d+조[^,)]*/g)) assert.ok(['제5조제1항·제2항', '제49조제1항', '제70조제1항·제4항', '제5조제1항', '제48조제1항·제3항', '제60조제1항·제3항·제5항', '제67조제1항', '제90조제4항'].includes(m.trim()), m);
});

test('공통: 네 조건 진단서의 금지어·내부 코드 없음, ① 3문장 이하, 새 문구는 트리 데이터에 있음', () => {
  for (const [n, rep] of ALL()) {
    const md = rep.report_markdown;
    for (const w of FORBIDDEN) assert.ok(!stripAllowed(md).includes(w), `${n}: ${w}`);
    assert.deepEqual([...new Set(md.match(CODE) || [])], [], n);
    assert.ok(sentences(rep.report.conclusion).length <= 3, `${n}: ${rep.report.conclusion}`);
  }
  const tree = JSON.stringify(TREE);
  for (const w of FORBIDDEN) assert.ok(!tree.includes(w), w);
  for (const k of ['loss_line', 'mixed_industry', 'conversion_rate', 'first_filing']) assert.ok(TREE.report[k], k);
});

// ---------- 대표 결정 2026-12-02(상담 안내 2줄, 신고만 맡기는 방법, 운영 중 법인 C3 우선) ----------
const ON = { ...ictx, consultEnabled: true };
const OFFC = { ...ictx, consultEnabled: false };
const six = r => r.report_markdown.split('## ⑥')[1].split('## ⑦')[0];
const THIRD = '전국 어디서나 화상·전화로 상담할 수 있습니다. 서울·수도권은 찾아가거나 사무실에서 만나 상담합니다. 그 밖의 지역은 화상 상담 뒤 필요하면 방문을 조율합니다.';
const FIRSTC = '첫 상담(30분)은 비용이 들지 않습니다. 검토가 필요하면 범위를 정한 뒤 견적을 먼저 드립니다. 기장 계약 없이도 맡기실 수 있습니다.';
const FILING = '경우에 따라 기장 없이 신고만 맡기실 수도 있습니다. 상담 때 안내해 드립니다.';

test('대표 결정 1·2: 상담 안내 3번째 줄 교체, 첫 상담 한 줄은 경력 줄 바로 아래(⑥·JSON·고지문 앞), 꺼지면 없음', async () => {
  assert.equal(TREE.report.consult_about[2], THIRD);
  assert.equal(TREE.report.consult_first, FIRSTC);
  // 금지어 검사 유지. 「비용」류 표현 검사에서는 이 문장만 예외로 고정한다.
  assert.ok(!FIRSTC.includes('\uBB34\uB8CC') && FORBIDDEN.every(w => !FIRSTC.includes(w)));
  for (const w of ['비용 없음', '비용이 없', '추가 비용 없이']) assert.ok(!FIRSTC.includes(w), w);
  for (const [n, t, s] of [['R2', 'all', R2_PREFILL], ['R3', 'all', {}], ['R5', 'conversion', {}]]) {
    const r = runR(n, t, s, ON).report;
    assert.ok(six(r).includes(`- ${THIRD}\n\n${TREE.report.consult_career}\n${FIRSTC}\n\n`), n);
    assert.equal(r.report.consult.first_consult, FIRSTC);
    const off = runR(n, t, s, OFFC).report;
    assert.ok(!JSON.stringify(off).includes(FIRSTC) && !JSON.stringify(off).includes(THIRD), n);
  }
  const { requestInterviewConsult } = await import('../src/interview/consult.js');
  const st = runR('R3', 'all', {}, ON).report.state;
  const out = await requestInterviewConsult({ state: st }, { rules, now: NOW, env: {} });
  assert.ok(out.notice.startsWith(`${TREE.report.consult_about.join('\n')}\n${FIRSTC}\n\n`), out.notice);
});

test('대표 결정 3: 개인이면서 연 매출 1억원 이하(첫해 포함)거나 매출을 모를 때만 신고만 맡기는 방법 안내, 가격 없음', () => {
  assert.equal(TREE.report.consult_fees.filing_only.line, FILING);
  assert.ok(!/\d|원|%/.test(FILING));
  const has = r => r.report.consult.fees.lines.includes(FILING);
  const r3 = runR('R3', 'all', {}, ON).report; // 개인 등록 전, 청년이라 매출을 묻지 않음
  assert.ok(has(r3) && six(r3).includes(FILING));
  // R5(법인전환 주제)는 뒤 결정으로 제외. 매출 기준은 「법인 생각 없음」 개인으로 확인한다.
  const ind = y1 => runPath(x => ({ ...R3P.R1, G1: { situation: 'run_ind_stay' }, A5: { revenue_y1: y1, revenue_y2: null } })[x.question_id] ?? Object.fromEntries(x.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null])), 'all', {}, ON).report;
  assert.ok(has(ind(100000000)) && has(ind(30000000)));
  assert.ok(!has(ind(120000000)), '개인 1억2천만원은 넣지 않음');
  assert.ok(!has(runR('R2', 'all', R2_PREFILL, ON).report) && !has(runR('R4', 'all', {}, ON).report), '법인은 넣지 않음');
});

test('대표 결정 4: 운영 중 법인은 C3를 A3a보다 먼저 묻고(R2), 다른 상황은 우선순위 그대로', () => {
  const { seq, report } = runR('R2', 'all', R2_PREFILL);
  assert.ok(seq.includes('C3') && seq.includes('A6') && !seq.includes('A3a'), seq.join(','));
  assert.ok(report.dropped_questions.includes('A3a'));
  assert.ok(!report.report.assumptions.some(a => a.item.startsWith('연구 조직·스톡옵션')));
  assert.ok(report.report.traps.some(t => t.title === TREE.traps['T-21'].title) || report.engine_outputs.devtax.result.items.some(i => i.id === 'S-1'));
  const vOf = d => TREE.questions.C3.variants.find(x => cond(x.when, d)).priority;
  assert.equal(vOf(derive({ topic: 'all', situation: 'run_corp' }, ctx)), 185);
  for (const s of ['pre_corp', 'pre_undecided', 'ind_to_corp']) assert.equal(vOf(derive({ topic: 'all', situation: s }, ctx)), 200, s);
  assert.equal(vOf(derive({ topic: 'all', situation: 'run_ind' }, ctx)), 200);
  assert.equal(TREE.questions.A3a.priority, 190);
});

test('대표 결정(신고만 맡기는 방법 제외): 법인전환 주제·전환 고민 상황·순이익 1억원 초과면 넣지 않고, R3는 넣는다', () => {
  const has = r => r.report.consult.fees.lines.includes(FILING);
  assert.ok(!has(runR('R5', 'conversion', {}, ON).report), 'R5: 법인전환 주제');
  assert.ok(has(runR('R3', 'all', {}, ON).report), 'R3: 등록 전 개인');
  // 통합 인터뷰에서 개인 운영 중 「법인 전환도 고민」·개인에서 법인으로는 제외, 「법인 생각 없음」은 포함(매출 1억원 이하)
  const conv = (situation, extra = {}) => runPath(x => ({ ...R3P.R1, G1: { situation }, A5: { revenue_y1: 80000000, revenue_y2: null }, ...extra })[x.question_id] ?? Object.fromEntries(x.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null])), 'all', {}, ON).report;
  assert.ok(!has(conv('run_ind')) && !has(conv('ind_to_corp')));
  assert.ok(has(conv('run_ind_stay')));
  // 순이익 답(대화 중 말씀하신 값)이 1억원을 넘으면 제외, 1억원이면 포함
  const pf = p => runPath(x => ({ ...R3P.R1, G1: { situation: 'run_ind_stay' }, A5: { revenue_y1: 80000000, revenue_y2: null } })[x.question_id] ?? Object.fromEntries(x.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : null])), 'all', { prefill: [{ question_id: 'B1', answer: { annual_profit: p }, user_quote: `순이익은 ${p}원 정도예요.` }] }, ON).report;
  assert.ok(!has(pf(100000001)) && has(pf(100000000)));
});
