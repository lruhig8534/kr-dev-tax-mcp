// 독립 검토(2026-12-02) 반영 항목별 회귀 테스트. 항목 번호는 검토서 번호(F·M·T·R·C·O)를 따른다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rules, NOW } from './helpers.mjs';
import { PATHS, runPath, ictx, startInterview, answerInterview } from './interview-helpers.mjs';
import { TREE } from '../src/interview/index.js';
import { plan, derive } from '../src/interview/flow.js';
import { runEngines } from '../src/interview/engines.js';

const mainR = (rep, e) => rep.engine_outputs.reduction.find(x => x.entity === e && x.main).output;
const trapIds = rep => rep.report.traps.map(t => t.id);
const NEW = { origin: 'new' };

test('F1: reduction 모드에서 결론을 바꾸는 질문(A2·A3·A5)이 예산으로 빠지지 않는다', () => {
  const { seq, report } = runPath({ G1: { situation: 'pre_undecided' }, G2: { origin: 'took_over' }, G2a: { takeover_type: 'spinoff' }, G3: { start_date: '2026-06-01' }, G4: { sido: '경기도', sigungu: '화성시' }, A1: { age: 37 }, A1a: { military_months: 36 }, A2: { industry: 'programming' }, A3: { largest_shareholder: 'no' }, A3a: { dilution_risk: 'no' }, A4: { decline_area: 'no' }, A5: { revenue_y1: 90000000, revenue_y2: null } }, 'reduction');
  for (const q of ['A2', 'A3', 'A5']) assert.ok(seq.includes(q), q);
  assert.ok(seq.length <= 10);
  for (const q of TREE.limits.protected) assert.ok(!report.dropped_questions.includes(q), q);
});

test('F1: 무작위 답 400회에서 보호 질문은 어느 모드에서도 빠지지 않고 상한을 지킨다', () => {
  let s = 7;
  const R = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const topic of ['all', 'reduction', 'conversion', 'devtax']) for (let i = 0; i < 100; i++) {
    const { report, seq } = runPath(r => {
      const a = {};
      for (const f of r.fields) {
        if (f.type === 'boolean') a[f.name] = R() < 0.3;
    else if (f.enum) a[f.name] = f.enum[Math.floor(R() * f.enum.length)];
        else if (f.name === 'start_date') a[f.name] = ['2025-03-01', '2026-06-01', null][Math.floor(R() * 3)];
        else if (f.name === 'sigungu') a[f.name] = ['강남구', '화성시', '남양주시', '서구', null][Math.floor(R() * 5)];
        else if (f.name === 'dong') a[f.name] = ['별내동', '호평동', null][Math.floor(R() * 3)];
        else if (f.name === 'age') a[f.name] = [14, 29, 36, 38, 45, null][Math.floor(R() * 6)];
        else if (f.name === 'military_months') a[f.name] = [0, 13, 21, 36][Math.floor(R() * 4)];
        else if (f.type === 'number' || f.type === 'integer') a[f.name] = R() < 0.3 ? null : Math.round(1 + R() * 2e8);
        else a[f.name] = null;
      }
      return a;
    }, topic);
    assert.ok(report.asked_count <= (topic === 'all' ? 12 : 10), `${topic} ${seq}`); // seq에는 재질문도 들어 있어 실제 문항 수로 센다
    for (const q of TREE.limits.protected) assert.ok(!report.dropped_questions.includes(q), `${topic} ${q} ${seq}`);
    // T2: ④는 중요도 순
    const pr = report.report.traps.map(t => TREE.traps[t.id].priority);
    assert.deepEqual(pr, [...pr].sort((a, b) => a - b));
    // T1: 모순 문구 금지
    assert.ok(!/남았습니다\(감면율 0%\)/.test(report.report_markdown));
    // M1: 나이를 모를 때 「만 41세」를 쓰지 않는다
    if (report.answers_echo.A1 && report.answers_echo.A1.age === null) {
      assert.ok(!report.report.conclusion.includes('만 41세'));
      assert.ok(!report.report.basis.some(b => b.result.includes('만 41세')));
    }
  }
});

test('F2: 15세 미만은 비청년(A5), 병역 12배수 아님으로 34·35세가 갈리면 청년 후보(A3)', () => {
  const v = d => derive({ topic: 'all', ...d }, { rules });
  assert.equal(v({ age: 14 }).youth_state, 'non');
  assert.equal(v({ age: 36, military_months: 13 }).youth_state, 'youth'); // 36-2=34(생일에 따라)
  assert.equal(v({ age: 36, military_months: 12 }).youth_state, 'non');
  assert.equal(v({ age: 40, military_months: 100 }).youth_state, 'youth'); // 72개월까지만
  const base = { G1: { situation: 'pre_ind' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, A5: { revenue_y1: null, revenue_y2: null } };
  const a = runPath({ ...base, A1: { age: 36 }, A1a: { military_months: 13 } }, 'reduction');
  assert.ok(a.seq.includes('A3') && !a.seq.includes('A5'));
  assert.equal(mainR(a.report, 'individual').result.scenarios.length, 2); // 엔진도 청년·비청년 두 결과
  const b = runPath({ ...base, A1: { age: 14 } }, 'reduction');
  assert.ok(b.seq.includes('A5') && !b.seq.includes('A3'));
});

test('F3: 서울은 구 없이 과밀억제권역, 비수도권은 시·군·구 없이 수도권 외(재질문 없음)', () => {
  let r = startInterview({ topic: 'reduction' }, ictx);
  r = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx);
  r = answerInterview({ state: r.state, question_id: 'G2', answer: NEW }, ictx);
  r = answerInterview({ state: r.state, question_id: 'G3', answer: { start_date: '2026-06-01' } }, ictx);
  const seoul = answerInterview({ state: r.state, question_id: 'G4', answer: { sido: '서울특별시', sigungu: '' } }, ictx);
  assert.equal(seoul.question_id, 'A1');
  assert.equal(seoul.reask, undefined);
  const busan = answerInterview({ state: r.state, question_id: 'G4', answer: { sido: '부산' } }, ictx);
  assert.equal(busan.question_id, 'A1');
  const ans = { G1: { situation: 'pre_ind' }, G2: NEW, G3: { start_date: '2026-06-01' }, A1: { age: 29 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' } };
  const s1 = runPath({ ...ans, G4: { sido: '서울특별시', sigungu: null } }, 'reduction').report;
  assert.equal(mainR(s1, 'individual').result.region.class, 'OVERCROWDED');
  assert.ok(s1.report.assumptions.some(a => a.item === '사업장 구(답하지 않음)'));
  const s2 = runPath({ ...ans, G4: { sido: '전라남도', sigungu: null } }, 'reduction').report;
  assert.equal(mainR(s2, 'individual').result.region.class, 'NON_METRO');
  // 경기·인천은 여전히 시·군·구를 1회 되묻는다
  const gg = answerInterview({ state: r.state, question_id: 'G4', answer: { sido: '경기도' } }, ictx);
  assert.equal(gg.question_id, 'G4');
});

test('F4: 창업감면이 제외되고 해외 B2B가 없으면 통합 모드에서도 업종(A2)을 묻지 않는다', () => {
  const ans = { G1: { situation: 'run_ind' }, G2: { origin: 'expansion' }, G3: { start_date: '2026-02-01' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A2: { industry: 'programming' }, B1: { annual_profit: 50000000 }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 0, retained_plan: 'retain' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } };
  const a = runPath({ ...ans, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' } });
  assert.ok(!a.seq.includes('A2'));
  const b = runPath({ ...ans, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'none' } });
  assert.ok(b.seq.includes('A2'));
});

test('F5: 남양주·인천 서구의 과밀억제권역 밖 동이고 2026년 이후 창업이면 인구감소지역 여부를 묻고, 모르면 ⑤에 적는다', () => {
  const base = { G1: { situation: 'pre_ind' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '경기도', sigungu: '남양주시' }, A1: { age: 29 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, A4: { dong: '별내동' } };
  const y = runPath({ ...base, A4b: { decline_area: 'yes' } }, 'reduction');
  assert.ok(y.seq.includes('A4b'));
  assert.equal(mainR(y.report, 'individual').result.region.class, 'METRO_DECLINE');
  const u = runPath({ ...base, A4b: { decline_area: 'unknown' } }, 'reduction');
  assert.ok(u.report.report.assumptions.some(a => a.item.startsWith('인구감소지역 여부(잘 모르겠어요)')));
  const crowded = runPath({ ...base, A4: { dong: '호평동' } }, 'reduction');
  assert.ok(!crowded.seq.includes('A4b'));
  const pre = runPath({ ...base, G3: { start_date: '2025-06-01' } }, 'reduction');
  assert.ok(!pre.seq.includes('A4b'));
});

test('F6: 개인·법인 미정에서 법인 쪽이 비청년(최대주주 아님·모름)이면 A5를 묻는다', () => {
  const base = { G1: { situation: 'pre_undecided' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '서울특별시', sigungu: '강남구' }, A1: { age: 30 }, A2: { industry: 'programming' }, A3a: { dilution_risk: 'no' }, A5: { revenue_y1: 90000000, revenue_y2: 120000000 } };
  for (const ls of ['no', 'unknown']) {
    const { seq, report } = runPath({ ...base, A3: { largest_shareholder: ls } }, 'reduction');
    assert.ok(seq.includes('A5'), ls);
    assert.ok(mainR(report, 'corporation').inputs_echo.revenue_by_year);
  }
  assert.ok(!runPath({ ...base, A3: { largest_shareholder: 'yes' } }, 'reduction').seq.includes('A5'));
});

test('F7: 도달할 수 없던 g2_reconfirm 검증을 지웠고, 운영 중 개인이 법인 전환 선택지를 보내면 형식 오류로 되묻는다', () => {
  assert.equal(TREE.reask.g2_reconfirm, undefined);
  assert.ok(!readFileSync(new URL('../src/interview/flow.js', import.meta.url), 'utf8').includes('g2_reconfirm'));
  assert.equal(TREE.questions.G2.validate, undefined);
  let r = startInterview({}, ictx);
  r = answerInterview({ state: r.state, question_id: 'G0', answer: { focus: 'all' } }, ictx); // G0 추가(페르소나 시험 반영)
  r = answerInterview({ state: r.state, question_id: 'G1', answer: { situation: 'run_ind' } }, ictx);
  const x = answerInterview({ state: r.state, question_id: 'G2', answer: { origin: 'own_sole_prop' } }, ictx);
  assert.equal(x.question_id, 'G2');
  assert.ok(x.reask.includes('허용값'));
});

test('M1: 나이 모름이면 ①·②에 「만 41세」 대신 「나이 미응답, 비청년 기준으로 계산」', () => {
  const { report } = runPath({ ...PATHS.p1, A1: { age: null }, A5: { revenue_y1: null, revenue_y2: null } });
  assert.ok(report.report.conclusion.includes('나이 미응답, 비청년 기준으로 계산'));
  assert.ok(!report.report.conclusion.includes('41'));
  const row = report.report.basis.find(b => b.item.startsWith('청년 여부'));
  assert.equal(row.result, '나이 미응답, 비청년 기준으로 계산');
  assert.ok(!report.report.basis.some(b => b.result.includes('만 41세')));
});

test('M2: 연구 조직·스톡옵션 모름은 엔진에 no로 넘기고 ⑤에만 적는다(R-1·S-1·ACT-RND-FILE·T-20·T-21 없음)', () => {
  // G0 추가 뒤 C3가 예산에 들도록 관심 주제를 「해외 매출·외주」로 둔다
  const { report } = runPath({ ...PATHS.p3, G5: {revenue_main:'overseas_b2b_direct',revenue_second:'none'}, G0: { focus: 'devtax' }, A3a: { dilution_risk: 'no' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'unknown', stock_option: 'unknown' } });
  const d = report.engine_outputs.devtax;
  assert.equal(d.inputs_echo.has_rnd_team, 'no');
  assert.equal(d.inputs_echo.stock_option_plan, 'no');
  assert.ok(!d.result.items.some(i => ['R-1', 'R-2', 'S-1'].includes(i.id)));
  assert.ok(!report.report.actions.some(a => a.id === 'ACT-RND-FILE'));
  assert.ok(!trapIds(report).some(t => t === 'T-20' || t === 'T-21'));
  assert.ok(report.report.assumptions.some(a => a.item === '연구 조직(잘 모르겠어요)'));
  assert.ok(report.report.assumptions.some(a => a.item === '스톡옵션 계획(잘 모르겠어요)'));
  const yes = runPath({ ...PATHS.p3, G5: {revenue_main:'overseas_b2b_direct',revenue_second:'none'}, G0: { focus: 'devtax' }, A3a: { dilution_risk: 'no' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'planning', stock_option: 'yes' } }).report;
  assert.ok(yes.report.actions.some(a => a.id === 'ACT-RND-FILE'));
  assert.ok(trapIds(yes).includes('T-21') || yes.report.traps.length === 6);
});

test('M3: 엔진이 대표 급여를 줄이면 표에 「실제 반영」을 병기하고 ⑤에 경고를 적는다', () => {
  const { report } = runPath({ ...PATHS.p2, B1: { annual_profit: 30000000 }, B2: { ceo_salary: null, dependents: 1 } });
  const row = report.engine_outputs.conversion.find(x => x.ceo_salary === 60000000 && x.corp_extra_cost === 6000000 && x.retained_mode === 'dividend_all');
  const actual = row.output.result.corporation.ceo_salary;
  assert.ok(actual < 60000000);
  assert.ok(report.report_markdown.includes(`60,000,000원(실제 반영 ${actual.toLocaleString('en-US')}원)`));
  assert.ok(report.report.assumptions.some(a => a.value === `실제 반영 ${actual.toLocaleString('en-US')}원` && a.why.includes('줄여 계산했습니다')));
});

test('M4: 지금 감면율 모름(0%·50%)으로 유리한 쪽이 갈리면 ①에 명시', () => {
  // 3차 페르소나 R5 반영 뒤에도 개업일·지역을 모르면 종전처럼 0%·50% 두 경우로 계산한다.
  const ans = { G1: { situation: 'run_ind' }, B0: { current_reduction_rate: 'unknown' }, G3: { start_date: null }, G4: { sido: 'unknown' }, A1: { age: null }, B1: { annual_profit: 60000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' } };
  const { report } = runPath(ans, 'conversion');
  assert.ok(report.report.conclusion.includes('지금 감면 여부에 따라 유리한 쪽이 달라집니다'));
  const same = runPath({ ...ans, B1: { annual_profit: 150000000 } }, 'conversion').report;
  assert.ok(!same.report.conclusion.includes('지금 감면 여부에 따라'));
});

test('M5: C1b가 예산으로 빠져도 ⑤에 「묻지 못한 항목」으로 적는다', () => {
  const state = { v: 1, tv: TREE.tree_version, rv: rules.rules_version, m: 'devtax', a: { G1: { situation: 'run_ind' }, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'none' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } }, k: ['G1', 'G5', 'C1', 'C2', 'C3'], p: {}, r: {}, ms: 1 };
  const p = plan(TREE, state, { rules, now: NOW });
  const c1b = p.remaining.find(x => x.id === 'C1b');
  assert.ok(c1b);
  const forced = { ...p, remaining: [], dropped: [c1b], next: null };
  const E = runEngines(TREE, state, forced, { rules, now: NOW });
  assert.ok(E.rows.some(r => r.item === '해외 공급 용역 종류(묻지 못한 항목)'));
});

test('M6: G2a에서 「회사 사업 일부를 떼어 나와 시작」은 「잘 모르겠어요」로 적지 않는다', () => {
  const { report } = runPath({ ...PATHS.p1, G2: { origin: 'took_over' }, G2a: { takeover_type: 'spinoff' } });
  const rows = report.report.assumptions;
  assert.ok(rows.some(a => a.item === '회사 사업 일부를 떼어 나온 창업(답한 값)' && a.kind === '가정' && a.why.includes('시행령 제5조제21항')));
  assert.ok(!rows.some(a => a.item.startsWith('넘겨받은 방식(잘 모르겠어요)')));
  const unk = runPath({ ...PATHS.p1, G2: { origin: 'took_over' }, G2a: { takeover_type: 'unknown' } }).report;
  assert.ok(unk.report.assumptions.some(a => a.item.startsWith('넘겨받은 방식(잘 모르겠어요)')));
});

test('M7: 운영비만 모르면 결론은 600만원 기준이고 0원 비교를 병기하며 급여는 언급하지 않는다', () => {
  const { report } = runPath(PATHS.p2);
  const c = report.report.conclusion;
  // ① 2~3문장으로 줄여 비교 결론을 한 문장에 담는다(페르소나 시험 반영)
  assert.ok(c.startsWith('지금 가정(법인 운영비 6,000,000원)에서는 법인이 1년에 4,397,547원 적게 내며'), c);
  assert.ok(c.includes('(0원이면 법인이 1년에 8,989,947원 적게 냄)'));
  assert.ok(!c.includes('대표 급여'));
  assert.ok(c.includes('운영비에 따라 손익분기가 크게 달라집니다'));
});

test('T1: 법인 첫해 연환산 값으로 T-06을 쓰고, 경우별 결과에서도 시나리오별로 쓴다', () => {
  const corp = runPath({ G1: { situation: 'run_corp' }, G2: NEW, G3: { start_date: '2026-07-01' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A1: { age: 45 }, A2: { industry: 'programming' }, A5: { revenue_y1: 60000000, revenue_y2: null } }, 'reduction').report;
  const t = corp.report.traps.find(x => x.id === 'T-06').text;
  assert.ok(t.includes('2026년은 연환산 수입금액 120,000,000원이 기준 104,000,000원보다 16,000,000원 많아 감면율 0%입니다'), t);
  assert.ok(!t.includes('남았습니다'));
  const multi = runPath({ G1: { situation: 'run_ind' }, G2: NEW, G3: { start_date: '2026-03-02' }, G4: { sido: '경기도', sigungu: '화성시' }, A1: { age: 45 }, A2: { industry: 'programming' }, A4: { decline_area: 'unknown' }, A5: { revenue_y1: 90000000, revenue_y2: 200000000 } }, 'reduction').report;
  assert.ok(mainR(multi, 'individual').result.scenarios.length === 2);
  const t2 = multi.report.traps.find(x => x.id === 'T-06').text;
  assert.ok(t2.includes('수도권 인구감소지역: 2026년은') && t2.includes('수도권(과밀억제권역·인구감소지역 제외): 2026년은'), t2);
});

test('T2: 함정이 6개를 넘으면 중요도 순(원천징수·감면 신청·최저한세 먼저)으로 자른다', () => {
  const { report } = runPath({ ...PATHS.p3, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'overseas_b2c_web_stripe' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'unknown' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'overseas_individual' } });
  const ids = trapIds(report);
  assert.equal(ids.length, 6);
  assert.deepEqual(ids.slice(0, 4), ['T-18a', 'T-23', 'T-22', 'T-04']);
  assert.ok(!ids.includes('T-17')); // 번호순이면 남고 중요도순이면 빠짐
  assert.ok(Object.values(TREE.traps).every(x => typeof x.priority === 'number'));
});

test('T3: T-03·T-22는 첫 시나리오가 아니라 모든 경우·연도의 실제 적용 감면율로 판단', () => {
  // 최대주주 모름 → 청년(50%)·비청년(비율 없음) 두 경우. 두 번째 경우가 T-03 조건
  const a = runPath({ G1: { situation: 'pre_corp' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '서울특별시', sigungu: '강남구' }, A1: { age: 30 }, A2: { industry: 'programming' }, A3: { largest_shareholder: 'unknown' }, A5: { revenue_y1: null, revenue_y2: null } }, 'reduction').report;
  assert.equal(mainR(a, 'corporation').result.scenarios[0].youth, true);
  assert.ok(trapIds(a).includes('T-03'));
  // 법인 비청년 수도권 그 밖: 기본 25%, 수입금액 조건부 75% → T-22
  const b = runPath({ G1: { situation: 'pre_corp' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '경기도', sigungu: '화성시' }, A1: { age: 45 }, A2: { industry: 'programming' }, A4: { decline_area: 'no' }, A5: { revenue_y1: null, revenue_y2: null } }, 'reduction').report;
  assert.equal(mainR(b, 'corporation').result.rate, 0.25);
  assert.ok(trapIds(b).includes('T-22'));
});

test('T4: T-07은 개인이면 「이 도구에서 연환산하지 않음」으로 구분', () => {
  const ind = runPath({ G1: { situation: 'run_ind' }, G2: NEW, G3: { start_date: '2026-03-02' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A1: { age: 45 }, A2: { industry: 'programming' }, A5: { revenue_y1: 90000000, revenue_y2: null } }, 'reduction').report;
  const t = ind.report.traps.find(x => x.id === 'T-07').text;
  assert.ok(t.startsWith('이 도구는 개인의 첫해 수입금액을 1년으로 환산하지 않았습니다.'));
  const corp = runPath({ G1: { situation: 'run_corp' }, G2: NEW, G3: { start_date: '2026-07-01' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A1: { age: 45 }, A2: { industry: 'programming' }, A5: { revenue_y1: 60000000, revenue_y2: null } }, 'reduction').report;
  assert.ok(corp.report.traps.find(x => x.id === 'T-07').text.startsWith('법인의 첫 사업연도가'));
});

test('T5: 개인·법인 미정이면 T-08에 법인 결과도, 운영비 0원 입력이면 T-14에 600만원 비교값', () => {
  const { report } = runPath({ G1: { situation: 'pre_undecided' }, G2: NEW, G3: { start_date: '2027-03-02' }, G4: { sido: '서울특별시', sigungu: '강남구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 29 }, A2: { industry: 'programming' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'no' }, B1: { annual_profit: 80000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 0, retained_plan: 'retain' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no', stock_option: 'no' } });
  const t8 = report.report.traps.find(x => x.id === 'T-08');
  assert.ok(t8 && t8.text.includes('개인사업자 75%, 법인 75%'), t8 && t8.text);
  assert.ok(report.engine_outputs.conversion.some(x => x.corp_extra_cost === 6000000));
  const t14 = report.report.traps.find(x => x.id === 'T-14');
  // ④는 ①과 숫자를 반복하지 않고 ②의 비교표를 가리킨다(페르소나 시험 반영). 600만원 비교값은 표에 있다.
  if (t14) assert.ok(t14.text.includes('②의 비교표'));
  assert.ok(report.report_markdown.includes('| 40,000,000원 | 6,000,000원 |'));
});

test('R1: 비교 계산을 돌리면 개인·법인 미정과 감면 제외 경로에서도 ①에 비교와 감면 결론을 함께 쓴다', () => {
  const und = runPath({ G1: { situation: 'pre_undecided' }, G2: NEW, G3: { start_date: '2027-03-02' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 29 }, A2: { industry: 'programming' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'no' }, B1: { annual_profit: 80000000 }, B2: { ceo_salary: 40000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no', stock_option: 'no' } }).report;
  assert.ok(und.report.conclusion.startsWith('지금 가정')); // 운영비 기준이 괄호로 붙음
  assert.ok(und.report.conclusion.includes('개인사업자·법인 어느 쪽으로 시작해도'));
  const ex = runPath({ G1: { situation: 'run_ind' }, G2: { origin: 'expansion' }, G3: { start_date: '2026-02-01' }, G4: { sido: '서울특별시', sigungu: '마포구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, B1: { annual_profit: 50000000 }, B2: { ceo_salary: 30000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } }).report;
  assert.ok(/적게 (냅니다|내며)/.test(ex.report.conclusion) && ex.report.conclusion.includes('창업으로 보지 않을 가능성이 높아')); // 비교 문장을 한 문장으로 합침
});

test('R2: 비청년 소규모 특례로 연도별 비율이 기본보다 높으면 ①에 조건과 비율을 쓴다', () => {
  const { report } = runPath({ G1: { situation: 'pre_ind' }, G2: NEW, G3: { start_date: '2026-06-01' }, G4: { sido: '경기도', sigungu: '화성시' }, A1: { age: 45 }, A2: { industry: 'programming' }, A4: { decline_area: 'no' }, A5: { revenue_y1: 90000000, revenue_y2: 150000000 } }, 'reduction');
  const c = report.report.conclusion;
  assert.ok(c.includes('창업중소기업 세액감면 25% 비율') && c.includes('그 해 수입금액이 104,000,000원 이하이면 75%입니다(입력 기준 2026년 75%, 2027년 25%).'), c); // ① 한 문장으로 합침
  assert.ok(c.includes('확인되지 않은 항목이 있어 ⑤를 먼저 확인해 주세요.'));
});

test('R3: 사업장 위치 결정은 감면이 열려 있을 때만, 원화 입금 증빙은 외국환은행 원화 수령일 때만', () => {
  const ex = runPath({ ...PATHS.p1, G2: { origin: 'expansion' } }).report;
  assert.ok(!ex.report.actions.some(a => a.id === 'ACT-LOCATION'));
  assert.ok(runPath(PATHS.p1).report.report.actions.some(a => a.id === 'ACT-LOCATION'));
  const pg = runPath({ ...PATHS.p3, C1: { b2b_collection: 'overseas_pg_settlement', customer_kr_pe: 'no' } }).report;
  assert.ok(pg.engine_outputs.devtax.result.items.some(i => i.id === 'V-3'));
  assert.ok(!pg.report.actions.some(a => a.id === 'ACT-FX-EVIDENCE'));
});

test('R4: 조문 원문 기호(<20><21>)를 「시행령 제5조제20항·제21항」으로 표기', () => {
  const raw = readFileSync(new URL('../interview/tree-2026-12-02.json', import.meta.url), 'utf8');
  assert.ok(!/<\d+>/.test(raw));
  assert.ok(raw.includes('조세특례제한법 시행령 제5조제20항') && raw.includes('조세특례제한법 시행령 제5조제20항·제21항'));
  assert.ok(raw.includes('100분의 30'));
});

test('R5: 감면액 예시에서 5억원 한도가 적용되면 표기', () => {
  const { report } = runPath({ G1: { situation: 'run_ind' }, G2: NEW, G3: { start_date: '2026-01-05' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 30 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, B1: { annual_profit: 3000000000 }, B2: { ceo_salary: 60000000, dependents: 1 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } });
  const row = report.report.basis.find(b => b.item.startsWith('감면액 예시(개인사업자'));
  assert.ok(row.result.includes('(감면한도 5억원 적용, 제6조제13항)'), row.result);
});

test('C1: 상담 전송이 꺼져 있으면 「진단서를 보내 상담 요청」 문장 없이 꺼짐 안내만', () => {
  const off = runPath(PATHS.p1).report;
  assert.ok(!off.report_markdown.includes('이 진단서를 그대로 보내'));
  assert.ok(off.report_markdown.includes('상담 전송 기능이 꺼져 있습니다'));
  let r = startInterview({}, { ...ictx, consultEnabled: true });
  while (r.type === 'question') r = answerInterview({ state: r.state, question_id: r.question_id, answer: PATHS.p1[r.question_id] }, { ...ictx, consultEnabled: true });
  // 2026-12-02: 켜져 있을 때 안내 문구를 「상담 신청」 요청 안내로 바꿈
  assert.ok(r.report_markdown.includes('이 진단서를 공인회계사 임지훈에게 보내 상담을 신청하실 수 있습니다. 신청하려면 「상담 신청」이라고 말씀해 주세요.'));
  assert.deepEqual([r.report.consult.available, r.report.consult.tool], [true, 'request_interview_consult']);
});

test('C2: 중간 요약은 이미 답한 질문을 「뒤에서 여쭙겠습니다」로 안내하지 않는다', () => {
  const quote = '해외 고객사 대금은 국내 은행에서 원화로 받고, 고객사는 한국 지사가 없어요';
  const P = { ...PATHS.p3, G4: { sido: '부산광역시', sigungu: '해운대구' } }; // 과밀억제권역 안내가 먼저 나오지 않는 지역
  const { responses } = runPath(P, 'all', { prefill: [{ question_id: 'C1', answer: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, user_quote: quote }] });
  const mid = responses.find(r => r.midpoint_summary).midpoint_summary;
  assert.ok(!mid.includes('뒤에서 대금 수령 방식을 묻겠습니다'), mid);
  const { responses: r2 } = runPath(P);
  assert.ok(r2.find(r => r.midpoint_summary).midpoint_summary.includes('뒤에서 대금 수령 방식을 묻겠습니다'));
});

test('C3: 시작 문구가 실제 동작(불리한 가정 또는 경우별 결과)과 맞다', () => {
  assert.ok(TREE.intro.includes('불리한 쪽으로 가정하거나 경우별 결과를 함께 보여 드립니다'));
  assert.ok(startInterview({}, ictx).intro.includes('경우별 결과를 함께 보여 드립니다'));
});

test('O1: 순이익 1억원 이상 비교면 ⑥에 사회보험 상·하한 미반영 안내', () => {
  const big = runPath(PATHS.p2).report;
  assert.ok(big.report.review_points.includes(TREE.report.high_income_note));
  const small = runPath({ ...PATHS.p2, B1: { annual_profit: 80000000 } }).report;
  assert.ok(!small.report.review_points.includes(TREE.report.high_income_note));
});
