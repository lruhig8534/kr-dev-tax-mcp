// @ts-check
// 날짜 도우미. 모든 날짜는 UTC 자정 기준 Date로 다룬다.

/** @param {Date} d */
export const iso = d => d.toISOString().slice(0, 10);

/** 한국 표준시(UTC+9, 일광절약시간 없음) 차이(밀리초) */
const KST_OFFSET_MS = 9 * 3600000;

/**
 * Asia/Seoul 기준 오늘(YYYY-MM-DD). 「오늘·올해」 계산은 모두 이 함수를 쓴다. 테스트는 now로 시각을 넣는다.
 * @param {Date} [now]
 */
export const seoulToday = now => iso(new Date(+validNow(now) + KST_OFFSET_MS));

/** 유효한 Date가 아니면(null·잘못된 Date·다른 값) 현재 시각 @param {any} now @returns {Date} */
export const validNow = now => (now instanceof Date && Number.isFinite(+now) ? now : new Date());

/** 값을 넣었지만 유효한 Date가 아니어서 현재 시각으로 대체되는 경우(undefined·null은 「넣지 않음」) @param {any} now */
export const isBadNow = now => now !== undefined && now !== null && !(now instanceof Date && Number.isFinite(+now));

/** 달력 기준 1년 전 같은 날(그 날이 없으면 그 달 말일, 예: 2028-02-29 → 2027-02-28) @param {string} isoDate */
export const oneYearBefore = isoDate => iso(addYears(/** @type {Date} */ (parseDate(isoDate)), -1));

/** Asia/Seoul 기준 올해 @param {Date} [now] */
export const seoulYear = now => Number(seoulToday(now).slice(0, 4));

/**
 * 사업연도 라벨. 사업연도 종료일이 속한 연도(종료월 12면 달력연도).
 * @param {string} isoDate YYYY-MM-DD @param {number} [fye] 사업연도 종료월(기본 12)
 */
export function fiscalYearLabel(isoDate, fye = 12) {
  if (typeof isoDate !== 'string' || !parseDate(isoDate)) throw new RangeError(`사업연도 라벨: 날짜가 올바르지 않습니다(${String(isoDate)}).`);
  const m = Number.isInteger(fye) && fye >= 1 && fye <= 12 ? fye : 12;
  return Number(isoDate.slice(0, 4)) + (Number(isoDate.slice(5, 7)) > m ? 1 : 0);
}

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
