// @ts-check
// 날짜 도우미. 모든 날짜는 UTC 자정 기준 Date로 다룬다.

/** @param {Date} d */
export const iso = d => d.toISOString().slice(0, 10);

/**
 * YYYY-MM-DD 형식과 실존 날짜를 검사한다. 잘못이면 null.
 * @param {string} s
 * @returns {Date|null}
 */
export function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(+d) && iso(d) === s ? d : null;
}

/** @param {Date} d @param {number} n */
export const addDays = (d, n) => new Date(+d + n * 86400000);

/** 양 끝을 모두 센 일수 @param {Date} a @param {Date} b */
export const daysInclusive = (a, b) => Math.round((+b - +a) / 86400000) + 1;

/** 월말을 넘으면 월말로 맞춘다. @param {Date} d @param {number} n */
export function addMonths(d, n) {
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last)));
}

/** @param {Date} d @param {number} n */
export const addYears = (d, n) => addMonths(d, n * 12);

/** 만 나이. 생일 전이면 한 살 적다. @param {Date} birth @param {Date} on */
export function ageAt(birth, on) {
  let a = on.getUTCFullYear() - birth.getUTCFullYear();
  const md = (x) => x.getUTCMonth() * 100 + x.getUTCDate();
  if (md(on) < md(birth)) a--;
  return a;
}

/** 원 단위 표기 @param {number} n */
export const won = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
