// @ts-check
// 소득세법 제55조(세율), 제47조(근로소득공제), 제50조(기본공제), 제59조(근로소득세액공제),
// 조특법 제132조제2항(개인 최저한세). 계산 값은 모두 rules 객체에서 받는다.
import { table, val } from '../rules.js';

/**
 * 누진 구간표 계산: 구간 base + (과세표준 - over) × rate.
 * @param {Array<{upto:number|null, base:number, rate:number, over:number}>} rows
 * @param {number} amount
 */
export function bracketTax(rows, amount) {
  if (!(amount > 0)) return 0;
  const row = rows.find(r => r.upto === null || amount <= r.upto);
  if (!row) throw new Error('구간표를 찾을 수 없습니다.');
  return row.base + (amount - row.over) * row.rate;
}

/** 종합소득산출세액(제55조①) @param {any} rules @param {number} base */
export const incomeTax = (rules, base) => bracketTax(table(rules, 'pit_brackets').rows, base);

/** 개인지방소득세 표준세율표(제92조①). 소득세의 10%와 같은 구조임을 테스트로 대조한다. */
export const localIncomeTaxByTable = (rules, base) => bracketTax(table(rules, 'pit_local_brackets').rows, base);

/**
 * 근로소득공제(제47조①, ③). 한도 2천만원.
 * @param {any} rules @param {number} salary 총급여액
 */
export function earnedIncomeDeduction(rules, salary) {
  if (!(salary > 0)) return 0;
  const t = table(rules, 'earned_income_deduction');
  return Math.min(bracketTax(t.rows, salary), t.cap, salary);
}

/**
 * 근로소득세액공제 한도(제59조②). 총급여 구간별.
 * @param {any} rules @param {number} salary
 */
export function taxCreditCap(rules, salary) {
  const t = table(rules, 'earned_income_tax_credit');
  const c = t.caps.find((/** @type {any} */ x) => x.upto === null || salary <= x.upto);
  return Math.max(c.floor, c.cap - (salary - c.over) * c.slope);
}

/**
 * 근로소득세액공제(제59조①②).
 * @param {any} rules @param {number} tax 산출세액 @param {number} salary 총급여액
 */
export function earnedIncomeTaxCredit(rules, tax, salary) {
  if (!(tax > 0)) return 0;
  const t = table(rules, 'earned_income_tax_credit');
  const raw = tax <= t.low_limit ? tax * t.low_rate : t.high_base + (tax - t.low_limit) * t.high_rate;
  return Math.min(raw, taxCreditCap(rules, salary), tax);
}

/**
 * 개인 최저한세(조특법 제132조②): 산출세액 3천만원 이하 부분 35%, 초과 45%.
 * @param {any} rules @param {number} computedTax
 */
export function individualMinTax(rules, computedTax) {
  const lim = val(rules, 'individual_min_tax_low_limit');
  const low = Math.min(computedTax, lim), high = Math.max(0, computedTax - lim);
  return low * val(rules, 'individual_min_tax_low_rate') + high * val(rules, 'individual_min_tax_high_rate');
}
