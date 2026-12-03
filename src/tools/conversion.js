// @ts-check
// 2번 도구 simulate_corp_conversion: 개인사업자와 법인의 한 해 세금·사회보험 부담 비교.
import { schema, validate } from '../schema.js';
import { table, val, assumed } from '../rules.js';
import { won } from '../dates.js';
import { incomeTax, earnedIncomeDeduction, earnedIncomeTaxCredit } from '../calc/income-tax.js';
import { corpTax, corpLocalTax } from '../calc/corp-tax.js';
import { buildOutput, buildError } from '../output.js';

export const conversionSchema = schema({
  annual_profit: { type: 'number', description: '대표 급여를 빼기 전 연 순이익(사업소득금액, 필요경비 차감 후, 원). 음수 허용' },
  ceo_salary: { type: 'number', minimum: 0, description: '법인일 때 대표 연 급여(총급여, 원)' },
  dependents_count: { type: 'integer', description: '본인 포함 기본공제 인원(기본 1, 1 미만이면 1로 고칩니다)' },
  health_rate: { type: 'number', minimum: 0, maximum: 1, description: '건강보험료율(기본 0.0719)' },
  pension_rate_total: { type: 'number', minimum: 0, maximum: 1, description: '국민연금 합계 보험료율 가정(기본 0.09, 법인은 절반씩 부담)' },
  deduct_social_insurance: { type: 'boolean', description: '본인 부담 사회보험료를 과세표준에서 빼는 단순화 가정(기본 true)' },
  corp_extra_cost: { type: 'number', minimum: 0, description: '법인 운영 추가비용(기장료·등기 등, 연, 원, 기본 0)' },
  retained_mode: { type: 'string', enum: ['retain', 'dividend_all'], description: '법인 남은 이익 처리 가정(기본 retain)' },
  dividend_local_rate: { type: 'number', minimum: 0, maximum: 1, description: '배당 지방소득세율(근거 확인 필요, 기본 0, 이용자 입력)' },
  reduction: {
    type: 'object',
    description: '1번 도구 결과의 감면율 반영. 예: {"individual_rate":0.5,"corp_rate":0.5}',
    properties: { individual_rate: { type: 'number', minimum: 0, maximum: 1 }, corp_rate: { type: 'number', minimum: 0, maximum: 1 } },
    additionalProperties: false
  },
  breakeven_step: { type: 'number', minimum: 100000, description: '손익분기 탐색 간격(원, 최소 100,000, 기본 10,000,000)' }
}, ['annual_profit', 'ceo_salary']);

/**
 * 한 해 부담 계산. 내부는 반올림하지 않은 실수로 계산하고 출력 단계에서만 원 단위로 반올림한다.
 * @param {any} p 정규화된 입력 @param {any} rules
 */
export function computeConversion(p, rules) {
  const P = p.annual_profit;
  const rate = p.health_rate + p.pension_rate_total;
  const share = assumed(rules, 'employer_share_ratio');
  const empRate = rate * share;
  const d = p.deduct_social_insurance ? 1 : 0;
  const ded = val(rules, 'basic_deduction_per_person') * p.dependents_count;
  const localRatio = val(rules, 'individual_local_tax_ratio');

  // 개인사업자
  const siInd = Math.max(0, P) * rate;
  const bInd = Math.max(0, P - siInd * d - ded);
  const tIndFull = incomeTax(rules, bInd);
  const tInd = tIndFull * (1 - (p.reduction?.individual_rate || 0));
  const lInd = tIndFull * localRatio; // 지방소득세는 감면하지 않고 감면 전 세액 기준(법인지방소득세와 같은 가정)
  const indTotal = tInd + lInd + siInd;

  // 법인
  const salary = Math.min(p.ceo_salary, Math.max(0, P - p.corp_extra_cost) / (1 + empRate));
  const esi = salary * empRate;
  const wsi = salary * rate * (1 - share);
  const bCorp = Math.max(0, P - salary - esi - p.corp_extra_cost);
  const tCorpFull = corpTax(rules, bCorp);
  const cr = p.reduction?.corp_rate || 0;
  let tCorp = tCorpFull;
  if (cr >= 1) tCorp = 0;
  else if (cr > 0) tCorp = Math.min(tCorpFull, Math.max(tCorpFull * (1 - cr), bCorp * val(rules, 'corp_min_tax_rate_sme')));
  const lCorp = corpLocalTax(rules, bCorp);
  const deduction = earnedIncomeDeduction(rules, salary);
  const bCeo = Math.max(0, salary - deduction - ded - wsi * d);
  const tCeoFull = incomeTax(rules, bCeo);
  const credit = earnedIncomeTaxCredit(rules, tCeoFull, salary);
  const tCeo = tCeoFull - credit;
  const lCeo = tCeo * localRatio;
  const retained = Math.max(0, bCorp - tCorp - lCorp);
  const divTax = p.retained_mode === 'dividend_all' ? retained * (val(rules, 'dividend_withholding_rate') + p.dividend_local_rate) : 0;
  const corpTotal = tCorp + lCorp + esi + wsi + tCeo + lCeo + p.corp_extra_cost + divTax;
  return {
    individual: { siInd, bInd, tIndFull, tInd, lInd, total: indTotal },
    corporation: { salary, esi, wsi, bCorp, tCorpFull, tCorp, lCorp, deduction, bCeo, tCeoFull, credit, tCeo, lCeo, extra: p.corp_extra_cost, retained, divTax, total: corpTotal },
    diff: indTotal - corpTotal
  };
}

export const MAX_GRID = 20000;

/**
 * 격자 위 부호 변화 탐색(순수 함수). f의 부호가 바뀌는 점을 이분법으로 좁힌다.
 * 격자 값이 0인 지점도 분기점으로 본다: 양쪽 부호가 다르면 0에 닿는 지점, 0에서 시작해 벗어나는 지점도 포함하고,
 * 0에 닿았다가 같은 부호로 돌아오는 접점은 부호가 바뀌지 않으므로 제외한다.
 * @param {(x:number)=>number} f @param {number[]} grid
 */
export function scanSign(f, grid) {
  const sign = (/** @type {number} */ v) => (Math.abs(v) < 1e-9 ? 0 : Math.sign(v));
  const dirOf = (/** @type {number} */ toSign) => (toSign > 0 ? 'corporation_becomes_lower' : 'individual_becomes_lower');
  /** @type {Array<{annual_profit:number, direction:string}>} */
  const points = [];
  const signs = grid.map(x => sign(f(x)));
  let lastNz = 0, zeroStart = null;
  for (let i = 0; i < grid.length; i++) {
    const s = signs[i], prevS = i ? signs[i - 1] : null;
    if (s === 0) {
      if (prevS !== 0) zeroStart = grid[i];
    } else {
      if (prevS !== null && prevS !== 0 && prevS !== s) {
        let a = grid[i - 1], b = grid[i];
        for (let k = 0; k < 100 && b - a > 1e-4; k++) { const m = (a + b) / 2; if (sign(f(m)) === prevS) a = m; else b = m; }
        points.push({ annual_profit: Math.round((a + b) / 2), direction: dirOf(s) });
      } else if (prevS === 0 && (lastNz === 0 || lastNz !== s)) {
        points.push({ annual_profit: Math.round(/** @type {number} */ (zeroStart)), direction: dirOf(s) });
      }
      lastNz = s;
    }
  }
  if (signs.length && signs[signs.length - 1] === 0 && lastNz !== 0) points.push({ annual_profit: Math.round(/** @type {number} */ (zeroStart)), direction: dirOf(-lastNz) });
  const nz = signs.find(x => x !== 0) || 0;
  return { points, always: points.length === 0 ? (nz > 0 ? 'corporation_lower' : nz < 0 ? 'individual_lower' : 'equal') : null };
}

/**
 * 손익분기 탐색: P를 1만원부터 10억원까지 훑어 Diff 부호가 바뀌는 구간을 찾는다. 격자 수는 MAX_GRID 이하로 제한한다.
 * @param {any} p @param {any} rules
 */
export function findBreakeven(p, rules) {
  const lo = 10000, hi = 1000000000;
  const step = Math.max(p.breakeven_step, Math.ceil((hi - lo) / (MAX_GRID - 1)));
  const f = (/** @type {number} */ x) => computeConversion({ ...p, annual_profit: x }, rules).diff;
  const grid = [];
  for (let x = lo; x < hi; x += step) grid.push(x);
  grid.push(hi);
  return { ...scanSign(f, grid), range: [lo, hi], grid_size: grid.length };
}

/** @param {number} v */
const r0 = v => Math.round(v);

/**
 * @param {any} args
 * @param {{rules:any, now?:Date, consultEnabled?:boolean}} ctx
 */
export function simulateCorpConversion(args, ctx) {
  const { rules } = ctx;
  const TOOL = 'simulate_corp_conversion';
  const errors = validate(args, conversionSchema);
  if (errors.length) return buildError(TOOL, rules, errors);

  const warnings = [], assumptions = [], nextQ = [];
  const unverified = ['2026년 국민연금 실제 적용률', '장기요양보험료율', '고용·산재보험료율', '보험료 상·하한', '직장가입자 건강보험료 절반 부담의 근거 조문', '사회보험료의 과세표준 공제 처리 근거 조문', '배당소득 지방소득세율과 금융소득 종합과세'];
  /** @type {any} */
  const p = {
    annual_profit: args.annual_profit,
    ceo_salary: args.ceo_salary,
    dependents_count: Math.max(1, args.dependents_count ?? 1),
    health_rate: args.health_rate ?? val(rules, 'health_rate'),
    pension_rate_total: args.pension_rate_total ?? assumed(rules, 'pension_rate_total'),
    deduct_social_insurance: args.deduct_social_insurance ?? assumed(rules, 'deduct_social_insurance'),
    corp_extra_cost: args.corp_extra_cost ?? 0,
    retained_mode: args.retained_mode ?? 'retain',
    dividend_local_rate: args.dividend_local_rate ?? assumed(rules, 'dividend_local_rate'),
    reduction: args.reduction,
    breakeven_step: args.breakeven_step ?? 10000000
  };
  if (args.dependents_count !== undefined && args.dependents_count < 1) warnings.push('기본공제 인원이 1 미만이라 1로 고쳤습니다.');
  let needsReview = false;
  const P = p.annual_profit;
  const siRate = p.health_rate + p.pension_rate_total;
  const corpReviewAbove = val(rules, 'corp_bracket_review_above');

  assumptions.push(
    `국민연금 합계 ${Math.round(p.pension_rate_total * 10000) / 100}%는 ${args.pension_rate_total === undefined ? '가정값' : '이용자 입력값'}입니다.`,
    '직장가입자 건강보험료와 연금을 사업주와 근로자가 절반씩 부담한다고 가정했습니다.',
    p.deduct_social_insurance ? '사회보험료를 과세표준에서 빼는 것으로 단순화했습니다.' : '사회보험료를 과세표준에서 빼지 않았습니다.',
    '개인 건강보험은 소득 전체에 같은 율을 곱했습니다(지역가입자 재산분·상하한 미반영).',
    '법인은 부동산임대 주업 등 법인세법 제60조의2제1항제1호 법인이 아니라고 가정했습니다.',
    '내부 계산은 반올림하지 않고, 출력 항목별로 원 단위 반올림(0.5 이상 올림)했습니다. 합계는 반올림한 항목의 합입니다.',
    '법인 대표 급여는 총급여로 보고, 대표 외 근로소득은 없다고 가정했습니다.',
    p.retained_mode === 'retain' ? '법인에 남은 이익은 배당하지 않고 유보한다고 가정했습니다.' : `법인에 남은 이익을 전부 배당하고 배당소득 원천징수세율 14%에 지방소득세율 ${p.dividend_local_rate * 100}%를 더했습니다.`
  );
  warnings.push('사회보험료 상·하한을 반영하지 않아 고소득 구간에서 개인 부담이 크게 나올 수 있습니다.');
  const limits = [
    '성실신고확인 대상 여부와 비용은 반영하지 않았습니다.', '업무용 승용차 비용 제한은 반영하지 않았습니다.', '가지급금 인정이자는 반영하지 않았습니다.',
    '대표 퇴직금은 반영하지 않았습니다.', '배당 정책·금융소득 종합과세·배당세액공제는 반영하지 않았습니다(배당은 14% 원천징수만 반영).',
    '법인전환 자체의 세금(양도소득세 이월과세 등)은 반영하지 않았습니다.', '결손금 이월공제는 반영하지 않은 단년도 비교입니다.',
    '개인 최저한세는 반영하지 않았습니다(감면은 check_startup_tax_reduction에서 계산).', '지방세 조례 가감(지방세법 제92조제2항, 제103조의20제2항)은 반영하지 않고 표준세율만 썼습니다.',
    '개인사업을 법인으로 전환하면 창업으로 보지 않으므로(조특법 제6조제10항제2호) 개인 때 감면을 받던 사람이 전환 후 새 감면을 기대하면 안 됩니다.'
  ];
  warnings.push(...limits);
  if (P < 0) warnings.push('결손 연도는 이 도구의 비교 대상이 아닙니다. 세금과 사회보험을 0으로 계산했습니다.');
  if (P === 0) warnings.push('이익이 없으면 법인 운영비만큼 법인이 불리합니다.');
  if (p.ceo_salary === 0) warnings.push('대표 급여가 0이면 생활비를 배당이나 가지급금으로 가져가게 되어 별도 과세 문제가 생길 수 있습니다.');
  if (P > corpReviewAbove) { needsReview = true; warnings.push('순이익이 200억원을 넘으면 법인세 구간이 늘고 개인 사회보험 상한 미반영의 영향이 커져 결과를 그대로 쓰기 어렵습니다. 전문가 검토가 필요합니다.'); }
  if (p.reduction && (p.reduction.individual_rate || p.reduction.corp_rate)) {
    warnings.push('개인 감면에는 최저한세(조특법 제132조제2항)를 반영하지 않았습니다. 법인 감면에는 중소기업 최저한세 7%를 반영했습니다.');
    assumptions.push('창업감면이 지방소득세(개인·법인)에도 미치는지는 확인이 필요해 지방소득세는 감면 전 세액 기준으로 계산했습니다.');
    unverified.push('창업감면이 지방소득세에도 미치는지');
  }

  const c = computeConversion(p, rules);
  const I = c.individual, C = c.corporation;
  if (p.ceo_salary > 0 && C.salary < p.ceo_salary - 0.5) {
    warnings.push(`대표 급여가 이익에서 법인 운영비와 사업주 사회보험료를 뺀 범위를 넘어 급여를 이익 범위로 줄여 계산했습니다(입력 ${won(p.ceo_salary)}원, 계산 ${won(C.salary)}원).`);
  }
  const ind = { social_insurance: r0(I.siInd), tax_base: r0(I.bInd), income_tax: r0(I.tInd), local_tax: r0(I.lInd), income_tax_before_reduction: r0(I.tIndFull) };
  const indTotal = ind.income_tax + ind.local_tax + ind.social_insurance;
  const corp = {
    employer_si: r0(C.esi), corp_tax_base: r0(C.bCorp), corp_tax_before_reduction: r0(C.tCorpFull), corp_tax: r0(C.tCorp), corp_local_tax: r0(C.lCorp),
    ceo_salary: r0(C.salary), ceo_earned_income_deduction: r0(C.deduction), ceo_si: r0(C.wsi), ceo_tax_base: r0(C.bCeo),
    ceo_tax_before_credit: r0(C.tCeoFull), ceo_tax_credit: r0(C.credit), ceo_tax: r0(C.tCeo), ceo_local_tax: r0(C.lCeo),
    extra_cost: r0(C.extra), dividend_tax: r0(C.divTax)
  };
  const corpTotal = corp.corp_tax + corp.corp_local_tax + corp.employer_si + corp.ceo_si + corp.ceo_tax + corp.ceo_local_tax + corp.extra_cost + corp.dividend_tax;
  const retained = r0(C.retained);
  const difference = indTotal - corpTotal;

  const be = findBreakeven(p, rules);
  /** @type {any} */
  let breakeven;
  if (be.points.length === 0) {
    const side = be.always;
    const reason = side === 'corporation_lower'
      ? `이 가정에서는 손익분기점이 없습니다. 순이익 1만원부터 10억원까지 법인 합계가 항상 낮습니다.${p.corp_extra_cost === 0 ? ' 법인 운영비를 0원으로 두었기 때문입니다.' : ''}`
      : side === 'individual_lower' ? '이 가정에서는 손익분기점이 없습니다. 순이익 1만원부터 10억원까지 개인 합계가 항상 낮습니다.' : '이 가정에서는 두 부담이 같습니다.';
    breakeven = { found: false, reason, always: side };
    if (side === 'corporation_lower') warnings.push('손익분기점이 없다고 해서 법인이 언제나 유리하다는 뜻이 아닙니다. 법인은 급여에 근로소득공제가 적용되고 유보 이익에 추가 과세가 없는 반면, 개인은 순이익 전체에 사회보험료를 상한 없이 매기기 때문입니다. 법인 운영비와 배당 가정에 따라 결과가 크게 달라집니다.');
  } else {
    breakeven = { found: true, annual_profit: be.points[0].annual_profit, points: be.points, range: be.range, note: '손익분기점은 법인 운영비 가정에 따라 크게 달라집니다.' };
    warnings.push('손익분기점은 운영비 가정에 따라 크게 달라집니다.');
    if (be.points.length > 1) warnings.push('손익분기점이 여러 개입니다. points를 모두 확인하세요.');
  }
  if (p.retained_mode === 'retain') warnings.push(`법인에 남은 ${won(retained)}원은 배당하면 추가 과세됩니다.`);
  nextQ.push('법인 운영 추가비용(기장료·등기 등)을 연 얼마로 보시나요?', '법인에 남는 이익을 몇 년 안에 배당할 계획인가요?');

  const verdict = needsReview ? 'needs_review' : difference > 0 ? 'corp_lower' : difference < 0 ? 'individual_lower' : 'equal';
  let summary = difference > 0 ? `입력 가정에서 법인 쪽 한 해 부담이 ${won(difference)}원 낮습니다.`
    : difference < 0 ? `입력 가정에서 개인사업자 쪽 한 해 부담이 ${won(-difference)}원 낮습니다.` : '입력 가정에서 개인과 법인의 한 해 부담이 같습니다.';
  if (p.retained_mode === 'retain' && retained > 0) summary += ` 법인에 남은 ${won(retained)}원은 배당하면 추가 과세됩니다.`;
  if (needsReview) summary += ' 순이익이 200억원을 넘어 확인 필요 상태입니다.';
  void siRate;

  return buildOutput({
    tool: TOOL, rules, verdict, summary,
    result: {
      individual: { ...ind, total: indTotal },
      corporation: { ...corp, total: corpTotal, retained_after_tax: retained },
      difference,
      breakeven
    },
    basis: ['B-ITA55', 'B-ITA47', 'B-ITA50', 'B-ITA59', 'B-CTA55', 'B-LTA92', 'B-LTA103-20', 'B-NHI-D44', 'B-NPA88', ...(p.retained_mode === 'dividend_all' ? ['B-ITA129'] : []), ...(p.reduction ? ['B-TLCA132'] : [])],
    inputs: args, assumptions, warnings, unverified, next_questions: nextQ, trigger_id: 'DEV-MCP-CONVERSION', consult_enabled: ctx.consultEnabled, now: ctx.now
  });
}
