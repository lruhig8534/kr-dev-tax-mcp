// @ts-check
// 법인세법 제55조①1호, 지방세법 제103조의20①1호, 조특법 제132조①(중소기업 최저한세).
import { table, val } from '../rules.js';
import { bracketTax } from './income-tax.js';

/** 법인세(제60조의2제1항제1호 법인은 제외한다고 가정) @param {any} rules @param {number} base */
export const corpTax = (rules, base) => bracketTax(table(rules, 'corp_brackets').rows, base);

/** 법인지방소득세(표준세율) @param {any} rules @param {number} base */
export const corpLocalTax = (rules, base) => bracketTax(table(rules, 'corp_local_brackets').rows, base);

/**
 * 법인 중소기업 최저한세 적용 후 감면 계산.
 * 감면율 100%는 최저한세 적용에서 빠진다(제132조①4호가목).
 * @param {any} rules @param {number} taxBase 과세표준 @param {number} computedTax 산출세액 @param {number} rate 감면율(0~1)
 */
export function reduceWithMinTax(rules, taxBase, computedTax, rate) {
  const before = computedTax * rate;
  if (!(rate > 0)) return { before: 0, minTax: null, after: 0, taxAfter: computedTax, exempt: false };
  if (rate >= 1) return { before, minTax: null, after: computedTax, taxAfter: 0, exempt: true };
  const minTax = taxBase * val(rules, 'corp_min_tax_rate_sme');
  const taxAfter = Math.min(computedTax, Math.max(computedTax - before, minTax));
  return { before, minTax, after: computedTax - taxAfter, taxAfter, exempt: false };
}
