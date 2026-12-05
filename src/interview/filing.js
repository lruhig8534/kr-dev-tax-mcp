// @ts-check
// 첫 신고 일정(개업 첫해). 창업 세무 가이드 정본 CALC-P-FIRST-FILING·CALC-C-FIRST-FILING의 계산 방식을 따른다(코드는 복사하지 않고 같은 규칙으로 다시 씀).
// 부가가치세 과세기간: 1~6월 시작이면 6월 30일, 7~12월이면 12월 31일까지(부가가치세법 제5조). 확정신고 기한은 과세기간 종료 후 25일(제49조①).
// 법인 예정신고: 1~3월 시작이면 3월 31일, 7~9월이면 9월 30일까지 기간, 종료 후 25일(제48조①).
// 첫 확정신고 기한이 지나 다음 과세기간을 안내할 때는 그 과세기간의 예정 기간도 함께 돌려준다(pre_kind 'next'). 예정신고와 예정고지(제48조③, 시행령 제90조④) 구분은 직전 과세기간 공급가액에 달려 있어 진단서 문장이 조건부로 안내한다.
// 간이과세 확정신고: 과세기간 끝난 후 25일(제67조①). 법인세: 사업연도 종료일이 속하는 달의 말일부터 3개월(법인세법 제60조①).
// 종합소득세: 다음 연도 5월 1일~5월 31일(소득세법 제70조①). 기한이 토·일이면 다음 평일(국세기본법 제5조①). 공휴일·대체공휴일·노동절은 계산하지 않는다.

const make = (/** @type {number} */ y, /** @type {number} */ m, /** @type {number} */ d) => new Date(Date.UTC(y, m - 1, d));
const add = (/** @type {Date} */ d, /** @type {number} */ n) => new Date(+d + n * 86400000);
const iso = (/** @type {Date} */ d) => d.toISOString().slice(0, 10);
const parse = (/** @type {string} */ s) => { const [y, m, d] = s.split('-').map(Number); return make(y, m, d); };

/** 토·일이면 다음 평일. { date, raw, moved } @param {Date} d */
export function shiftWeekend(d) {
  const raw = iso(d);
  let x = d;
  while ([0, 6].includes(x.getUTCDay())) x = add(x, 1);
  return { date: iso(x), raw, moved: iso(x) !== raw };
}

/** 부가가치세 과세기간 끝(일반과세) @param {Date} d */
const halfEnd = d => (d.getUTCMonth() >= 6 ? make(d.getUTCFullYear(), 12, 31) : make(d.getUTCFullYear(), 6, 30));

/**
 * 첫 신고 일정. 첫 확정신고 기한이 이미 지났으면 오늘 이후 첫 확정신고(next=true)를 돌려준다.
 * @param {'individual'|'corporation'} entity @param {string} start YYYY-MM-DD @param {string} today YYYY-MM-DD
 * @param {{fiscal_year_end_month?:number, apply_date?:string}} [options]
 */
export function firstFiling(entity, start, today, options = {}) {
  const opening = parse(start);
  const s = options.apply_date && options.apply_date < start ? parse(options.apply_date) : opening;
  let S = s, E = halfEnd(s), next = false, pS = s, pE = E;
  let vat = shiftWeekend(add(E, 25));
  const firstVat = vat;
  while (vat.date < today) { pS = S; pE = E; S = add(E, 1); E = halfEnd(S); vat = shiftWeekend(add(E, 25)); next = true; }
  const y = s.getUTCFullYear();
  /** @type {any} */
  const out = { entity, S: iso(S), E: iso(E), vat, next, first_vat: firstVat };
  if (entity === 'individual') {
    out.year = opening.getUTCFullYear() + 1;
    out.income = shiftWeekend(make(out.year, 5, 31));
    out.simple = shiftWeekend(add(make(y, 12, 31), 25));
    out.simple_past = out.simple.date < today;
  } else {
    const m = s.getUTCMonth() + 1;
    // 다음 과세기간(S는 1월 1일 또는 7월 1일)의 예정 기간은 S가 속한 달부터 3개월
    const P = next ? make(S.getUTCFullYear(), S.getUTCMonth() + 4, 0) : m <= 3 ? make(y, 3, 31) : m >= 7 && m <= 9 ? make(y, 9, 30) : null;
    const pvat = P ? shiftWeekend(add(P, 25)) : null;
    if (P && pvat && pvat.date >= today) {
      out.P = iso(P); out.pvat = pvat; out.pre_kind = next ? 'next' : 'first';
      if (next) { out.prevS = iso(pS); out.prevE = iso(pE); }
    }
    const fm = options.fiscal_year_end_month || 12;
    const fy = opening.getUTCFullYear() + (opening.getUTCMonth() + 1 > fm ? 1 : 0);
    out.fy_end = iso(make(fy, fm + 1, 0));
    out.corp = shiftWeekend(make(fy, fm + 4, 0)); // 12월 말일부터 3개월 뒤 말일 = 다음 해 3월 31일
  }
  return out;
}
