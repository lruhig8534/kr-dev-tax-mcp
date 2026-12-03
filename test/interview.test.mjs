import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORBIDDEN, conv, rules, stripAllowed } from './helpers.mjs';
import { PATHS, runPath, ictx, startInterview, answerInterview, getInterviewReport } from './interview-helpers.mjs';
import { encodeState } from '../src/interview/state.js';
import { formSchema, TREE } from '../src/interview/index.js';

const SECTIONS = ['## ① 한 줄 결론', '## ② 판정 근거', '## ③ 지금 할 일', '## ④ 놓치기 쉬운 부분', '## ⑤ 가정과 확인 필요', '## ⑥ 전문가 검토가 필요한 지점', '## ⑦ 면책'];
const hasSections = md => SECTIONS.every(s => md.includes(s)) && SECTIONS.map(s => md.indexOf(s)).every((x, i, a) => i === 0 || x > a[i - 1]);
const forbiddenFree = txt => FORBIDDEN.every(w => !txt.toLowerCase().includes(w.toLowerCase()));
const mainR = (rep, e) => rep.engine_outputs.reduction.find(x => x.entity === e && x.main).output;

test('경로 1(서울 강남, 29세, 개인 예비창업): 10문항, 감면율 50%·2027~2031, 7칸', () => {
  const { report, seq } = runPath(PATHS.p1);
  // 2026-12-02 페르소나 시험 반영: 첫 질문 G0(가장 궁금한 것)이 생겨 문항이 하나 늘었다.
  assert.deepEqual(seq, ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'A1', 'A2', 'A3', 'C2', 'C3']);
  assert.equal(report.type, 'report');
  assert.equal(report.asked_count, 11);
  assert.ok(hasSections(report.report_markdown));
  const R = mainR(report, 'individual');
  assert.equal(R.result.rate, 0.5);
  assert.equal(R.result.period.start, '2027');
  // R2: 엔진 판정이 needs_review(중소기업 여부 미응답)라 ⑤ 확인 안내가 붙는다.
  assert.equal(report.report.conclusion, '선택하신 업종이 감면 대상이고 다른 창업감면 요건도 충족한다면, 창업중소기업 세액감면 50% 비율로 계산되며, 감면기간은 2027~2031 과세연도입니다. 확인되지 않은 항목이 있어 ⑤를 먼저 확인해 주세요.');
  const ids = report.report.traps.map(t => t.id);
  assert.ok(ids.includes('T-08') && ids.includes('T-18') && ids.includes('T-01'));
  // T-08 표: 지역만 바꾼 엔진 결과(75%, 100%)
  assert.match(report.report.traps.find(t => t.id === 'T-08').text, /75%.*100%/);
  assert.equal(report.engine_outputs.conversion.length, 0); // pre_ind는 B 꺼짐
});

test('경로 2(개인 2년차, 순이익 1억): 12문항, C2 우선(D-04)으로 B3·C3가 빠지고 비교값이 엔진과 같다', () => {
  const { report, seq } = runPath(PATHS.p2);
  // G0가 한 칸을 써서 C2(12.5)도 예산으로 빠진다(G0 「전부」는 주제 보정 없음).
  assert.deepEqual(seq, ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'A1', 'A1a', 'A2', 'A5', 'B1', 'B2']);
  assert.deepEqual(report.dropped_questions.sort(), ['A6', 'B3', 'C2', 'C3']);
  assert.ok(hasSections(report.report_markdown));
  // 비교값: 운영비 모름이면 600만원(본 계산)과 0원, 이익 처리 모름이면 모두 배당(본 계산)과 유보(D-05)
  const V = report.engine_outputs.conversion;
  const prim = V.find(x => x.primary);
  const direct = conv({ annual_profit: 100000000, ceo_salary: 60000000, dependents_count: 1, corp_extra_cost: 6000000, retained_mode: 'dividend_all' });
  assert.equal(prim.output.result.difference, direct.result.difference);
  assert.equal(prim.output.result.individual.total, 31583840);
  assert.deepEqual(prim.output.result.breakeven, direct.result.breakeven);
  const zero = V.find(x => x.corp_extra_cost === 0 && x.retained_mode === 'dividend_all');
  assert.equal(zero.output.result.difference, conv({ annual_profit: 100000000, ceo_salary: 60000000, dependents_count: 1, corp_extra_cost: 0, retained_mode: 'dividend_all' }).result.difference);
  assert.ok(V.some(x => x.retained_mode === 'retain'));
  assert.ok(report.report_markdown.includes(direct.result.difference.toLocaleString('en-US')));
  assert.ok(report.report.conclusion.includes('운영비에 따라 손익분기가 크게 달라집니다'));
  // 감면: 비청년(38-1=37), 2025 과밀억제권역, 입력한 두 해 0%
  const R = mainR(report, 'individual');
  assert.equal(R.result.youth.is_youth, false);
  assert.deepEqual(R.result.years.filter(y => y.revenue !== undefined).map(y => [y.year, y.rate]), [['2026', 0], ['2027', 0]]);
  // D-06: 기준까지의 차이 금액
  assert.ok(report.report.traps.find(t => t.id === 'T-06').text.includes('2026년은 수입금액 160,000,000원이 기준 104,000,000원보다 56,000,000원 많아 감면율 0%입니다'));
  // 묻지 못한 항목은 ⑤에
  assert.ok(report.report.assumptions.some(a => a.item.startsWith('법인 운영비(묻지 못한 항목)')));
  // D-07: R 재호출에 V의 과세표준·산출세액
  const ex = report.engine_outputs.reduction_example[0];
  assert.equal(ex.output.inputs_echo.estimated_tax.computed_tax, prim.output.result.individual.income_tax_before_reduction);
  assert.equal(ex.output.inputs_echo.estimated_tax.tax_base, prim.output.result.individual.tax_base);
});

test('경로 3(해외 B2B + Stripe, 법인 운영 중): 12문항, 원천징수 정리가 할 일 1순위, T-05·T-10·T-22', () => {
  const { report, seq } = runPath(PATHS.p3);
  // G0 추가로 C2a가 빠지면 묻지 않은 사실로 「정리」를 단정하지 않고 「확인」 할 일을 ③ 1순위에 둔다(⑤와 일치, 2차 시험 반영).
  assert.deepEqual(seq, ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'A1', 'A2', 'A3', 'C1', 'C1c', 'C2']);
  assert.deepEqual(report.dropped_questions, ['A3a', 'C3', 'C2a']); // 운영 중 법인은 C3를 A3a보다 먼저 묻는다(우선순위 185 < 190, 대표 결정 2026-12-02). 이 경로는 둘 다 빠지고 빠지는 순서만 바뀜
  assert.ok(hasSections(report.report_markdown));
  assert.equal(mainR(report, 'corporation').result.rate, 0.5);
  assert.equal(report.report.actions[0].id, 'ACT-WITHHOLDING-CHECK');
  const ids = report.report.traps.map(t => t.id);
  for (const t of ['T-04', 'T-10', 'T-18a', 'T-22']) assert.ok(ids.includes(t), t);
  assert.ok(report.report.conclusion.includes('50%'));
});

test('경로 4(서울 마포, 45세 비청년): 12문항, 연도별 비율 2026 50%·2027 0%·2028~ 조건부, 급여 3단계 비교표(D-05)', () => {
  const { report, seq } = runPath(PATHS.p4);
  assert.deepEqual(seq, ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'A1', 'A2', 'A5', 'B1', 'B2', 'C2']); // G0 추가로 B3가 빠짐(모름과 같은 처리)
  assert.ok(hasSections(report.report_markdown));
  const years = mainR(report, 'individual').result.years;
  assert.equal(years.find(y => y.year === '2026').rate, 0.5);
  assert.equal(years.find(y => y.year === '2027').rate, 0);
  for (const y of ['2028', '2029', '2030']) {
    const e = years.find(x => x.year === y);
    assert.equal(e.conditional, true);
    assert.equal(e.rate_if_revenue_at_most, 0.5);
  }
  assert.ok(report.report_markdown.includes('| 2026 | 50% |') && report.report_markdown.includes('| 2027 | 0% |'));
  // 순이익 모름: 금액 비교 없이 손익분기만, 급여 3천·4천·6천만원 × 운영비 600만원·0원
  const V = report.engine_outputs.conversion.filter(x => x.retained_mode === 'dividend_all');
  assert.deepEqual([...new Set(V.map(x => x.ceo_salary))], [30000000, 40000000, 60000000]);
  assert.deepEqual([...new Set(V.map(x => x.corp_extra_cost))], [6000000, 0]);
  assert.ok(report.report.conclusion.startsWith('순이익을 정하지 않으셔서'));
  assert.ok(!report.report_markdown.includes('| 개인 합계 |'));
  // 2026년 감면율 50%를 비교에 반영
  assert.equal(V[0].reduction.individual_rate, 0.5);
  const ids = report.report.traps.map(t => t.id);
  assert.ok(ids.includes('T-03') && ids.includes('T-06') && ids.includes('T-14'));
});

test('경로 5(개인 → 법인 전환): G2 자동, 12문항, A3(개인형)은 보호 질문이라 묻고 C3가 빠짐(F1), 개인 100%·새 법인 제외', () => {
  const { report, seq } = runPath(PATHS.p5);
  assert.deepEqual(seq, ['G0', 'G1', 'G3', 'G4', 'G5', 'A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C2']); // G0 추가로 C1도 빠짐
  assert.deepEqual(report.dropped_questions, ['C3', 'A6', 'C1']);
  assert.ok(hasSections(report.report_markdown));
  assert.equal(mainR(report, 'corporation').verdict, 'likely_not_eligible');
  assert.ok(report.report.conclusion.includes('지금 개인사업은 창업중소기업 세액감면 100%(2024~2028 과세연도) 대상')); // ① 짧게(2~3문장)
  assert.ok(report.report.conclusion.includes('새 법인은'));
  const prim = report.engine_outputs.conversion.find(x => x.primary);
  assert.deepEqual(prim.reduction, { individual_rate: 1, corp_rate: 0, source: 'engine' });
  const direct = conv({ annual_profit: 120000000, ceo_salary: 60000000, dependents_count: 2, corp_extra_cost: 6000000, retained_mode: 'retain', reduction: { individual_rate: 1, corp_rate: 0 } });
  assert.equal(prim.output.result.difference, direct.result.difference);
  assert.ok(report.report.assumptions.some(a => a.item.startsWith('연구 조직·스톡옵션 계획(묻지 못한 항목)')));
  assert.ok(report.report.review_points.includes('법인 전환 여부·시점·방식'));
});

test('중간 요약: 다섯 번째 답 직후 1회, 지역 분류만 쓰고 비율은 쓰지 않음', () => {
  const { responses } = runPath(PATHS.p1);
  const mids = responses.filter(r => r.midpoint_summary);
  assert.equal(mids.length, 1);
  assert.equal(mids[0].question_id, 'A1');
  assert.ok(mids[0].midpoint_summary.includes('서울특별시 강남구 → 과밀억제권역'));
  assert.ok(!/\d+%/.test(mids[0].midpoint_summary));
});

test('질문 응답 형식: 질문 1개, fields·choices·why·progress·agent_note·state', () => {
  const r = startInterview({}, ictx);
  assert.equal(r.type, 'question');
  assert.equal(r.question_id, 'G0'); // G0 추가
  assert.equal(r.progress, '1/12');
  assert.ok(r.intro && r.guide && r.why && r.agent_note && r.state && r.session_id);
  assert.equal(r.fields[0].name, 'focus');
  assert.equal(r.choices.at(-1).label, '잘 모르겠어요');
  const t = startInterview({ topic: 'conversion' }, ictx);
  assert.equal(t.progress, '1/10'); // F1: 주제 모드 상한 7 → 10
});

test('주제 모드 최장 경로가 상한 10 이내이고 reduction에서 결론을 바꾸는 질문이 빠지지 않음(F1)', () => {
  const red = runPath({ G1: { situation: 'pre_ind' }, G2: { origin: 'took_over' }, G2a: { takeover_type: 'spinoff' }, G3: { start_date: '2026-06-01' }, G4: { sido: '경기도', sigungu: '화성시' }, A1: { age: 37 }, A1a: { military_months: 30 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, A4: { decline_area: 'no' }, A5: { revenue_y1: 1, revenue_y2: 1 } }, 'reduction');
  assert.deepEqual(red.seq, ['G1', 'G2', 'G2a', 'G3', 'G4', 'A1', 'A1a', 'A2', 'A3', 'A4']);
  assert.ok(hasSections(red.report.report_markdown));
  // 3차 페르소나 R5 반영: 감면율을 모르면 개업일·지역·나이(필요하면 병역)를 묻는다. 최장 경로 9문항. 개업일·지역도 모르면 종전처럼 0%·50% 두 경우.
  const longest = runPath({ G1: { situation: 'run_ind' }, B0: { current_reduction_rate: 'unknown' }, G3: { start_date: '2023-01-02' }, G4: { sido: '대구광역시', sigungu: '수성구' }, A1: { age: 38 }, A1a: { military_months: 0 }, B1: { annual_profit: 80000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, 'conversion');
  assert.deepEqual(longest.seq, ['G1', 'B0', 'G3', 'G4', 'A1', 'A1a', 'B1', 'B2', 'B3']);
  const cv = runPath({ G1: { situation: 'run_ind' }, B0: { current_reduction_rate: 'unknown' }, G3: { start_date: null }, G4: { sido: 'unknown' }, A1: { age: null }, B1: { annual_profit: 80000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } }, 'conversion');
  assert.deepEqual(cv.seq, ['G1', 'B0', 'G3', 'G4', 'A1', 'B1', 'B2', 'B3']);
  assert.ok(cv.report.engine_outputs.conversion.some(x => x.reduction.individual_rate === 0.5));
  assert.ok(cv.report.report.basis.some(b => b.result.includes('이용자 응답')));
  const dv = runPath({ G1: { situation: 'run_ind' }, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'domestic_b2c_appstore' }, C1: { b2b_collection: 'overseas_pg_settlement', customer_kr_pe: 'unknown' }, C1b: { service_category: 'software_dev' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'overseas_individual' }, C2a: { withholding_done: 'no' }, C3: { rnd: 'yes' } }, 'devtax');
  assert.deepEqual(dv.seq, ['G1', 'G5', 'C1', 'C1b', 'C1c', 'C2', 'C2b', 'C2a', 'C3']);
  assert.ok(hasSections(dv.report.report_markdown));
  assert.equal(dv.report.engine_outputs.reduction.length, 0);
});

/** 결정적 의사난수 */
function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }
function randomAnswer(r, R) {
  const a = {};
  for (const f of r.fields) {
    if (f.type === 'boolean') a[f.name] = R() < 0.3;
    else if (f.enum) a[f.name] = f.enum[Math.floor(R() * f.enum.length)];
    else if (f.name === 'start_date') a[f.name] = R() < 0.2 ? null : ['2024-07-01', '2025-12-31', '2026-01-01', '2026-05', '2027-09-30', '2028-02-01'][Math.floor(R() * 6)];
    else if (f.name === 'sigungu') a[f.name] = ['강남구', '화성시', '성남시', '남양주시', '서구', '연수구', '강화군', '해운대구', '중구'][Math.floor(R() * 9)];
    else if (f.name === 'dong') a[f.name] = R() < 0.5 ? '호평동' : null;
    else if (f.name === 'age') a[f.name] = R() < 0.15 ? null : Math.floor(20 + R() * 30);
    else if (f.name === 'military_months') a[f.name] = R() < 0.2 ? null : Math.floor(R() * 40);
    else if (f.name === 'dependents') a[f.name] = R() < 0.2 ? null : 1 + Math.floor(R() * 4);
    else if (f.type === 'number') a[f.name] = R() < 0.25 ? null : Math.round(R() * 3e8);
    else a[f.name] = null;
  }
  return a;
}

test('무작위 답 600회: 문항 상한 준수, 진단서 7칸, 금지어 없음, 오류 없음', () => {
  const R = rng(20261202);
  let n = 0;
  for (const topic of ['all', 'reduction', 'conversion', 'devtax']) {
    for (let i = 0; i < 150; i++) {
      const { report, seq } = runPath(r => randomAnswer(r, R), topic);
      const max = topic === 'all' ? 12 : 10;
      assert.ok(new Set(seq).size <= max, `${topic} ${seq.join(',')}`);
      assert.equal(report.type, 'report');
      assert.ok(report.asked_count <= max);
      assert.ok(hasSections(report.report_markdown), topic);
      assert.ok(report.report.conclusion.length > 0, `결론 비어 있음 ${topic} ${seq}`);
      assert.ok(forbiddenFree(report.report_markdown) && forbiddenFree(JSON.stringify(report.report)), `금지어 ${topic}`);
      assert.ok(!report.report_markdown.includes('undefined') && !report.report_markdown.includes('NaN'), `${topic} ${report.report_markdown}`);
      n++;
    }
  }
  assert.equal(n, 600);
});

test('금지어 검사: 질문 트리 JSON, 서버 지침, 프롬프트', async () => {
  const raw = readFileSync(new URL('../interview/tree-2026-12-02.json', import.meta.url), 'utf8');
  const { SERVER_INSTRUCTIONS, listTools } = await import('../src/tools.js');
  const { PROMPTS, promptText } = await import('../src/rpc.js');
  const corpus = stripAllowed([raw, SERVER_INSTRUCTIONS, JSON.stringify(listTools({})), JSON.stringify(PROMPTS), promptText('all')].join('\n'));
  FORBIDDEN.forEach((w, i) => assert.ok(!corpus.toLowerCase().includes(w.toLowerCase()), `금지어 #${i}`));
  assert.ok(!raw.includes('BY' + 'ND') && raw.includes('공인회계사 임지훈'));
});

test('state 위변조·손상·버전 불일치는 거절하고 처음부터 다시 시작하라고 안내', () => {
  const r = startInterview({}, ictx);
  const [pre, body, mac] = r.state.split('.');
  const flipped = body.slice(0, -2) + (body.at(-2) === 'A' ? 'B' : 'A') + body.at(-1);
  const t1 = answerInterview({ state: `${pre}.${flipped}.${mac}`, question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx);
  assert.equal(t1.error.code, 'tampered');
  assert.ok(t1.error.fixes[0].includes('start_interview'));
  // 다른 상태 내용으로 바꿔치기(서명은 그대로)
  const fake = Buffer.from(JSON.stringify({ v: 1, tv: 'interview-v1', rv: '2026-12-01', m: 'all', a: { G1: { situation: 'run_corp' } }, k: ['G1'], p: {}, r: {}, ms: 0 })).toString('base64url');
  assert.equal(answerInterview({ state: `${pre}.${fake}.${mac}`, question_id: 'G2', answer: { origin: 'new' } }, ictx).error.code, 'tampered');
  assert.equal(answerInterview({ state: 'garbage', question_id: 'G1', answer: {} }, ictx).error.code, 'corrupt');
  assert.equal(getInterviewReport({ state: 'kdt1.@@@.x' }, ictx).error.code, 'tampered');
  const old = encodeState({ v: 1, tv: 'interview-v0', rv: '2026-12-01', m: 'all', a: {}, k: [], p: {}, r: {}, ms: 0 });
  assert.equal(answerInterview({ state: old, question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx).error.code, 'version');
  const oldRules = encodeState({ v: 1, tv: 'interview-v1', rv: '2025-01-01', m: 'all', a: {}, k: [], p: {}, r: {}, ms: 0 });
  assert.equal(getInterviewReport({ state: oldRules }, ictx).error.code, 'version');
  // 다른 키로 만든 state는 거절(환경변수 키)
  const other = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'pre_ind' } }, { ...ictx, env: { KR_DEV_TAX_STATE_KEY: 'x' } });
  assert.equal(other.error.code, 'tampered');
  // session_id·state가 모두 없으면 세션 안내(2026-12-02 세션 도입)
  assert.equal(answerInterview({ question_id: 'G1', answer: {} }, ictx).error.code, 'missing');
});

test('잘못된 답은 같은 질문을 재질문 문구와 함께 다시 보낸다', () => {
  let r = startInterview({}, ictx);
  r = answerInterview({ state: r.state, question_id: 'G0', answer: { focus: 'all' } }, ictx); // G0 추가(페르소나 시험 반영)
  const bad = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'freelancer' } }, ictx);
  assert.equal(bad.question_id, 'G1');
  assert.ok(bad.reask.includes('허용값'));
  assert.equal(bad.progress, '2/12');
  const extra = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'run_ind', foo: 1 } }, ictx);
  assert.equal(extra.question_id, 'G1');
  assert.ok(extra.reask);
  // 현재 표시 이름을 받아도 안정적인 const(run_ind)로 정규화해 다음 질문으로 진행한다.
  const currentLabel = r.choices.find(c => c.value === 'run_ind').label;
  const byConst = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'run_ind' } }, ictx);
  r = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: currentLabel } }, ictx);
  assert.equal(r.state, byConst.state);
  assert.equal(r.question_id, 'G2');
  r = answerInterview({ state: r.state, question_id: 'G2', answer: { origin: 'new' } }, ictx);
  const fmt = answerInterview({ state: r.state, question_id: 'G3', answer: { start_date: '2026-13-40' } }, ictx);
  assert.equal(fmt.question_id, 'G3');
  assert.ok(fmt.reask.includes('2026-03-02'));
  // 운영 중인데 미래 날짜: 1회 되묻고 같은 값이면 진행
  const fut1 = answerInterview({ state: r.state, question_id: 'G3', answer: { start_date: '2027-05-01' } }, ictx);
  assert.equal(fut1.question_id, 'G3');
  assert.ok(fut1.reask.includes('오늘 이후'));
  const fut2 = answerInterview({ state: fut1.state, question_id: 'G3', answer: { start_date: '2027-05-01' } }, ictx);
  assert.equal(fut2.question_id, 'G4');
  // 시·군·구 누락 1회 되묻기
  const g4 = answerInterview({ state: fut2.state, question_id: 'G4', answer: { sido: '경기', sigungu: '' } }, ictx);
  assert.equal(g4.question_id, 'G4');
  assert.ok(g4.reask.includes('시·군·구'));
  const g4b = answerInterview({ state: g4.state, question_id: 'G4', answer: { sido: '경기', sigungu: '수원시' } }, ictx);
  assert.equal(g4b.question_id, 'G5');
  // 숫자 형식
  let s = g4b;
  s = answerInterview({ state: s.state, question_id: 'G5', answer: { revenue_main: 'domestic_b2b', revenue_second: 'none' } }, ictx);
  assert.equal(s.question_id, 'A1');
  const age = answerInterview({ state: s.state, question_id: 'A1', answer: { age: 'abc' } }, ictx);
  assert.equal(age.question_id, 'A1');
  assert.ok(age.reask.includes('숫자'));
  const age2 = answerInterview({ state: s.state, question_id: 'A1', answer: 30 }, ictx); // 필드 하나면 값만 보내도 됨
  assert.equal(age2.question_id, 'A2');
});

test('진단서 조기 호출은 거절하고 남은 질문을 돌려준다', () => {
  let r = startInterview({}, ictx);
  const early0 = getInterviewReport({ state: r.state }, ictx);
  assert.equal(early0.type, 'question');
  assert.equal(early0.question_id, 'G0');
  assert.ok(early0.report_refused.remaining_questions.includes('G0'));
  r = answerInterview({ state: r.state, question_id: 'G0', answer: { focus: 'all' } }, ictx); // G0 추가(페르소나 시험 반영)

  r = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx);
  const early = getInterviewReport({ state: r.state }, ictx);
  assert.equal(early.type, 'question');
  assert.equal(early.question_id, 'G2');
  assert.ok(early.report_refused.message);
  const done = runPath(PATHS.p1).report;
  const again = getInterviewReport({ state: done.state }, ictx);
  assert.equal(again.type, 'report');
  assert.equal(again.report_markdown, done.report_markdown);
});

test('prefill: user_quote가 있는 값만 받고 문항 수에서 빼며, 진단서 ⑤에 「대화 중 말씀하신 값」으로 표시', () => {
  const quote = '저는 강남에서 내년 3월에 개인사업자로 시작하려고 해요';
  const r = startInterview({ prefill: [
    { question_id: 'G1', answer: { situation: 'pre_ind' }, user_quote: quote },
    { question_id: 'G4', answer: { sido: '서울', sigungu: '강남구' }, user_quote: quote },
    { question_id: 'A1', answer: { age: 'abc' }, user_quote: quote }
  ] }, ictx);
  assert.deepEqual(r.prefill_result.accepted, ['G1', 'G4']);
  assert.equal(r.prefill_result.rejected[0].question_id, 'A1');
  assert.equal(r.question_id, 'G0'); // G0가 먼저
  assert.equal(r.progress, '1/12');
  const noQuote = startInterview({ prefill: [{ question_id: 'G1', answer: { situation: 'pre_ind' } }] }, ictx);
  assert.ok(noQuote.error);
  const p1 = { ...PATHS.p1 };
  const { report, seq } = runPath(p1, 'all', { prefill: [{ question_id: 'G1', answer: { situation: 'pre_ind' }, user_quote: quote }, { question_id: 'G4', answer: { sido: '서울특별시', sigungu: '강남구' }, user_quote: quote }] });
  assert.ok(!seq.includes('G1') && !seq.includes('G4'));
  assert.equal(report.asked_count, 9);
  const rows = report.report.assumptions.filter(a => a.kind === '대화 중 말씀하신 값');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].why.includes(quote));
  assert.ok(report.report_markdown.includes('대화 중 말씀하신 값'));
  assert.equal(mainR(report, 'individual').result.rate, 0.5);
});

test('아직 묻지 않은 질문의 답은 user_quote가 있을 때만 받고, 이전 답 고치기는 문항 수를 늘리지 않는다', () => {
  let r = startInterview({}, ictx);
  r = answerInterview({ state: r.state, question_id: 'G0', answer: { focus: 'all' } }, ictx); // G0 추가(페르소나 시험 반영)
  r = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx);
  const no = answerInterview({ state: r.state, question_id: 'A1', answer: { age: 29 } }, ictx);
  assert.equal(no.question_id, 'G2');
  assert.ok(no.notice.includes('user_quote'));
  const yes = answerInterview({ state: r.state, question_id: 'A1', answer: { age: 29 }, user_quote: '저는 스물아홉이에요' }, ictx);
  assert.equal(yes.question_id, 'G2');
  assert.equal(yes.progress, '3/12');
  let s = answerInterview({ state: yes.state, question_id: 'G2', answer: { origin: 'new' } }, ictx);
  s = answerInterview({ state: s.state, question_id: 'G1', answer: { situation: 'pre_corp' } }, ictx); // 고치기
  assert.equal(s.question_id, 'G3');
  assert.equal(s.progress, '4/12');
});

test('elicitation 폼 스키마: 2025-11-25 이상은 oneOf[{const,title}], 낮으면 enum+enumNames, 평평한 필드만', () => {
  const q = startInterview({ topic: 'reduction' }, ictx); // 첫 질문이 G1인 주제 모드(통합 모드는 G0가 먼저)
  const nw = formSchema(q.fields, '2025-11-25');
  assert.deepEqual(nw.properties.situation.oneOf[0], { const: 'pre_ind', title: '등록 전, 개인사업자 예정' });
  assert.equal(nw.properties.situation.enum, undefined);
  const old = formSchema(q.fields, '2025-06-18');
  assert.equal(old.properties.situation.enum.length, 8); // 「법인 생각 없음」 선택지 추가
  assert.equal(old.properties.situation.enumNames[7], '잘 모르겠어요');
  assert.deepEqual(old.required, ['situation']);
  // 모든 질문의 모든 변형이 평평한 원시 타입만 쓰는지
  for (const [id, qq] of Object.entries(TREE.questions)) {
    const sets = qq.variants ? qq.variants.map(v => v.fields) : [qq.fields];
    for (const fs of sets) {
      // G5 매출 선택지에 「컨설팅·교육 용역 판매」를 더해 체크박스가 9개가 됐다(대표 결정 2026-12-02).
      assert.ok(fs.length >= 1 && fs.length <= 9, id);
      for (const f of fs) assert.ok(['enum', 'number', 'integer', 'date', 'text', 'boolean'].includes(f.type), id);
    }
  }
});

test('기존 계산 도구 설명에 인터뷰 안내가 붙고, rules에 없는 수치를 트리가 만들지 않는다(1억4백만원·3%·14%는 rules 값)', async () => {
  const { listTools } = await import('../src/tools.js');
  for (const t of listTools({}).slice(0, 3)) assert.ok(t.description.includes('start_interview'));
  assert.equal(rules.values.small_revenue_limit.value, 104000000);
  assert.equal(rules.values.freelancer_withholding_rate.value, 0.03);
  assert.equal(rules.values.dividend_withholding_rate.value, 0.14);
});
