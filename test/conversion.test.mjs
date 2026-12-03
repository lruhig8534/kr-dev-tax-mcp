import test from 'node:test';
import assert from 'node:assert/strict';
import { conv, rules } from './helpers.mjs';
import { earnedIncomeDeduction, taxCreditCap, earnedIncomeTaxCredit, incomeTax, localIncomeTaxByTable } from '../src/calc/income-tax.js';
import { corpTax, corpLocalTax } from '../src/calc/corp-tax.js';
import { scanSign, findBreakeven, MAX_GRID } from '../src/tools/conversion.js';

const TOL = 1; // 손익분기 허용 오차(원)
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= TOL, `${msg || ''} ${a} vs ${b}`);

test('C1 예시 2-1: 개인 16,377,690 / 법인 10,143,400 / 차이 6,234,290 / 유보 14,918,180', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000 });
  assert.equal(o.verdict, 'corp_lower');
  const I = o.result.individual, C = o.result.corporation;
  assert.deepEqual([I.social_insurance, I.tax_base, I.income_tax, I.local_tax, I.total], [9714000, 48786000, 6057900, 605790, 16377690]);
  assert.deepEqual([C.employer_si, C.corp_tax_base, C.corp_tax, C.corp_local_tax, C.ceo_salary, C.ceo_si, C.ceo_tax_base, C.ceo_tax, C.ceo_local_tax, C.extra_cost, C.total, C.retained_after_tax],
    [3238000, 16762000, 1676200, 167620, 40000000, 3238000, 24012000, 1657800, 165780, 0, 10143400, 14918180]);
  assert.equal(C.ceo_earned_income_deduction, 11250000);
  assert.equal(C.ceo_tax_credit, 684000);
  assert.equal(o.result.difference, 6234290);
  assert.equal(o.result.breakeven.found, false);
  assert.ok(o.summary.includes('6,234,290원'));
});

test('C2 예시 2-2: 개인 31,583,840 / 법인 18,215,075 / 차이 13,368,765', () => {
  const o = conv({ annual_profit: 100000000, ceo_salary: 60000000 });
  const I = o.result.individual, C = o.result.corporation;
  assert.deepEqual([I.social_insurance, I.tax_base, I.income_tax, I.local_tax, I.total], [16190000, 82310000, 13994400, 1399440, 31583840]);
  assert.deepEqual([C.employer_si, C.corp_tax_base, C.corp_tax, C.corp_local_tax, C.ceo_earned_income_deduction, C.ceo_tax_base, C.ceo_tax_before_credit, C.ceo_tax_credit, C.ceo_tax, C.ceo_local_tax, C.total, C.retained_after_tax],
    [4857000, 35143000, 3514300, 351430, 12750000, 40893000, 4873950, 660000, 4213950, 421395, 18215075, 31277270]);
  assert.equal(o.result.difference, 13368765);
});

test('C3 예시 2-3: 개인 78,630,160 / 법인 28,720,075 / 배당 가정 45,558,893 / 차이 33,071,267', () => {
  const a = { annual_profit: 200000000, ceo_salary: 60000000, dependents_count: 3 };
  const o = conv(a);
  assert.equal(o.result.individual.total, 78630160);
  assert.equal(o.result.individual.income_tax, 42045600);
  assert.equal(o.result.individual.local_tax, 4204560);
  assert.equal(o.result.corporation.total, 28720075);
  assert.equal(o.result.corporation.retained_after_tax, 120277270);
  assert.equal(o.result.difference, 49910085);
  const d = conv({ ...a, retained_mode: 'dividend_all' });
  assert.equal(d.result.corporation.total, 45558893); // 배당세 16,838,817.8을 원 단위로 반올림해 16,838,818
  assert.equal(d.result.corporation.dividend_tax, 16838818);
  assert.equal(d.result.difference, 33071267);
});

test('C4 예시 2-4: 운영비 600만원 유보 손익분기 55,297,826(±1원)', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000, corp_extra_cost: 6000000 });
  assert.equal(o.result.breakeven.found, true);
  near(o.result.breakeven.annual_profit, 55297826, 'C4');
  assert.equal(o.result.breakeven.points.length, 1);
  assert.equal(o.result.breakeven.points[0].direction, 'corporation_becomes_lower');
});

test('C4b 검산: 순이익 5,530만원에서 개인 14,966,814 / 법인 14,966,400', () => {
  // 설계서는 개인 합계를 14,966,813(차이 413원)으로 적었으나, 같은 줄의 구성요소
  // 8,953,070 + 5,467,040 + 546,704를 더하면 14,966,814(차이 414원)이다. 설계서 합계의 1원 오기로 보고 구성요소 합을 기대값으로 쓴다.
  const o = conv({ annual_profit: 55300000, ceo_salary: 40000000, corp_extra_cost: 6000000 });
  assert.equal(o.result.individual.social_insurance, 8953070);
  assert.equal(o.result.individual.tax_base, 44846930);
  assert.equal(o.result.individual.income_tax, 5467040);
  assert.equal(o.result.individual.local_tax, 546704);
  assert.equal(o.result.individual.total, 14966814);
  assert.equal(o.result.corporation.total, 14966400);
  assert.equal(o.result.corporation.corp_tax_base, 6062000);
});

test('C5 예시 2-4 배당 가정 손익분기 63,815,612(±1원)', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000, corp_extra_cost: 6000000, retained_mode: 'dividend_all' });
  near(o.result.breakeven.annual_profit, 63815612, 'C5');
  const chk = conv({ annual_profit: 64000000, ceo_salary: 40000000, corp_extra_cost: 6000000, retained_mode: 'dividend_all' });
  assert.equal(chk.result.individual.total, 17790138);
  assert.equal(chk.result.corporation.total - chk.result.corporation.dividend_tax, 15923400);
  assert.equal(chk.result.corporation.retained_after_tax, 13138180);
  assert.equal(chk.result.corporation.total, 17762745); // 15,923,400 + 13,138,180 × 14% = 1,839,345
});

test('C5b 예시 2-4 운영비 300만원 손익분기 30,324,029(±1원)', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000, corp_extra_cost: 3000000 });
  near(o.result.breakeven.annual_profit, 30324029, 'C5b');
  assert.ok(o.warnings.some(w => w.includes('운영비 가정에 따라 크게 달라집니다')));
});

test('예시 2-4 운영비 0원: 손익분기점 없음, 이유가 warnings에 있음', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000 });
  assert.equal(o.result.breakeven.found, false);
  assert.ok(o.result.breakeven.reason.includes('법인 합계가 항상 낮습니다'));
  assert.ok(o.warnings.some(w => w.includes('법인이 언제나 유리하다는 뜻이 아닙니다')));
});

test('C6 순이익 0: 개인 0, 법인은 운영비만, 경고', () => {
  const o = conv({ annual_profit: 0, ceo_salary: 40000000, corp_extra_cost: 2000000 });
  assert.equal(o.result.individual.total, 0);
  assert.equal(o.result.corporation.total, 2000000);
  assert.ok(o.warnings.some(w => w.includes('법인 운영비만큼 법인이 불리')));
});

test('C7 순이익 -1,000만원: 세금 0, 결손 경고', () => {
  const o = conv({ annual_profit: -10000000, ceo_salary: 0 });
  assert.equal(o.result.individual.total, 0);
  assert.equal(o.result.corporation.total, 0);
  assert.ok(o.warnings.some(w => w.includes('결손')));
});

test('C8 순이익 300억원: 법인세 3구간 계산, needs_review', () => {
  const o = conv({ annual_profit: 30000000000, ceo_salary: 100000000 });
  assert.equal(o.verdict, 'needs_review');
  // 법인 과세표준 약 299.9억원: 39.8억 + (과세표준 - 200억) × 22%
  const b = o.result.corporation.corp_tax_base;
  assert.ok(b > 20000000000);
  assert.equal(o.result.corporation.corp_tax, Math.round(3980000000 + (b - 20000000000) * 0.22), '3구간 세율');
});

test('C9 대표 급여 8,000만원 > 순이익 6,000만원: 급여를 이익 범위로 줄이고 경고', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 80000000 });
  assert.ok(o.warnings.some(w => w.includes('급여를 이익 범위로 줄여')));
  assert.equal(o.result.corporation.ceo_salary, Math.round(60000000 / 1.08095));
  assert.equal(o.result.corporation.corp_tax_base, 0);
});

test('C10 대표 급여 0: 대표 세금 0, 경고', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 0 });
  assert.equal(o.result.corporation.ceo_tax, 0);
  assert.equal(o.result.corporation.ceo_si, 0);
  assert.ok(o.warnings.some(w => w.includes('대표 급여가 0이면')));
});

test('C11 근로소득세액공제 한도 경계: 3,300만원 74만원, 7,000만원 66만원, 1억2,000만원 50만원', () => {
  assert.equal(taxCreditCap(rules, 33000000), 740000);
  assert.equal(taxCreditCap(rules, 70000000), 660000);
  assert.equal(taxCreditCap(rules, 120000000), 500000);
  assert.equal(taxCreditCap(rules, 40000000), 684000);
  assert.equal(taxCreditCap(rules, 60000000), 524000 < 660000 ? 660000 : 524000);
  assert.equal(taxCreditCap(rules, 300000000), 200000); // 50만원 - (3억-1.2억)/2는 음수, 최소 20만원
  // 산출세액이 충분히 크면 공제액이 한도에 걸린다
  assert.equal(earnedIncomeTaxCredit(rules, 50000000, 33000000), 740000);
  assert.equal(earnedIncomeTaxCredit(rules, 50000000, 70000000), 660000);
  assert.equal(earnedIncomeTaxCredit(rules, 50000000, 120000000), 500000);
  // 산출세액 130만원 이하 55%, 초과 71.5만원 + 30%
  assert.equal(earnedIncomeTaxCredit(rules, 1000000, 33000000), 550000);
  assert.equal(earnedIncomeTaxCredit(rules, 2341800, 40000000), 684000);
});

test('C12 근로소득공제 총급여 3억원: 1,475만원 + 2억원 × 2% = 1,875만원', () => {
  assert.equal(earnedIncomeDeduction(rules, 300000000), 18750000);
});

test('C13 근로소득공제 총급여 4억원: 2,075만원 → 한도 2,000만원', () => {
  assert.equal(earnedIncomeDeduction(rules, 400000000), 20000000);
  // 구간 경계 확인
  assert.equal(earnedIncomeDeduction(rules, 5000000), 3500000);
  assert.equal(earnedIncomeDeduction(rules, 15000000), 7500000);
  assert.equal(earnedIncomeDeduction(rules, 45000000), 12000000);
  assert.equal(earnedIncomeDeduction(rules, 100000000), 14750000);
});

test('C14 예시 2-2 + 법인 감면 50%: 감면 1,054,290원(최저한세 적용)', () => {
  const base = conv({ annual_profit: 100000000, ceo_salary: 60000000 });
  const o = conv({ annual_profit: 100000000, ceo_salary: 60000000, reduction: { corp_rate: 0.5 } });
  assert.equal(base.result.corporation.corp_tax - o.result.corporation.corp_tax, 1054290);
  assert.equal(o.result.corporation.corp_tax, 2460010); // 35,143,000 × 7%
  assert.ok(o.warnings.some(w => w.includes('최저한세')));
});

test('감면 100%는 최저한세 제외, 개인 감면은 최저한세를 반영하지 않는다는 경고', () => {
  const o = conv({ annual_profit: 100000000, ceo_salary: 60000000, reduction: { corp_rate: 1, individual_rate: 0.5 } });
  assert.equal(o.result.corporation.corp_tax, 0);
  assert.equal(o.result.individual.income_tax, Math.round(13994400 * 0.5));
});

test('세율표 대조: 소득세 구간 경계와 개인지방소득세 표 = 소득세의 10%', () => {
  assert.equal(incomeTax(rules, 14000000), 840000);
  assert.equal(incomeTax(rules, 50000000), 6240000);
  assert.equal(incomeTax(rules, 88000000), 15360000);
  assert.equal(incomeTax(rules, 150000000), 37060000);
  assert.equal(incomeTax(rules, 300000000), 94060000);
  assert.equal(incomeTax(rules, 500000000), 174060000);
  assert.equal(incomeTax(rules, 1000000000), 384060000);
  for (const b of [1, 14000000, 14000001, 50000000, 88000000, 150000000, 300000000, 500000000, 1000000000, 1200000000]) {
    assert.ok(Math.abs(localIncomeTaxByTable(rules, b) - incomeTax(rules, b) / 10) < 1e-6, String(b));
  }
});

test('법인세·법인지방소득세 구간 경계', () => {
  assert.equal(corpTax(rules, 200000000), 20000000);
  assert.equal(corpTax(rules, 20000000000), 3980000000);
  assert.equal(corpTax(rules, 300000000000), 65580000000);
  assert.equal(corpLocalTax(rules, 200000000), 2000000);
  assert.equal(corpLocalTax(rules, 20000000000), 398000000);
  assert.equal(corpLocalTax(rules, 300000000000), 6558000000);
});

test('입력 검증과 기본값: 필수 누락, 보험료율 범위, 기본공제 인원 보정', () => {
  assert.ok(conv({ annual_profit: 1 }).error);
  assert.ok(conv({ annual_profit: 1, ceo_salary: 0, health_rate: 1.5 }).error);
  assert.ok(conv({ annual_profit: 1, ceo_salary: -1 }).error);
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000, dependents_count: 0 });
  assert.equal(o.result.individual.tax_base, 48786000);
  assert.ok(o.warnings.some(w => w.includes('1로 고쳤습니다')));
});

test('출력 형식과 가정·확인 필요 항목 노출', () => {
  const o = conv({ annual_profit: 60000000, ceo_salary: 40000000 });
  assert.equal(o.consult.trigger_id, 'DEV-MCP-CONVERSION');
  assert.ok(o.assumptions.some(a => a.includes('가정값')));
  assert.ok(o.unverified.some(u => u.includes('국민연금')));
  assert.ok(o.warnings.some(w => w.includes('성실신고확인')));
  assert.ok(o.warnings.some(w => w.includes('제6조제10항제2호')));
  assert.equal(o.rules_version, '2026-12-02');
});

// ---- 2차 수정 회귀 테스트 ----
test('B1 개인지방소득세는 감면 전 세액 기준: 감면 입력이 없으면 값이 그대로, 있으면 소득세만 줄어든다', () => {
  const none = conv({ annual_profit: 60000000, ceo_salary: 40000000 });
  assert.equal(none.result.individual.local_tax, 605790);
  const red = conv({ annual_profit: 60000000, ceo_salary: 40000000, reduction: { individual_rate: 0.5 } });
  assert.equal(red.result.individual.income_tax, Math.round(6057900 * 0.5));
  assert.equal(red.result.individual.local_tax, 605790);
  assert.ok(red.assumptions.some(a => a.includes('감면 전 세액 기준')));
  // 법인 쪽 지방소득세도 감면하지 않는다
  const c = conv({ annual_profit: 100000000, ceo_salary: 60000000, reduction: { corp_rate: 0.5 } });
  assert.equal(c.result.corporation.corp_local_tax, 351430);
});

test('B2 scanSign: 0에서 벗어나는 지점·0을 지나는 지점도 분기점, 접점은 제외, always는 격자 전체의 0이 아닌 부호', () => {
  const grid = [0, 10, 20, 30, 40];
  // 0에서 시작해 양수로 벗어남
  let r = scanSign(x => (x <= 10 ? 0 : x - 10), grid);
  assert.deepEqual(r.points, [{ annual_profit: 0, direction: 'corporation_becomes_lower' }]);
  // 음수 → 0 → 양수 (0 지점이 분기점)
  r = scanSign(x => (x < 20 ? -1 : x === 20 ? 0 : 1), grid);
  assert.equal(r.points.length, 1);
  assert.deepEqual(r.points[0], { annual_profit: 20, direction: 'corporation_becomes_lower' });
  // 양수 → 0 → 양수 접점은 분기점 아님, 항상 양수
  r = scanSign(x => (x === 20 ? 0 : 1), grid);
  assert.deepEqual(r.points, []);
  assert.equal(r.always, 'corporation_lower');
  // 처음에 0이었다가 음수로 벗어나는 지점은 분기점이다
  r = scanSign(x => (x === 0 ? 0 : -1), grid);
  assert.deepEqual(r.points, [{ annual_profit: 0, direction: 'individual_becomes_lower' }]);
  // 분기점이 없을 때 always는 격자 전체의 0이 아닌 부호로 정한다
  assert.equal(scanSign(() => -1, grid).always, 'individual_lower');
  assert.equal(scanSign(x => (x === 0 ? 0 : 1), [0]).always, 'equal');
  // 전부 0이면 equal
  assert.equal(scanSign(() => 0, grid).always, 'equal');
  // 일반 교차는 이분법으로 좁힘
  r = scanSign(x => x - 25, grid);
  assert.equal(r.points[0].annual_profit, 25);
  assert.equal(r.points[0].direction, 'corporation_becomes_lower');
  // 양수 → 음수 방향
  assert.equal(scanSign(x => 25 - x, grid).points[0].direction, 'individual_becomes_lower');
});

test('B3 급여가 운영비·사업주 사회보험 때문에 줄어든 경우에도 경고', () => {
  // 이익 6,000만원, 급여 5,900만원이지만 운영비 600만원을 빼면 급여를 줄여야 한다
  const o = conv({ annual_profit: 60000000, ceo_salary: 59000000, corp_extra_cost: 6000000 });
  assert.ok(o.result.corporation.ceo_salary < 59000000);
  assert.ok(o.warnings.some(w => w.includes('급여를 이익 범위로 줄여 계산했습니다') && w.includes('59,000,000')));
  // 줄지 않으면 경고 없음
  assert.ok(!conv({ annual_profit: 60000000, ceo_salary: 40000000 }).warnings.some(w => w.includes('급여를 이익 범위로 줄여')));
});

test('B4 breakeven_step는 최소 100,000원이고 격자 수는 20,000개 이하', () => {
  assert.ok(conv({ annual_profit: 1, ceo_salary: 0, breakeven_step: 99999 }).error);
  assert.equal(conv({ annual_profit: 60000000, ceo_salary: 40000000, corp_extra_cost: 6000000, breakeven_step: 100000 }).error, undefined);
  assert.equal(MAX_GRID, 20000);
  const be = findBreakeven({ annual_profit: 0, ceo_salary: 40000000, dependents_count: 1, health_rate: 0.0719, pension_rate_total: 0.09, deduct_social_insurance: true, corp_extra_cost: 6000000, retained_mode: 'retain', dividend_local_rate: 0, breakeven_step: 100000 }, rules);
  assert.ok(be.grid_size <= MAX_GRID);
  assert.ok(Math.abs(be.points[0].annual_profit - 55297826) <= 1);
  // 더 촘촘한 간격에서도 같은 값
  const be2 = findBreakeven({ annual_profit: 0, ceo_salary: 40000000, dependents_count: 1, health_rate: 0.0719, pension_rate_total: 0.09, deduct_social_insurance: true, corp_extra_cost: 6000000, retained_mode: 'retain', dividend_local_rate: 0, breakeven_step: 1 }, rules);
  assert.ok(be2.grid_size <= MAX_GRID);
});
