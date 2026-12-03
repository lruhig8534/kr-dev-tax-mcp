// @ts-check
// rules JSON 로드와 검증. 계산 함수는 rules 객체를 인자로 받는다.
import { readFileSync } from 'node:fs';

export const RULES_VERSION = '2026-12-02';

/** @param {string} [version] */
export function loadRules(version = RULES_VERSION) {
  const url = new URL(`../rules/${version}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * 규칙 검증: 모든 항목이 basis_ids를 갖고, 그 id가 basis에 있으며,
 * 계산에 쓰는 항목이 unverified basis를 참조하지 않는지 본다.
 * @param {any} rules
 * @returns {string[]} 오류 목록(비어 있으면 통과)
 */
export function validateRules(rules) {
  /** @type {string[]} */
  const errors = [];
  const basis = new Map();
  for (const b of rules.basis || []) {
    if (basis.has(b.id)) errors.push(`basis id 중복: ${b.id}`);
    basis.set(b.id, b);
    for (const k of ['id', 'law', 'article', 'checked', 'status']) if (!b[k]) errors.push(`basis ${b.id}: ${k} 없음`);
    if (!['verified', 'unverified'].includes(b.status)) errors.push(`basis ${b.id}: status 값 오류`);
    for (const k of Object.keys(b)) if (k.endsWith('_internal') || k === 'tool') errors.push(`basis ${b.id}: 공개하지 않는 필드 ${k}`);
  }
  /** @param {string} where @param {any} item @param {boolean} calc */
  const check = (where, item, calc) => {
    const ids = item?.basis_ids;
    if (!Array.isArray(ids) || (calc && ids.length === 0)) { errors.push(`${where}: basis_ids 없음`); return; }
    for (const id of ids) {
      const b = basis.get(id);
      if (!b) errors.push(`${where}: basis ${id} 없음`);
      else if (calc && b.status !== 'verified') errors.push(`${where}: 계산에 쓰는 항목이 unverified basis ${id}를 참조`);
    }
  };
  for (const [k, v] of Object.entries(rules.tables || {})) check(`tables.${k}`, v, true);
  for (const [k, v] of Object.entries(rules.values || {})) check(`values.${k}`, v, true);
  for (const [k, v] of Object.entries(rules.assumptions || {})) {
    check(`assumptions.${k}`, v, false);
    if (/** @type {any} */ (v).status !== 'assumption') errors.push(`assumptions.${k}: status가 assumption이 아님`);
    if (!/** @type {any} */ (v).note) errors.push(`assumptions.${k}: note 없음`);
  }
  return errors;
}

/** @param {any} rules @param {string} name */
export function val(rules, name) {
  const v = rules.values?.[name];
  if (!v) throw new Error(`규칙 값을 찾을 수 없습니다: ${name}`);
  return v.value;
}

/** @param {any} rules @param {string} name */
export function table(rules, name) {
  const t = rules.tables?.[name];
  if (!t) throw new Error(`규칙 표를 찾을 수 없습니다: ${name}`);
  return t;
}

/** @param {any} rules @param {string} name */
export function assumed(rules, name) {
  const v = rules.assumptions?.[name];
  if (!v) throw new Error(`가정 값을 찾을 수 없습니다: ${name}`);
  return v.value;
}

/**
 * 출력용 basis 항목.
 * @param {any} rules
 * @param {string} id
 * @param {string} [article] 구체 조문을 덮어쓸 때
 */
export function basisRef(rules, id, article) {
  const b = rules.basis.find((/** @type {any} */ x) => x.id === id);
  if (!b) throw new Error(`basis를 찾을 수 없습니다: ${id}`);
  return { id: b.id, law: b.law, article: article || b.article, effective: b.effective, checked: b.checked };
}
