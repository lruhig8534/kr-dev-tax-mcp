// @ts-check
// 진단서 ⑥ 상담 안내 아래에 붙이는 요금 구간·첫 달 확인 항목·법인 연결 문장·대시보드 예시.
// 금액은 rules.fees(요율표 숫자), 문구와 주소는 트리 report.consult_* 데이터에서만 가져온다.
import { won } from '../dates.js';

/** 만원·억원 단위 짧은 표기(50000 → 5만원, 100000000 → 1억원) @param {number} n */
export function shortWon(n) {
  if (n >= 1e8 && n % 1e8 === 0) return `${n / 1e8}억원`;
  if (n >= 1e4 && n % 1e4 === 0) return `${won(n / 1e4)}만원`;
  return `${won(n)}원`;
}

/** @param {string} s @param {Record<string,string>} m */
const fill = (s, m) => s.replace(/\{(\w+)\}/g, (_, k) => (k in m ? m[k] : `{${k}}`));

/**
 * 월 기장료 구간. 매출(기준금액)이 구간 상한 이하인 첫 행.
 * @param {any} rules @param {'individual'|'corporation'} entity @param {number} revenue
 * @returns {{label:string, amount:number, at_least:boolean}}
 */
export function monthlyFee(rules, entity, revenue) {
  const rows = rules.fees.monthly[entity];
  const r = rows.find((/** @type {any} */ x) => x.max === null || revenue <= x.max);
  return { label: r.label, amount: r.amount, at_least: !!r.at_least };
}

/**
 * 결산·세무조정료(누진식). 매출 0은 무실적 행(법인은 총비용 조건부), 법인 100억원 초과는 별도 산정.
 * 산출액은 rules.fees.settlement.rounding_unit 단위로 반올림한다.
 * @param {any} rules @param {'individual'|'corporation'} entity @param {number} revenue
 * @returns {{kind:'amount'|'no_revenue'|'separate', amount:number|null, cost_max?:number, limit?:number}}
 */
export function settlementFee(rules, entity, revenue) {
  const S = rules.fees.settlement;
  const T = S[entity];
  if (revenue === 0) return { kind: 'no_revenue', amount: T.no_revenue, ...(T.no_revenue_cost_max ? { cost_max: T.no_revenue_cost_max } : {}) };
  const b = T.brackets.find((/** @type {any} */ x) => x.max === null || revenue <= x.max);
  if (b.separate) return { kind: 'separate', amount: null, limit: T.brackets[T.brackets.length - 2].max };
  const raw = b.base + ((revenue - b.over) / S.per_unit) * b.rate;
  return { kind: 'amount', amount: Math.round(raw / S.rounding_unit) * S.rounding_unit };
}

/** 요금 계산에 쓰는 형태. 법인 예정·운영·전환은 법인, 개인 예정·운영은 개인, 미정·모름은 null. @param {any} v */
export function feeEntity(v) {
  if (['pre_corp', 'run_corp', 'ind_to_corp'].includes(v.situation)) return 'corporation';
  if (['pre_ind', 'run_ind', 'run_ind_stay'].includes(v.situation)) return 'individual';
  return null;
}

/**
 * 요금 구간 블록.
 * 신설·창업 첫해(등록 전·설립 예정, 또는 창업연도가 올해)는 요율표 §1에 따라 월 기장료를 가장 낮은 구간으로 표시하고,
 * 결산·세무조정료는 첫 사업연도 예상 매출로 산식 계산한다(연환산하지 않는다).
 * 매출은 첫해(올해) 수입금액 답을 쓴다. 그 질문을 묻지 않은 경로(청년 등)라도 대화 중 말씀하신 값으로 미리 받은 답(stored)이 있으면 쓴다.
 * @param {any} tree @param {any} rules @param {any} v 파생 상태(plan vars) @param {any} [stored] state.a.A5(저장된 답) @param {number} [year] 올해(진단 기준 연도) @param {number|null} [profit] 순이익 답(B1 또는 대화 중 말씀하신 값)
 */
export function feeBlock(tree, rules, v, stored, year, profit = null) {
  const F = tree.report.consult_fees, R = rules.fees;
  const entity = feeEntity(v);
  const pick = (/** @type {any} */ x) => (typeof x === 'number' && x >= 0 ? x : null);
  const revenue = pick(v.revenue_y1) ?? pick(stored?.revenue_y1);
  const startYear = typeof v.start_date === 'string' ? Number(v.start_date.slice(0, 4)) : null;
  const firstYear = v.stage === 'pre' || (!!year && startYear === year);
  /** @type {string[]} */
  const lines = [];
  /** @type {any} */
  let monthly = null, settlement = null;
  const startLine = fill(F.starting_from, { individual: shortWon(R.starting_from.individual), corporation: shortWon(R.starting_from.corporation) });
  let monthlyLine = startLine;
  if (entity && firstYear) {
    monthly = { ...monthlyFee(rules, entity, 0), at_least: false };
    monthlyLine = fill(F.monthly_first, { amount: won(monthly.amount) + '원' });
  } else if (entity) {
    // 사업 형태가 정해졌으면 그 형태의 시작 금액만 보여 준다.
    monthlyLine = fill(F.monthly_entity, { entity: entity === 'corporation' ? '법인' : '개인', amount: shortWon(R.starting_from[entity]) });
  }
  lines.push(monthlyLine);
  // 매년 1월 직전 연도 실적으로 재산정한다. 내년 예상 매출은 쓰지 않는다.
  let nextYear = null;
  const y1Year = v.stage === 'pre' && startYear ? startYear : year;
  if (entity && revenue !== null && !!year && y1Year === year) {
    const m2 = monthlyFee(rules, entity, revenue);
    nextYear = { revenue, band: m2.label, amount: m2.amount, line: fill(F.next_year, { revenue: won(revenue), amount: won(m2.amount) + (m2.at_least ? '부터' : '') }) };
    lines.push(nextYear.line);
  }
  // 기장 범위(공개 요금 페이지 문구 기준, 트리 데이터 그대로)
  lines.push(F.scope);
  if (entity && revenue !== null) {
    settlement = settlementFee(rules, entity, revenue);
    if (settlement.kind === 'amount') lines.push(fill(F.settlement, { amount: won(settlement.amount) }));
    else if (settlement.kind === 'separate') lines.push(fill(F.settlement_separate, { limit: shortWon(settlement.limit) }));
    else lines.push(fill(F[`settlement_no_revenue_${entity}`], { amount: shortWon(settlement.amount), cost_max: settlement.cost_max ? shortWon(settlement.cost_max) : '' }));
  }
  // 법인전환을 고민하는 상황이면 전환 자문료는 기장 계약에 포함되지 않는 용역이라 따로 협의한다는 한 줄
  const conversionLine = F.conversion_situations.includes(v.situation) && !v.no_corp ? F.conversion_fee : null;
  if (conversionLine) lines.push(conversionLine);
  // 개인이고 연 매출이 기준 이하로 예상되거나(첫해 포함) 매출을 모르면 신고만 맡기는 방법 안내(대표 결정 2026-12-02, 가격 없음)
  // 제외(대표 결정 2026-12-02): 법인전환 주제, 법인 전환도 고민하는 상황(개인 운영 중 전환 고민·개인에서 법인으로), 순이익 답이 기준 초과
  const filingExcluded = v.topic === 'conversion' || (['run_ind', 'ind_to_corp'].includes(v.situation) && !v.no_corp) || (typeof profit === 'number' && profit > F.filing_only.revenue_max);
  const filingOnly = entity === 'individual' && !filingExcluded && (revenue === null || revenue <= F.filing_only.revenue_max) ? F.filing_only.line : null;
  if (filingOnly) lines.push(filingOnly);
  lines.push(fill(F.dashboard, { amount: shortWon(R.dashboard_monthly) }));
  lines.push(fill(F.pricing, { url: F.pricing_url }));
  const footnote = entity === 'corporation' ? F.asset_note : null;
  return {
    as_of: R.as_of, head: fill(F.head, { as_of: R.as_of }), entity, revenue_basis: revenue, first_year: !!(monthly && firstYear),
    monthly: monthly ? { band: monthly.label, amount: monthly.amount, at_least: monthly.at_least } : null,
    settlement, next_year: nextYear, scope_line: F.scope, conversion_line: conversionLine, filing_only_line: filingOnly, monthly_line: monthlyLine, lines, footnote, pricing_url: F.pricing_url
  };
}

/**
 * 첫 달 확인 항목: ③ 할 일과 ⑤ 확인 항목 중 장부·증빙·계약서로 확인할 수 있는 것(트리 목록에 있는 것만), 최대 max개.
 * @param {any} tree @param {any[]} actions @param {any[]} assumptions
 */
export function firstMonthItems(tree, actions, assumptions) {
  const C = tree.report.consult_first_month;
  /** @type {string[]} */
  const out = [];
  const push = (/** @type {any} */ it) => { if (it && !out.includes(it.title)) out.push(it.title); };
  for (const a of actions) push(C.items.find((/** @type {any} */ it) => it.actions.includes(a.id)));
  for (const a of assumptions) push(C.items.find((/** @type {any} */ it) => it.assumptions.some((/** @type {string} */ p) => a.item.startsWith(p))));
  return out.slice(0, C.max);
}

/** 상황 조건이 맞을 때만 쓰는 ⑥ 안내 한 줄(옮기는 절차·등기). 문구와 주소는 트리 데이터. @param {{situations:string[], line:string, url?:string}} spec @param {string} situation */
export const situationLine = (spec, situation) => (spec.situations.includes(situation) ? fill(spec.line, { url: spec.url || '' }) : null);

/** 대시보드 예시 줄 @param {any} tree */
export const demoLine = tree => fill(tree.report.consult_demo.line, { url: tree.report.consult_demo.url });

/** 상담 본문용 요금 한 줄 @param {any} tree @param {any} fees */
export const consultFeeLine = (tree, fees) => fill(tree.report.consult_fees.consult_body, { line: fees.monthly_line });
