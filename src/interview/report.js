// @ts-check
// 진단서(4절 7칸 고정 형식). 숫자·비율·연도·조문·판정은 엔진 출력에서만 가져온다.
import { val, basisRef } from '../rules.js';
import { won, seoulToday, seoulYear, fiscalYearLabel, oneYearBefore } from '../dates.js';
import { disclaimer } from '../output.js';
import { labelOf } from './flow.js';
import { feeBlock, firstMonthItems, demoLine, situationLine } from './fees.js';
import { joinSentences } from '../text.js';
import { firstFiling } from './filing.js';

/** ① 문장 수(테스트와 같은 기준) @param {string} s */
const sentenceCount = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean).length;

/** 부록 예시용 짧은 항목 이름(끝의 마침표·괄호 설명 제거) @param {string} s */
const shortItem = s => String(s).replace(/\.$/, '').replace(/\([^()]*\)$/, '').replace(/\.$/, '').trim();

/**
 * 부록 주제 묶음. 외주·원천징수 낱말이 있으면 먼저 그 묶음, 다음은 그 항목을 낸 엔진, 다음은 낱말 순서, 나머지는 「그 밖」.
 * @param {any} tree @param {any[]} rows @param {Map<string,string>} toolOf
 */
export function groupAssumptions(tree, rows, toolOf) {
  const G = tree.report.confirm_groups;
  const first = G.find((/** @type {any} */ g) => g.name === tree.report.confirm_group_first);
  const other = G.find((/** @type {any} */ g) => !g.match);
  const re = (/** @type {any} */ g) => new RegExp(g.match);
  /** @type {Map<string, any[]>} */
  const by = new Map(G.map((/** @type {any} */ g) => [g.name, []]));
  for (const a of rows) {
    const tool = toolOf.get(a.item);
    let g = null;
    if (first && tool !== 'simulate_corp_conversion' && re(first).test(a.item)) g = first;
    if (!g && tool) g = G.find((/** @type {any} */ x) => (x.tools || []).includes(tool)) || null;
    if (!g) g = G.find((/** @type {any} */ x) => x.match && re(x).test(a.item)) || other;
    by.get(g.name)?.push(a);
  }
  return G.filter((/** @type {any} */ g) => by.get(g.name)?.length).slice(0, 5).map((/** @type {any} */ g) => {
    const items = /** @type {any[]} */ (by.get(g.name)).map(a => a.item);
    const line = tree.report.confirm_group_line.replace('{name}', g.name).replace('{count}', String(items.length)).replace('{examples}', items.slice(0, 2).map(shortItem).join(', '));
    return { name: g.name, items, line };
  });
}

/** 핵심 함정 자리 판단용 문장 수: 「~주세요.」처럼 「요.」로 끝나는 문장도 센다. @param {string} s */
const strictCount = s => s.split(/(?<=[다요]\.|\)\.)\s+/).filter(Boolean).length;

/** @param {number} r */
const pct = r => `${Math.round(r * 1000) / 10}%`;
const ENT = /** @type {Record<string,string>} */ ({ individual: '개인사업자', corporation: '법인' });
/** @param {string} s */
const cell = s => String(s ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');

/**
 * R 출력의 실질 상태. 경우별 결과가 모두 같으면 하나로 본다.
 * @param {any} out
 */
export function rView(out) {
  if (!out || out.error) return { status: 'error' };
  if (out.verdict === 'likely_not_eligible' || out.verdict === 'not_eligible') return { status: out.verdict };
  const res = out.result;
  if (res.region && res.region.status) return { status: 'region_review', reason: res.region.reason };
  /** @type {any} */
  let one = null;
  if (res.scenarios) {
    const sig = (/** @type {any} */ s) => JSON.stringify([s.rate, s.small_revenue_rate, s.years.map((/** @type {any} */ y) => [y.year, y.rate, y.conditional, y.rate_if_revenue_at_most ?? null])]);
    if (res.scenarios.every((/** @type {any} */ s) => sig(s) === sig(res.scenarios[0]))) {
      const s = res.scenarios[0];
      const labels = [...new Set(res.scenarios.map((/** @type {any} */ x) => x.region.label))];
      one = { rate: s.rate, rate_source: s.rate_source, years: s.years, region_label: labels.length > 1 ? `${labels.join(' 또는 ')}(어느 경우든 결과 같음)` : labels[0], youth: s.youth, small: s.small_revenue_rate, example: s.example_year, collapsed: res.scenarios.length };
    } else {
      const youthSplit = new Set(res.scenarios.map((/** @type {any} */ s) => s.youth)).size > 1;
      const regionSplit = new Set(res.scenarios.map((/** @type {any} */ s) => s.region.class)).size > 1;
      return { status: 'multiple', scenarios: res.scenarios, facts: (youthSplit ? 1 : 0) + (regionSplit ? 1 : 0), min: Math.min(...res.scenarios.map((/** @type {any} */ s) => s.rate ?? 0)), period: res.period };
    }
  } else {
    one = { rate: res.rate, rate_source: res.rate_source, years: res.years, region_label: res.region?.label, youth: res.youth?.is_youth, small: res.small_revenue ? res.small_revenue.rate : null, example: res.example_year };
  }
  const st = one.rate !== null ? 'eligible' : one.years.some((/** @type {any} */ y) => y.conditional || y.rate > 0) ? 'conditional' : 'none';
  return { status: st, ...one, period: res.period, youthInfo: res.youth };
}

/** @param {any} out @param {any} rules */
export function rSentence(out, rules) {
  const vw = /** @type {any} */ (rView(out));
  const limit = val(rules, 'small_revenue_limit');
  switch (vw.status) {
    case 'likely_not_eligible': return `${out.result.exclusion_hits.map((/** @type {any} */ h) => h.label).join(', ')} 때문에 창업으로 보지 않을 가능성이 높아 창업중소기업 세액감면은 어렵습니다.`;
    case 'not_eligible': case 'none': return out.summary;
    case 'region_review': return `사업장 위치의 과밀억제권역 여부를 이 도구가 정하지 못해 지역별 비율표를 함께 드립니다. ${vw.reason || ''}`.trim();
    case 'multiple': return `판정에 필요한 사실 ${Math.max(1, vw.facts)}개가 확인되지 않아 경우별 결과를 함께 드립니다. 가장 불리한 경우는 ${pct(vw.min)}입니다.`;
    case 'eligible': {
      let s = `창업중소기업 세액감면 ${pct(vw.rate)} 대상으로 보이며, 감면기간은 ${vw.period.start}~${vw.period.end} 과세연도입니다.`;
      // 비청년이 소규모 특례(제6조제6항)로 기본 비율보다 높은 비율을 받을 수 있으면 그 조건과 비율을 함께 쓴다.
      if (vw.youth === false && vw.small !== null && vw.small !== undefined && vw.small > vw.rate) {
        s += ` 그 해 수입금액이 ${won(limit)}원 이하이면 ${pct(vw.small)}입니다.`;
        const given = vw.years.filter((/** @type {any} */ y) => y.revenue !== undefined);
        if (given.length) s += ` 입력하신 수입금액 기준으로 ${given.map((/** @type {any} */ y) => `${y.year}년 ${pct(y.rate)}`).join(', ')}입니다.`;
      }
      return s;
    }
    case 'conditional': {
      let s = `청년 요건에는 해당하지 않지만, 해마다 수입금액이 ${won(limit)}원 이하이면 ${pct(vw.small)} 감면을 받을 수 있습니다.`;
      const given = vw.years.filter((/** @type {any} */ y) => y.revenue !== undefined);
      if (given.length) s += ` 입력하신 수입금액 기준으로 ${given.map((/** @type {any} */ y) => `${y.year}년 ${pct(y.rate)}`).join(', ')}입니다.`;
      return s;
    }
    default: return '입력값을 판정하지 못했습니다.';
  }
}

/** 행 묶음의 금액 차이 문장 @param {any[]} rows @param {string} where */
function diffPhrase(rows, where) {
  const d = rows.map((/** @type {any} */ r) => r.out.result.difference);
  const abs = d.map((/** @type {number} */ x) => Math.abs(x));
  const range = rows.length > 1 && Math.min(...abs) !== Math.max(...abs) ? `${won(Math.min(...abs))}~${won(Math.max(...abs))}원` : `${won(abs[0])}원`;
  if (d.every((/** @type {number} */ x) => x > 0)) return `${where} 법인이 1년에 ${range} 적게 냅니다.`;
  if (d.every((/** @type {number} */ x) => x < 0)) return `${where} 개인사업자가 1년에 ${range} 적게 냅니다.`;
  if (d.every((/** @type {number} */ x) => x === 0)) return `${where} 개인과 법인의 한 해 부담이 같습니다.`;
  return `${where} 가정에 따라 개인과 법인 중 덜 내는 쪽이 바뀝니다.`;
}

/** 손익분기 문장 @param {any[]} rows @param {string} lead */
function bePhrase(rows, lead) {
  const be = rows.map((/** @type {any} */ r) => r.out.result.breakeven);
  const found = be.filter((/** @type {any} */ b) => b.found).map((/** @type {any} */ b) => b.annual_profit);
  if (rows.length === 1) return be[0].found ? `${lead} 개인과 법인이 같아지는 순이익은 ${won(be[0].annual_profit)}원입니다.` : (lead ? `${lead} 손익분기점이 나오지 않았습니다.` : be[0].reason);
  if (!found.length) return `${lead} 이 가정들에서는 손익분기점이 나오지 않았습니다.`.trim();
  const lo = Math.min(...found), hi = Math.max(...found);
  return `${lead} 개인과 법인이 같아지는 순이익은 가정에 따라 ${lo === hi ? won(lo) : `${won(lo)}~${won(hi)}`}원입니다.${found.length < be.length ? ' 일부 가정에서는 손익분기점이 나오지 않았습니다.' : ''}`.trim();
}

/** V 비교 문장. 본 계산은 운영비 입력값(모르면 600만원) 기준이고, 운영비를 모르면 0원 비교를 덧붙인다. @param {any} V */
export function vSentence(V) {
  const base = (/** @type {any} */ r) => r.mode === V.mode && r.rate_case === 0 && !r.out.error;
  const prim = V.rows.filter((/** @type {any} */ r) => base(r) && r.cost === V.costs[0]);
  if (!prim.length) return '개인과 법인 비교를 계산하지 못했습니다.';
  const dims = [];
  if (V.salaries.length > 1) dims.push(`대표 급여 ${V.salaries.map((/** @type {number} */ x) => `${won(x)}원`).join('·')}`);
  if (!V.costKnown) dims.push(`법인 운영비 ${won(V.costs[0])}원`);
  const where = dims.length ? `지금 가정(${dims.join(', ')})에서는` : '지금 가정에서는';
  let s = V.profitKnown ? diffPhrase(prim, where) : '순이익을 정하지 않으셔서 금액 비교 대신 개인과 법인이 같아지는 순이익(손익분기)만 계산했습니다.';
  s += ` ${bePhrase(prim, '')}`;
  if (!V.costKnown) {
    const zero = V.rows.filter((/** @type {any} */ r) => base(r) && r.cost === 0);
    if (zero.length) {
      if (V.profitKnown) s += ` ${diffPhrase(zero, '법인 운영비를 0원으로 보면')}`;
      s += ` ${bePhrase(zero, '법인 운영비를 0원으로 보면')}`;
    }
    s += ' 운영비에 따라 손익분기가 크게 달라집니다.';
  }
  // 감면율 경우가 둘이면(B0 모름 등) 경우별로 유리한 쪽이 갈리는지 본다.
  if (V.profitKnown && V.rateCases.length > 1) {
    const other = V.rows.filter((/** @type {any} */ r) => r.mode === V.mode && r.rate_case === 1 && r.cost === V.costs[0] && !r.out.error);
    const sign = (/** @type {number} */ x) => Math.sign(x);
    if (other.some((/** @type {any} */ o) => { const m = prim.find((/** @type {any} */ x) => x.salary === o.salary); return m && sign(m.out.result.difference) !== sign(o.out.result.difference); })) {
      s += ' 지금 감면 여부에 따라 유리한 쪽이 달라집니다.';
    }
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** 법인 최저한세로 실제 감면이 줄어드는 비율(rules: 법인세 첫 구간 세율·중소기업 최저한세율) @param {any} rules */
export function corpMinTaxInfo(rules) {
  const row = rules.tables.corp_brackets.rows[0];
  const minRate = val(rules, 'corp_min_tax_rate_sme');
  return { minRate, upto: row.upto, cap: Math.round((1 - minRate / row.rate) * 1000) / 1000 };
}

/** 문장 끝 마침표 앞에 괄호 설명을 넣는다 @param {string} s @param {string} note */
const withNote = (s, note) => (s.endsWith('.') ? `${s.slice(0, -1)}(${note}).` : `${s}(${note})`);

/**
 * 감면 결론 한 줄. 법인 감면율이 30% 초과 100% 미만이면 최저한세로 실제 감면이 줄어들 수 있음을 함께 쓴다.
 * @param {any} r 엔진 호출 기록 @param {any} rules
 */
export function rLine(r, rules) {
  const vw = /** @type {any} */ (rView(r.out));
  const limit = val(rules, 'small_revenue_limit');
  const given = (vw.years || []).filter((/** @type {any} */ y) => y.revenue !== undefined);
  const givenTxt = given.length ? `(입력 기준 ${given.map((/** @type {any} */ y) => `${y.year}년 ${pct(y.rate)}`).join(', ')})` : '';
  switch (vw.status) {
    case 'likely_not_eligible': return `${r.out.result.exclusion_hits.map((/** @type {any} */ h) => h.label).join(', ')} 때문에 창업으로 보지 않을 가능성이 높아 창업중소기업 세액감면은 어렵습니다.`;
    case 'not_eligible': case 'none': return r.out.summary;
    case 'region_review': return '사업장 위치의 과밀억제권역 여부를 이 도구가 정하지 못해 창업감면은 ②의 지역별 비율표로 드립니다.';
    case 'multiple': return `창업중소기업 세액감면은 답하지 않은 사실에 따라 경우가 갈리며, 가장 불리한 경우 ${pct(vw.min)}입니다.`;
    case 'conditional': return `청년 요건에 해당하지 않아 그 해 수입금액이 ${won(limit)}원 이하일 때만 창업중소기업 세액감면 ${pct(vw.small)}를 받을 수 있습니다${givenTxt}.`;
    case 'eligible': {
      const head = `창업중소기업 세액감면 ${pct(vw.rate)} 대상으로 보이며`;
      const period = `${vw.period.start}~${vw.period.end} 과세연도`;
      if (r.entity === 'corporation' && vw.rate > 0.3 && vw.rate < 1) {
        const m = corpMinTaxInfo(rules);
        return `${head}(감면기간 ${period}), 최저한세(중소기업 ${pct(m.minRate)}) 때문에 과세표준 ${won(m.upto / 100000000)}억원 이하 구간에서는 실제 감면이 산출세액의 ${pct(m.cap)}까지일 수 있습니다.`;
      }
      if (vw.youth === false && vw.small !== null && vw.small !== undefined && vw.small > vw.rate) return `${head}(감면기간 ${period}), 그 해 수입금액이 ${won(limit)}원 이하이면 ${pct(vw.small)}입니다${givenTxt}.`;
      return `${head}, 감면기간은 ${period}입니다.`;
    }
    default: return '창업감면은 판정하지 못했습니다.';
  }
}

/** 감면율 짧은 표기(두 형태 비교용) @param {any} r @param {any} rules */
function rShort(r, rules) {
  const vw = /** @type {any} */ (rView(r.out));
  const limit = val(rules, 'small_revenue_limit');
  if (vw.status === 'eligible') return `${pct(vw.rate)}(${vw.period.start}~${vw.period.end} 과세연도)`;
  if (vw.status === 'conditional') return `수입금액 ${won(limit)}원 이하인 해에만 ${pct(vw.small)}`;
  if (vw.status === 'multiple') return `경우별(가장 불리한 경우 ${pct(vw.min)})`;
  if (vw.status === 'likely_not_eligible') return '창업으로 보지 않을 가능성이 높아 감면이 어려움';
  return '감면 없음 또는 확인 필요';
}

/** 비교 결론 한 문장(①용). 운영비를 모르면 600만원 기준에 0원 결과를 괄호로 붙인다. @param {any} V */
export function vShort(V) {
  const base = (/** @type {any} */ r) => r.mode === V.mode && r.rate_case === 0 && !r.out.error;
  const prim = V.rows.filter((/** @type {any} */ r) => base(r) && r.cost === V.costs[0]);
  if (!prim.length) return '개인과 법인 비교를 계산하지 못했습니다.';
  const side = (/** @type {any[]} */ rows) => {
    const d = rows.map((/** @type {any} */ r) => r.out.result.difference);
    const abs = d.map((/** @type {number} */ x) => Math.abs(x));
    const amt = Math.min(...abs) === Math.max(...abs) ? `${won(abs[0])}원` : `${won(Math.min(...abs))}~${won(Math.max(...abs))}원`;
    if (d.every((/** @type {number} */ x) => x > 0)) return `법인이 1년에 ${amt} 적게 냅니다`;
    if (d.every((/** @type {number} */ x) => x < 0)) return `개인사업자가 1년에 ${amt} 적게 냅니다`;
    if (d.every((/** @type {number} */ x) => x === 0)) return '개인과 법인의 한 해 부담이 같습니다';
    return '가정에 따라 개인과 법인 중 덜 내는 쪽이 바뀝니다';
  };
  const be = (/** @type {any[]} */ rows) => {
    const f = rows.map((/** @type {any} */ r) => r.out.result.breakeven).filter((/** @type {any} */ b) => b.found).map((/** @type {any} */ b) => b.annual_profit);
    if (!f.length) return '손익분기점은 나오지 않았습니다';
    const lo = Math.min(...f), hi = Math.max(...f);
    return `손익분기 순이익은 ${lo === hi ? won(lo) : `${won(lo)}~${won(hi)}`}원${f.length < rows.length ? '(일부 가정은 손익분기점 없음)' : ''}입니다`;
  };
  const actual = new Set(prim.map((/** @type {any} */ r) => Math.round(r.out.result.corporation.ceo_salary)));
  const dims = [];
  if (V.salaries.length > 1 && actual.size > 1) dims.push(`대표 급여 ${V.salaries.map((/** @type {number} */ x) => `${won(x)}원`).join('·')}`);
  if (!V.costKnown) dims.push(`법인 운영비 ${won(V.costs[0])}원`);
  const where = dims.length ? `지금 가정(${dims.join(', ')})에서는` : '지금 가정에서는';
  const joint = (/** @type {string} */ x) => x.replace(/냅니다$/, '내며').replace(/바뀝니다$/, '바뀌며').replace(/같습니다$/, '같으며');
  let s = V.profitKnown ? `${where} ${joint(side(prim))}, ${be(prim)}` : `순이익을 정하지 않으셔서 손익분기만 계산했으며, ${be(prim)}`;
  if (!V.costKnown) {
    const zero = V.rows.filter((/** @type {any} */ r) => base(r) && r.cost === 0);
    const z = zero.length ? (V.profitKnown ? `0원이면 ${side(zero).replace(/ 냅니다$/, ' 냄').replace(/바뀝니다$/, '바뀜').replace(/같습니다$/, '같음')}` : `0원이면 ${be(zero).replace(/입니다$/, '').replace(/나오지 않았습니다$/, '나오지 않음')}`) : '';
    s = `${s.replace(/\.$/, '').replace(/입니다$/, '이고').replace(/않았습니다$/, '않았고')}, 운영비에 따라 손익분기가 크게 달라집니다${z ? `(${z})` : ''}.`;
  } else s += '.';
  if (V.profitKnown && V.rateCases.length > 1) {
    const other = V.rows.filter((/** @type {any} */ r) => r.mode === V.mode && r.rate_case === 1 && r.cost === V.costs[0] && !r.out.error);
    if (other.some((/** @type {any} */ o) => { const m = prim.find((/** @type {any} */ x) => x.salary === o.salary); return m && Math.sign(m.out.result.difference) !== Math.sign(o.out.result.difference); })) s += ' 지금 감면 여부에 따라 유리한 쪽이 달라집니다.';
  }
  return s.replace(/\s+/g, ' ').replace(/\.\./g, '.').trim();
}

/** 엔진 결과의 모든 경우(시나리오)와 연도. 첫 시나리오만 보지 않는다. @param {any} out */
export function scenariosOf(out) {
  const r = out && !out.error ? out.result : null;
  if (!r) return [];
  if (r.scenarios) return r.scenarios.map((/** @type {any} */ x) => ({ youth: x.youth, cls: x.region.class, label: x.region.label, rate: x.rate, small: x.small_revenue_rate, years: x.years || [] }));
  if (r.years) return [{ youth: r.youth?.is_youth, cls: r.region?.class, label: r.region?.label, rate: r.rate, small: r.small_revenue ? r.small_revenue.rate : null, years: r.years }];
  return [];
}

/**
 * 감면율이 실제로 생길 수 있는지. any: 어느 해든 0%보다 큰 감면율이 가능, sure: 수입금액 조건 없이 0%보다 큰 해가 있음.
 * 모든 해가 0%면 any가 false라서 「세액감면신청서 제출」 할 일을 만들지 않는다.
 * @param {any[]} outs 주 형태별 R 엔진 출력
 */
export function rateFactsOf(outs) {
  let any = false, sure = false;
  for (const out of outs) {
    if (/** @type {any} */ (rView(out)).status === 'region_review') { any = true; sure = true; continue; }
    for (const sc of scenariosOf(out)) for (const y of sc.years) {
      if (!y.conditional && y.rate > 0) { any = true; sure = true; }
      else if (y.conditional && y.rate_if_revenue_at_most != null && y.rate_if_revenue_at_most > 0) any = true;
    }
  }
  return { any, sure };
}

/** @param {any} rules @param {string} id @param {string} [article] */
/** 첫 소득 발생연도 설명: 개인은 달력연도, 법인은 사업연도(종료연도 라벨). 둘을 함께 비교하고 기준이 다르면 둘 다 적는다. @param {any} E */
const firstIncomeLabel = E => {
  if (!E.startDate) return String(E.year);
  const cal = Number(E.startDate.slice(0, 4)), fy = fiscalYearLabel(E.startDate, E.fiscalEnd);
  const hasInd = E.entities.includes('individual'), hasCorp = E.entities.includes('corporation');
  if (hasCorp && !hasInd) return String(fy);
  if (hasCorp && hasInd && fy !== cal) return `개인 ${cal}년, 법인 ${fy}년에 끝나는 사업연도`;
  return String(cal);
};
const ref = (rules, id, article) => { const b = basisRef(rules, id, article); return `${b.law} ${b.article}(시행 ${b.effective || '표시 없음'}, 확인 ${b.checked})`; };

/**
 * 진단서 조립.
 * @param {any} tree @param {any} state @param {any} p plan 결과 @param {any} E runEngines 결과 @param {{rules:any}} ctx
 */
export function buildReport(tree, state, p, E, ctx) {
  const { rules } = ctx;
  const v = p.vars;
  const limit = val(rules, 'small_revenue_limit');
  const mainR = (/** @type {string} */ e) => E.R.find((/** @type {any} */ x) => x.entity === e && x.main);
  const mains = E.entities.map(mainR).filter(Boolean);
  const first = mains[0];
  const fv = first ? /** @type {any} */ (rView(first.out)) : null;
  const unset = E.R.some((/** @type {any} */ x) => x.region.key === 'overcrowded' && x.main);
  const Dout = E.D?.out;
  const Ditem = (/** @type {string} */ id) => Dout?.result?.items?.find((/** @type {any} */ i) => i.id === id);
  const answeredQ = (/** @type {string} */ q) => p.visible.some((/** @type {any} */ x) => x.id === q && x.answered);

  const scenOf = scenariosOf;
  const applied = (/** @type {any} */ sc) => sc.years.flatMap((/** @type {any} */ y) => [y.rate, ...(y.conditional && y.rate_if_revenue_at_most != null ? [y.rate_if_revenue_at_most] : [])]);
  // 감면율이 실제로 생길 수 있는지: 모든 해 0%면 신청서 할 일을 만들지 않고, 조건부 해만 있으면 조건과 함께 쓴다.
  const rateFacts = rateFactsOf(mains.map((/** @type {any} */ r) => r.out));
  // 업종을 이 도구가 정하지 못한 경우(해당 업종 없음, 잘 모르겠어요, 그 밖의 정보통신업, 교육 서비스)
  const industryUnsettled = mains.some((/** @type {any} */ r) => ['other', 'other_info_comm', 'education_service'].includes(r.args?.industry));
  const revenueGiven = mains.some((/** @type {any} */ r) => scenOf(r.out).some((/** @type {any} */ sc) => sc.years.some((/** @type {any} */ y) => y.revenue !== undefined)));

  // ① 한 줄 결론: 2~3문장(이용자가 가장 궁금한 주제 하나 + 감면 한 줄 + 필요하면 「⑤ 먼저 확인」)
  const focus = ['reduction', 'conversion', 'devtax'].includes(v.focus) ? v.focus : (E.V ? 'conversion' : first ? 'reduction' : 'devtax');
  const reductionLine = () => {
    if (!first) return '';
    let line;
    if (E.situation === 'ind_to_corp') {
      const ind = mains.find((/** @type {any} */ r) => r.entity === 'individual');
      line = `지금 개인사업은 ${rShort(ind, rules)}이고, 새 법인은 개인사업 전환이라 창업감면을 새로 받기 어렵습니다.`;
      if (/** @type {any} */ (rView(ind.out)).status === 'eligible') line = `지금 개인사업은 창업중소기업 세액감면 ${rShort(ind, rules)} 대상이고, 새 법인은 개인사업 전환이라 창업감면을 새로 받기 어렵습니다.`;
    } else if (mains.length === 2) {
      const ind = rShort(mains.find(r => r.entity === 'individual'), rules);
      const corp = rShort(mains.find(r => r.entity === 'corporation'), rules);
      line = ind === corp ? tree.report.undecided_same_reduction.replace('{result}', ind)
        : `창업중소기업 세액감면은 개인사업자로 시작하면 ${ind}, 법인으로 시작하면 ${corp}입니다.`;
    }
    else line = rLine(first, rules);
    if (E.ageUnknown) line = withNote(line, '나이 미응답, 비청년 기준으로 계산');
    if (unset) line = withNote(line, '사업장 위치 미정, 과밀억제권역 기준');
    if (industryUnsettled && ['eligible', 'conditional', 'multiple'].includes(fv?.status)) line = tree.report.industry_first;
    else if (['eligible', 'conditional', 'multiple'].includes(fv?.status)) line = `${revenueGiven ? tree.report.premise_with_revenue : tree.report.premise_no_revenue} ${line.replace('대상이고', '대상으로 계산되고').replace('대상으로 보이며', '비율로 계산되며')}`;
    return line;
  };
  const devLine = () => {
    if (!Dout) return '알려주신 매출·외주·연구 항목을 기준으로 점검했으며, 확인되지 않은 부분은 ⑤에 정리했습니다.';
    const items = Dout.result.items.filter((/** @type {any} */ i) => i.id !== 'C-1');
    const need = items.filter((/** @type {any} */ i) => i.status === '확인 필요'), hit = items.filter((/** @type {any} */ i) => i.status === '해당');
    const urgent = answeredQ('C2a') && ['partly', 'no'].includes(v.withholding_done) ? '프리랜서 외주비 원천징수 정리' : need[0]?.title || hit[0]?.title;
    // 「확인 필요 n개」는 ⑤ 표와 부록, 상담 본문의 개수와 같은 기준(⑤의 전체 항목 수)이다. 숫자는 ⑤를 만든 뒤 채운다.
    const counts = (hit.length || need.length) ? [hit.length ? `해당 ${hit.length}개` : '', '확인 필요 __N__개'].filter(Boolean).join(', ') : '';
    if (!counts) return '매출·외주 세금 점검에서 해당하거나 확인이 필요한 항목은 없었습니다.';
    return `${v.revenue_list.some(x => /appstore$/.test(x)) ? '앱스토어 국내·해외 매출' : '매출·외주'} 세금 점검 결과 ${counts} 항목이 있습니다${urgent ? `(가장 먼저 볼 것: ${urgent})` : ''}.`;
  };
  const parts = [];
  if (state.m === 'devtax') parts.push(devLine());
  else if (state.m === 'conversion') parts.push(E.V ? vShort(E.V) : '');
  else if (focus === 'devtax') parts.push(devLine(), reductionLine());
  else if (focus === 'conversion' && E.V) parts.push(vShort(E.V), reductionLine());
  else parts.push(reductionLine(), ...(E.V ? [vShort(E.V)] : []));
  // 법인전환 주제에서 지금 감면율을 모른다고 답한 경우: 개업일·지역·나이로 엔진 판정했으면 그 결과, 못 했으면 「알면 특정할 수 있음」(3차 페르소나 R5).
  const CR = tree.report.conversion_rate;
  /** @type {string|null} */
  let convRateLine = null, convRateResult = null;
  if (E.V && state.m === 'conversion' && answeredQ('B0') && v.current_reduction_rate === 'unknown') {
    if (E.convR) {
      const rs = E.V.rateCases.map((/** @type {any} */ c) => c.individual_rate);
      const lo = Math.min(...rs), hi = Math.max(...rs);
      const multi = !!E.convR.out?.result?.scenarios;
      const rates = lo === hi ? pct(lo) : multi ? `경우에 따라 ${pct(lo)}~${pct(hi)}` : `${pct(lo)}, 그 해 수입금액이 ${won(limit)}원 이하이면 ${pct(hi)}`;
      convRateLine = hi === 0 ? CR.none_line : CR.line.replace('{rates}', rates);
      convRateResult = CR.result.replace('{rates}', rates);
    } else convRateLine = CR.hint;
  }
  // 순이익이 0 이하이면(B1 답 또는 대화 중 말씀하신 값) 올해 감면·공제의 세액 효과가 없다는 문장(3차 페르소나 R2).
  const profitIn = typeof v.annual_profit === 'number' ? v.annual_profit : (state.p?.B1 && typeof state.a?.B1?.annual_profit === 'number' ? state.a.B1.annual_profit : null);
  const loss = profitIn !== null && profitIn <= 0;
  const reviewLine = mains.some((/** @type {any} */ r) => r.out.verdict === 'needs_review') ? '확인되지 않은 항목이 있어 ⑤를 먼저 확인해 주세요.' : '';
  // 핵심 함정 한 문장(페르소나 시험 「핵심이 묻힌다」 반영): 창업으로 보지 않는 사유, 해외 결제대행사 원화 정산, 프리랜서 원천징수 미처리.
  // ①의 마지막 문장으로 두고, 3문장을 넘으면 「⑤를 먼저 확인」 문장을 대체한다. 이미 ①에 같은 내용이 있으면 올리지 않는다.
  const KT = tree.report.key_traps;
  let keyTrapKind = null;
  const pickKeyTrap = (kind, text) => { keyTrapKind = kind; return text; };
  const keyTrap = (() => {
    const head = parts.filter(Boolean).join(' ');
    const fresh = (/** @type {string[]} */ already) => !already.some(w => head.includes(w));
    for (const k of KT.order) {
      if (k === 'exclusion' && fresh(KT.exclusion.already)) {
        const ex = mains.find((/** @type {any} */ r) => /** @type {any} */ (rView(r.out)).status === 'likely_not_eligible');
        if (ex) return pickKeyTrap(k, rSentence(ex.out, rules));
        if (['took_over', 'reopened', 'expansion'].includes(v.origin)) return pickKeyTrap(k, `${tree.traps['T-02'].title}.`);
        if (E.situation === 'ind_to_corp' || v.origin === 'own_sole_prop') return pickKeyTrap(k, `${tree.traps['T-01'].title}.`);
      }
      if (k === 'pg_krw' && Ditem('V-4k') && fresh(KT.pg_krw.already)) return pickKeyTrap(k, KT.pg_krw.sentence);
      if (k === 'withholding' && answeredQ('C2a') && ['partly', 'no'].includes(v.withholding_done) && fresh(KT.withholding.already)) return pickKeyTrap(k, KT.withholding.sentence[v.withholding_done]);
    }
    return '';
  })();
  const trapFits = !!keyTrap && strictCount([...parts, keyTrap].filter(Boolean).join(' ')) <= 3;
  const slotLine = trapFits ? keyTrap : reviewLine;
  // ①은 3문장까지. 넘치면 ②에 적는다.
  let lossInBasis = loss, convInBasis = !!convRateLine && !!convRateResult;
  for (const [extra, flag] of /** @type {Array<[string|null, string]>} */ ([[convRateLine, 'conv'], [loss ? tree.report.loss_line : null, 'loss']])) {
    if (!extra) continue;
    const trial = [...parts, extra, slotLine].filter(Boolean).join(' ');
    if ((trapFits ? strictCount(trial) : sentenceCount(trial)) <= 3) { parts.push(extra); if (flag === 'loss') lossInBasis = false; else convInBasis = false; }
    else if (flag === 'conv' && !convRateResult) convInBasis = true;
  }
  if (trapFits && reviewLine && strictCount([...parts, reviewLine, keyTrap].filter(Boolean).join(' ')) <= 3) parts.push(reviewLine);
  if (slotLine) parts.push(slotLine);
  let conclusion = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  // ② 판정 근거
  /** @type {Array<{item:string, result:string, basis:string}>} */
  const basisRows = [];
  const ventureReport = (mainR('corporation') || first)?.out.result?.venture_alternative;
  const ventureShown = !!v.show_venture || !!v.venture_status || E.situation==='ind_to_corp' || ventureReport?.reason==='deadline';
  if(ventureReport && ventureShown) {
    const va=ventureReport;
    let text='';
    if(va.available==='no' && va.reason==='deadline') text=`벤처확인 기한(${va.deadline})이 지나 제6조② 감면은 적용되지 않습니다.`;
    else if(E.situation==='ind_to_corp' && va.available==='review') text='국세청은 법인전환 요건을 갖추고 개인사업 창업일부터 3년 이내에 벤처기업 확인을 받은 사안에 제6조②를 적용할 수 있다고 회신했습니다(서면-2016-법인-2909[법인세과-634]). 법인전환 요건에 맞는지는 별도 검토가 필요합니다.';
    else if(va.available==='likely') text='확인일이 기한 안에 있어 제6조② 50% 감면 대상일 가능성은 있지만, 시행령 제5조④ 기업 요건을 충족하는지는 확인해야 합니다.';
    else if(['conditional','review'].includes(va.available)) text=`${va.deadline}까지 벤처기업 확인을 받는 경우 제6조② 50% 감면을 검토할 수 있으나 업종과 시행령 제5조④ 기업 요건을 확인해야 합니다.`;
    if(text && va.available!=='no') text=text.replace(/\.$/,'')+'; ①·⑥과 함께 적용할 수 없으며, 최저한세 대상입니다. 과세연도별 감면 합계 한도는 5억원입니다.';
    if(text)basisRows.push({ item: tree.traps['T-24'].title, result: text, basis: tree.traps['T-25'].basis });
  }
  /** @type {string[]} */
  const tables = [];
  /** 연도별 표 비고: 연환산이 있으면 입력값·연환산 금액·기준 비교를 직접 쓴다. @param {any} y */
  const yearNote = y => {
    const ann = y.annualized_revenue;
    if (ann) {
      const amounts = `입력 ${won(y.revenue)}원 → 1년 미만이라 연환산 ${won(ann.by_days)}원(일수 기준)·${won(ann.by_months)}원(월수 기준)`;
      if (y.conditional) return `${amounts}, 계산 방식에 따라 기준 ${won(limit)}원 판정이 갈림`;
      const judged = y.small_revenue_special ? Math.min(ann.by_days, ann.by_months) : Math.max(ann.by_days, ann.by_months);
      return `${amounts}, 기준 ${won(limit)}원 ${judged <= limit ? '이하' : '초과'}`;
    }
    if (y.conditional) return y.note || '';
    if (y.revenue !== undefined) return `입력한 수입금액 ${won(y.revenue)}원, 기준 ${won(limit)}원 ${y.revenue <= limit ? '이하' : '초과'}`;
    return '';
  };
  if (first) {
    basisRows.push({ item: '첫 소득 발생연도 가정', result: `첫 소득이 발생한 과세연도를 창업연도(${firstIncomeLabel(E)})로 가정했습니다. 실제 첫 소득 발생연도가 다르면 감면기간도 달라집니다.`, basis: ref(rules, 'B-TLCA6') });
    basisRows.push({ item: '첫해 기간과 연환산', result: `첫해는 ${E.startDate}부터 해당 과세연도 말까지로 계산했습니다. ${E.entities.includes('individual') ? '개인은 첫해 수입금액을 연환산하지 않았으며, 1년 미만 기간의 연환산 필요 여부는 확인해야 합니다.' : '법인은 첫 사업연도가 1년 미만이면 일수·월수 기준으로 연환산해 비교합니다.'}`, basis: ref(rules, 'B-TLCA6') });
  }
  if (unset) {
    const regs = [...new Set(E.R.filter((/** @type {any} */ x) => !x.alt).map((/** @type {any} */ x) => x.region.label))];
    const ents = E.entities;
    const short = (/** @type {any} */ out) => { const w = /** @type {any} */ (rView(out)); return w.status === 'eligible' ? pct(w.rate) : w.status === 'conditional' ? `기본 비율 없음, 수입금액 ${won(limit)}원 이하인 해 ${pct(w.small)}` : w.status === 'multiple' ? `경우별, 가장 불리한 경우 ${pct(w.min)}` : w.status === 'likely_not_eligible' ? '창업으로 보지 않을 가능성 높음' : '감면 없음 또는 확인 필요'; };
    tables.push(`사업장 위치별 감면율(엔진 결과, 대표 지역으로 계산)\n\n| 지역 | ${ents.map((/** @type {string} */ e) => ENT[e]).join(' | ')} |\n|---|${ents.map(() => '---').join('|')}|\n${regs.map(rg => `| ${rg} | ${ents.map((/** @type {string} */ e) => short(E.R.find((/** @type {any} */ x) => x.entity === e && x.region.label === rg && !x.alt)?.out)).join(' | ')} |`).join('\n')}`);
  }
  for (const r of E.R.filter((/** @type {any} */ x) => !x.alt && x.main)) {
    const vw = /** @type {any} */ (rView(r.out));
    const tag = `${ENT[r.entity]}${unset ? `, ${r.region.label}` : ''}`;
    if (vw.status === 'likely_not_eligible') { basisRows.push({ item: `창업 제외 사유(${tag})`, result: r.out.result.exclusion_hits.map((/** @type {any} */ h) => h.label).join(', '), basis: ref(rules, 'B-TLCA6', '제6조제10항') }); continue; }
    if (vw.status === 'not_eligible' || vw.status === 'error') { basisRows.push({ item: `창업감면 판정(${tag})`, result: r.out.summary || '판정하지 못함', basis: ref(rules, 'B-TLCA6') }); continue; }
    if (vw.status === 'region_review') {
      basisRows.push({ item: `지역 분류(${tag})`, result: `확인 필요: ${vw.reason || ''}`, basis: ref(rules, 'B-MPA-A1') });
      const t = r.out.result.rate_table_paragraph1 || [];
      tables.push(`지역별 비율표(${tag}, 엔진 결과)\n\n| 청년 여부 | 지역 | 감면율 | 조문 |\n|---|---|---|---|\n${t.map((/** @type {any} */ x) => `| ${x.youth ? '청년' : '청년 아님'} | ${x.regions.join(', ')} | ${x.rate === null ? '비율 없음' : pct(x.rate)} | ${cell(x.rate_source)} |`).join('\n')}`);
      continue;
    }
    const yi = r.out.result.youth;
    if (E.ageUnknown) basisRows.push({ item: `청년 여부(${tag})`, result: '나이 미응답, 비청년 기준으로 계산', basis: ref(rules, 'B-TLCA-D5') });
    else if (yi.is_youth === false && !p.visible.some((/** @type {any} */ x) => x.id === 'A1a') && yi.age_at_startup > 40) basisRows.push({ item: `청년 여부(${tag})`, result: `청년 아님(창업 당시 만 ${yi.age_at_startup}세, 병역을 최대 6년 빼도 청년 나이를 넘음)`, basis: ref(rules, 'B-TLCA-D5') });
    else basisRows.push({ item: `청년 여부(${tag})`, result: yi.is_youth === null ? `경우별(창업 당시 만 ${yi.age_at_startup}세, 병역 차감 후 만 ${yi.adjusted_age}세)` : `${yi.is_youth ? '청년' : '청년 아님'}(창업 당시 만 ${yi.age_at_startup}세, 병역 차감 후 만 ${yi.adjusted_age}세)`, basis: ref(rules, 'B-TLCA-D5') });
    if (vw.status === 'multiple') {
      basisRows.push({ item: `감면율(${tag})`, result: `경우별 결과, 가장 불리한 경우 ${pct(vw.min)}`, basis: ref(rules, 'B-TLCA6', '제6조제1항·제6항') });
      tables.push(`경우별 결과(${tag}, 엔진 결과)\n\n| 청년 여부 | 지역 분류 | 감면율 | 수입금액 ${won(limit)}원 이하인 해 |\n|---|---|---|---|\n${vw.scenarios.map((/** @type {any} */ s) => `| ${s.youth ? '청년' : '청년 아님'} | ${s.region.label} | ${s.rate === null ? '비율 없음' : pct(s.rate)} | ${s.small_revenue_rate === null || s.youth ? '해당 없음' : pct(s.small_revenue_rate)} |`).join('\n')}`);
    } else {
      basisRows.push({ item: `지역 분류(${tag})`, result: vw.region_label || '', basis: `${ref(rules, 'B-TLCA2')}, ${ref(rules, 'B-MPA-A1')}` });
      basisRows.push({ item: `감면율(${tag})`, result: vw.rate === null ? `제6조제1항 비율 없음${vw.small !== null && vw.small !== undefined ? `, 수입금액 ${won(limit)}원 이하인 해 ${pct(vw.small)}` : ''}` : `${pct(vw.rate)}(${vw.rate_source})`, basis: ref(rules, 'B-TLCA6', '제6조제1항·제6항') });
      basisRows.push({ item: `감면기간(${tag})`, result: `${vw.period.start}~${vw.period.end} 과세연도`, basis: ref(rules, 'B-TLCA6', '제6조제1항') });
      if (vw.years.some((/** @type {any} */ y) => y.conditional || y.revenue !== undefined)) {
        tables.push(`연도별 감면율(${tag}, 엔진 결과)\n\n| 과세연도 | 감면율 | 비고 |\n|---|---|---|\n${vw.years.map((/** @type {any} */ y) => `| ${y.year} | ${pct(y.rate)} | ${cell(yearNote(y))} |`).join('\n')}`);
      }
    }
  }
  if (answeredQ('A4') && (v.decline_area === 'yes' || v.decline_area === 'no')) basisRows.push({ item: '인구감소지역 여부', result: `${v.decline_area === 'yes' ? '해당' : '해당하지 않음'}(이용자 응답)`, basis: ref(rules, 'B-TLCA2') });
  for (const x of E.Rex) {
    const ex = x.out.result?.example_year || x.out.result?.scenarios?.[0]?.example_year;
    if (!ex) continue;
    basisRows.push({ item: `감면액 예시(${ENT[x.entity]}, ${ex.year}년)`, result: `산출세액 ${won(ex.computed_tax)}원, 감면율 ${pct(ex.rate)}, 최저한세 적용 뒤 감면액 ${won(ex.reduction_final)}원${ex.min_tax !== null ? `(최저한세 ${won(ex.min_tax)}원)` : ''}${ex.cap_5e8_applied ? ' (감면한도 5억원 적용, 제6조제13항)' : ''}`, basis: ref(rules, 'B-TLCA132') });
  }
  if (E.V) {
    const V = E.V;
    if (V.rateCases.some((/** @type {any} */ c) => c.source === 'engine_conv')) basisRows.push({ item: '지금 받는 감면율', result: convRateResult || '', basis: ref(rules, 'B-TLCA6', '제6조제1항·제6항') });
    else if (convInBasis && convRateLine) basisRows.push({ item: '지금 받는 감면율', result: `${V.rateCases.map((/** @type {any} */ c) => pct(c.individual_rate)).join(' 또는 ')}(이용자 응답, 엔진 판정 아님). ${convRateLine}`, basis: ref(rules, 'B-TLCA6', '제6조제10항제2호') });
    else if (V.rateCases.some((/** @type {any} */ c) => c.source === 'user')) basisRows.push({ item: '지금 받는 감면율', result: `${V.rateCases.map((/** @type {any} */ c) => pct(c.individual_rate)).join(' 또는 ')}(이용자 응답, 엔진 판정 아님)`, basis: ref(rules, 'B-TLCA6', '제6조제10항제2호') });
    const pr = V.rows.find((/** @type {any} */ r) => r.primary && !r.out.error);
    if (pr) basisRows.push({ item: '개인·법인 한 해 부담 비교', result: '아래 비교표(엔진 결과)', basis: pr.out.basis.slice(0, 5).map((/** @type {any} */ b) => `${b.law} ${b.article}`).join(', ') });
    const head = V.profitKnown ? '| 대표 급여 | 법인 운영비 | 남은 이익 | 감면율(개인/법인) | 개인 합계 | 법인 합계 | 차이(개인-법인) | 손익분기 순이익 |\n|---|---|---|---|---|---|---|---|' : '| 대표 급여 | 법인 운영비 | 남은 이익 | 감면율(개인/법인) | 손익분기 순이익 |\n|---|---|---|---|---|';
    // 급여가 엔진에서 같은 값으로 줄어 결과가 같은 행은 한 줄로 합친다.
    /** @type {Map<string, any[]>} */
    const groups = new Map();
    for (const r of V.rows.filter((/** @type {any} */ x) => !x.out.error)) {
      const k = `${Math.round(r.out.result.corporation.ceo_salary)}|${r.cost}|${r.mode}|${r.rate_case}`;
      if (!groups.has(k)) groups.set(k, []);
      /** @type {any[]} */ (groups.get(k)).push(r);
    }
    const lines = [...groups.values()].map(rs => {
      const r = rs[0];
      const res = r.out.result, b = res.breakeven;
      const actual = res.corporation.ceo_salary;
      const inputs = rs.map((/** @type {any} */ x) => won(x.salary)).join('·');
      const reduced = rs.some((/** @type {any} */ x) => Math.abs(actual - x.salary) >= 1);
      const salCell = reduced ? `${inputs}원(실제 반영 ${won(actual)}원)` : `${inputs}원`;
      const common = `| ${salCell} | ${won(r.cost)}원 | ${r.mode === 'retain' ? '법인에 둠' : '모두 배당'} | ${pct(r.rates.individual_rate)}/${pct(r.rates.corp_rate)}`;
      const beTxt = b.found ? `${won(b.annual_profit)}원` : '없음';
      return V.profitKnown ? `${common} | ${won(res.individual.total)}원 | ${won(res.corporation.total)}원 | ${won(res.difference)}원 | ${beTxt} |` : `${common} | ${beTxt} |`;
    });
    tables.push(`개인·법인 비교(순이익 ${V.profitKnown ? `${won(V.profit)}원` : '모름'}, 엔진 결과)\n\n${head}\n${lines.join('\n')}`);
  }
  if (lossInBasis) basisRows.push({ item: tree.report.loss_item, result: tree.report.loss_line, basis: tree.report.loss_basis });
  if (Dout && !Dout.error) {
    for (const i of Dout.result.items.filter((/** @type {any} */ i) => i.status === '해당' || i.status === '확인 필요')) basisRows.push({ item: i.title, result: i.status, basis: i.basis.join(', ') || '이 도구가 확인한 조문 없음' });
  }
  /** 근거 조문 목록(id 기준 중복 제거) */
  const seen = new Map();
  const outs = [...E.R.filter((/** @type {any} */ x) => x.main).map((/** @type {any} */ x) => x.out), ...E.Rex.map((/** @type {any} */ x) => x.out), ...(E.V ? [E.V.rows.find((/** @type {any} */ r) => r.primary)?.out] : []), Dout].filter(Boolean);
  for (const o of outs) for (const b of o.basis || []) if (!seen.has(`${b.id}|${b.article}`)) seen.set(`${b.id}|${b.article}`, b);
  const basisList = [...seen.values()];

  // ③ 지금 할 일
  const A = structuredClone(tree.actions);
  /** @type {string[]} */
  const acts = [];
  const mainStatuses = mains.map((/** @type {any} */ r) => /** @type {any} */ (rView(r.out)).status);
  const redOk = mainStatuses.some((/** @type {string} */ s) => ['eligible', 'conditional', 'multiple', 'region_review'].includes(s)) && rateFacts.any;
  // ⑤에서 「할 일에 넣음」이라고 쓰는 경우(모름·묻지 못함)도 ③에 넣어 둘이 어긋나지 않게 한다.
  const c2aDropped = p.dropped.some((/** @type {any} */ x) => x.id === 'C2a');
  // 묻지 못했거나 모른다고 한 경우는 「정리」가 아니라 「확인」 할 일로 둔다(안 했다고 답한 경우만 정리).
  if (answeredQ('C2a') && ['partly', 'no'].includes(v.withholding_done)) acts.push('ACT-WITHHOLDING-FIX');
  else if (c2aDropped || (answeredQ('C2a') && v.withholding_done === 'unknown')) acts.push('ACT-WITHHOLDING-CHECK');
  if (v.stage === 'pre' && v.a_open && (v.region_overcrowded || v.region_unset) && state.m !== 'conversion' && state.m !== 'devtax') acts.push('ACT-LOCATION');
  if (E.situation === 'pre_undecided' && E.V) acts.push('ACT-FORM');
  if (['yes', 'unknown'].includes(v.dilution_risk)) acts.push('ACT-EQUITY');
  if (['run_ind', 'ind_to_corp'].includes(E.situation) && E.V) acts.push('ACT-CONVERSION');
  if (v.stage === 'pre') acts.push('ACT-REGISTER');
  // 개업 첫해(등록 전·올해 개업): 첫 부가가치세 확정신고와 첫 종합소득세·법인세 신고 기한(3차 페르소나 R1)
  const today = seoulToday(ctx.now);
  const fStart = v.start_date ? E.startDate : null;
  const fEntity = ['pre_ind', 'run_ind'].includes(E.situation) ? 'individual' : ['pre_corp', 'run_corp'].includes(E.situation) ? 'corporation' : null;
  const ff = fStart && fEntity ? firstFiling(fEntity, fStart, today, { fiscal_year_end_month: v.fiscal_year_end_month, apply_date: v.apply_date?.length === 7 ? v.apply_date + '-01' : v.apply_date }) : null;
  // 표시: 개업 전이거나, 첫 신고 기한(부가가치세 첫 확정, 간이과세 확정, 종합소득세 또는 법인세) 중 하나라도 오늘 이후이거나,
  // 간이과세 첫 기한이 지났고 그 기한이 오늘 기준 1년 안일 때
  // 「1년 안」은 달력 기준 1년 전 같은 날(없으면 그 달 말일)부터 오늘까지
  const yearAgo = oneYearBefore(today);
  const showFiling = !!ff && (v.stage === 'pre' || [ff.first_vat, ff.simple, ff.income, ff.corp].some(x => x && x.date >= today) || (!!ff.simple_past && ff.simple.date >= yearAgo));
  if (ff && showFiling) {
    const FF = tree.report.first_filing;
    const dt = (/** @type {any} */ x) => `${x.date}${x.moved ? FF.moved.replace('{raw}', x.raw) : ''}`;
    const id = fEntity === 'individual' ? 'ACT-FIRST-FILING-IND' : 'ACT-FIRST-FILING-CORP';
    // 다음 과세기간의 예정 기간: 직전 과세기간 공급가액에 따라 예정신고 또는 예정고지(부가가치세법 제48조①·③, 시행령 제90조④). 숫자는 rules 값.
    const preVals = /** @type {Record<string,string>} */ ({ S: ff.S, P: ff.P || '', pvat: ff.pvat ? dt(ff.pvat) : '', prevS: ff.prevS || '', prevE: ff.prevE || '',
      threshold: `${won(val(rules, 'vat_preliminary_corp_threshold'))}원`, ratio: `${Math.round(val(rules, 'vat_preliminary_notice_ratio') * 100)}%`, min: `${won(val(rules, 'vat_preliminary_notice_min'))}원` });
    const fillPre = (/** @type {string} */ s) => s.replace(/\{(\w+)\}/g, (/** @type {string} */ m, /** @type {string} */ k) => (k in preVals ? preVals[k] : m));
    // 신청일을 받아 과세기간을 계산했으면 「기한이 달라질 수 있습니다」를 붙이지 않는다.
    const vals = /** @type {Record<string,string>} */ ({ simple: ff.simple ? (ff.simple_past ? FF.simple_past : FF.simple).replace('{date}', dt(ff.simple)) : '', fiscal: v.fiscal_year_end_month ? '' : FF.fiscal_default, registration: v.apply_date ? '' : FF.preregistration, vat_label: ff.next ? FF.next : FF.first, S: ff.S, E: ff.E, vat: dt(ff.vat), year: String(ff.year ?? ''), income: ff.income ? dt(ff.income) : '', fy_end: ff.fy_end || '', corp: ff.corp ? dt(ff.corp) : '', pre: ff.P ? ` ${fillPre(ff.pre_kind === 'next' ? A[id].pre_next : A[id].pre)}` : '' });
    A[id].text = A[id].text.replace(/\{(\w+)\}/g, (/** @type {string} */ m, /** @type {string} */ k) => (k in vals ? vals[k] : m))
      .replace(/ {2,}/g, ' ').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
    A[id].deadline = ff.vat.date;
    acts.push(id);
  }
  if (redOk) {
    acts.push('ACT-REDUCTION-FILE');
    if (!rateFacts.sure) A['ACT-REDUCTION-FILE'].text = A['ACT-REDUCTION-FILE'].text_conditional.replace('{limit}', won(limit));
  }
  if (Ditem('R-1')) acts.push('ACT-RND-FILE');
  if (Ditem('V-3') && ['fx_bank_krw', 'both'].includes(v.b2b_collection)) acts.push('ACT-FX-EVIDENCE');
  if (Ditem('V-1') || Ditem('V-2')) acts.push('ACT-APPSTORE-CHECK');
  if ((Ditem('W-2a') || Ditem('W-2b') || Ditem('W-2c') || Ditem('W-2'))) acts.push('ACT-OVERSEAS-OUTSOURCE');
  if ((Ditem('V-4k') || Ditem('V-4f') || Ditem('V-4h') || Ditem('V-4'))) acts.push('ACT-PG-CHECK');
  if (Ditem('V-5')) acts.push('ACT-DOMESTIC-INVOICE');
  // 순서: 기한이 지났을 수 있는 의무(rank 1) → 이용자가 가장 궁금한 주제 → 나머지(rank 순). 번호는 1부터 빈칸 없이.
  const fkey = (/** @type {string} */ id) => (A[id].rank === 1 ? 0 : A[id].topic === focus ? 1 : 2);
  const venture = (mainR('corporation') || first)?.out.result?.venture_alternative;
  const ventureRelevant = !!v.show_venture || !!v.venture_status || E.situation==='ind_to_corp';
  if(ventureRelevant && venture?.available==='conditional') acts.push('ACT-VENTURE');
  if(venture) for(const id of ['ACT-VENTURE']) { A[id].text=A[id].text.replaceAll('{deadline}',venture.deadline); A[id].deadline=venture.deadline; }
  if(ventureRelevant && venture?.available==='likely') A['ACT-REDUCTION-FILE'].text = joinSentences(A['ACT-REDUCTION-FILE'].text, '① 감면과 ② 감면 중 신청할 감면을 정하세요.');
  if(Ditem('W-2a')) A['ACT-OVERSEAS-OUTSOURCE'].rank=2;
  if(Ditem('V-4k')) { A['ACT-PG-CHECK'].rank=2; A['ACT-PG-CHECK'].text='해외 결제대행사 정산금을 어떤 통화로 받는지 살펴보세요. 원화로 받고 있다면 영세율 적용 여부와 처리 방법을 상담으로 확인하세요.'; }
  if(Ditem('V-4f')) A['ACT-PG-CHECK'].text='외화입금증명서와 결제대행사 정산 내역을 신고 기간별로 모으세요.';
  const actions = acts.map((id, i) => ({ id, i, topic: A[id].topic, text: A[id].text, deadline: A[id].deadline }))
    .sort((a, b) => fkey(a.id) - fkey(b.id) || A[a.id].rank - A[b.id].rank || a.i - b.i)
    .slice(0, tree.report.max_actions)
    .map((a, n) => ({ no: n + 1, id: a.id, topic: a.topic, text: a.text, deadline: a.deadline }));

  // ④ 놓치기 쉬운 부분
  const T = tree.traps;
  /** @type {Array<{id:string, title:string, text:string, basis:string}>} */
  const traps = [];
  const allWarn = (/** @type {any} */ o) => [...(o?.warnings || [])];
  const warnOf = (/** @type {any} */ o, /** @type {string} */ m) => allWarn(o).find(w => w.includes(m));
  const add = (/** @type {string} */ id, /** @type {string|undefined|null} */ text) => { if (text) traps.push({ id, title: T[id].title, text, basis: T[id].basis }); };
  const corpR = mainR('corporation');
  if (['pre_ind', 'pre_undecided', 'ind_to_corp'].includes(E.situation) || (E.situation === 'run_ind' && E.V) || v.origin === 'own_sole_prop') add('T-01', T['T-01'].text);
  if (['took_over', 'reopened', 'expansion'].includes(v.origin)) {
    const hits = mains.flatMap((/** @type {any} */ r) => r.out.result?.exclusion_hits || []).map((/** @type {any} */ h) => h.label);
    add('T-02', T['T-02'].text.replace('{hits}', hits.length ? `창업으로 보지 않는 사유: ${[...new Set(hits)].join(', ')}.` : '넘겨받은 사업이나 자산, 다시 시작한 사업, 넓힌 사업은 창업으로 보지 않는 사유가 될 수 있습니다.'));
  }
  const t03 = mains.find((/** @type {any} */ r) => scenOf(r.out).some((/** @type {any} */ x) => x.cls === 'OVERCROWDED' && x.youth === false && x.rate === null));
  if (t03) add('T-03', t03.args.startup_date < '2026-01-01' ? T['T-03'].text_pre2026 : T['T-03'].text);
  if (v.a3_corp_form && v.youth_state === 'youth') add('T-04', ['unknown', undefined].includes(v.largest_shareholder) ? T['T-04'].text_unknown : T['T-04'].text);
  if (['yes', 'unknown'].includes(v.dilution_risk)) add('T-05', warnOf(corpR?.out, T['T-05'].match));
  if (answeredQ('A5')) {
    /** 연도 한 줄. 법인 첫해 연환산 값이 있으면 그 값으로 판단한다(엔진과 같은 기준). */
    const gapLine = (/** @type {any} */ y) => {
      if (y.revenue === undefined) return null;
      const ann = y.annualized_revenue;
      if (ann && y.conditional) return `${y.year}년은 연환산 수입금액(일수 기준 ${won(ann.by_days)}원, 월수 기준 ${won(ann.by_months)}원)의 계산 방식에 따라 기준 판정이 갈립니다.`;
      const judged = ann ? (y.small_revenue_special ? Math.min(ann.by_days, ann.by_months) : Math.max(ann.by_days, ann.by_months)) : y.revenue;
      const what = ann ? `연환산 수입금액 ${won(judged)}원` : `수입금액 ${won(judged)}원`;
      return judged <= limit
        ? `${y.year}년은 ${what}이 기준 ${won(limit)}원보다 ${won(limit - judged)}원 적어 감면율 ${pct(y.rate)}입니다.`
        : `${y.year}년은 ${what}이 기준 ${won(limit)}원보다 ${won(judged - limit)}원 많아 감면율 ${pct(y.rate)}입니다.`;
    };
    // 경우(지역·형태)별 문장이 같으면 한 번만 쓴다(3차 페르소나 R4: 두 지역 경우에 같은 문장 반복).
    /** @type {Map<string, {entity:string, labels:string[], text:string}>} */
    const groups = new Map();
    for (const r of mains) {
      const scs = scenOf(r.out).filter((/** @type {any} */ x) => x.youth === false && x.small !== null && x.small !== undefined);
      for (const sc of scs) {
        const ls = sc.years.map(gapLine).filter(Boolean);
        const cond = sc.years.filter((/** @type {any} */ y) => y.conditional && !y.annualized_revenue).map((/** @type {any} */ y) => y.year);
        if (cond.length) ls.push(`${cond.join(', ')}년은 그 해 수입금액이 ${won(limit)}원 이하일 때만 ${pct(sc.small)}입니다.`);
        if (!ls.length) continue;
        const text = ls.join(' '), key = `${r.entity}|${text}`;
        if (!groups.has(key)) groups.set(key, { entity: r.entity, labels: [], text });
        /** @type {any} */ (groups.get(key)).labels.push(sc.label);
      }
    }
    const gs = [...groups.values()];
    const lines = gs.length === 1 && mains.length === 1 ? [gs[0].text] : gs.map(g => `${ENT[g.entity]}·${g.labels.join(', ')}: ${g.text}`);
    if (lines.length) add('T-06', T['T-06'].text.replace('{gaps}', lines.join(' ')));
  }
  if (answeredQ('A5') && E.startDate && !E.startDate.endsWith('-01-01') && Number(E.startDate.slice(0, 4)) === E.year) {
    const parts = [];
    if (E.entities.includes('corporation')) parts.push(T['T-07'].text);
    if (E.entities.includes('individual')) parts.push(T['T-07'].text_individual);
    add('T-07', parts.join(' '));
  }
  if (v.stage === 'pre' && v.a_open && (v.region_overcrowded || v.region_unset) && first) {
    const short = (/** @type {any} */ out) => { const w = /** @type {any} */ (rView(out)); return w.status === 'eligible' ? pct(w.rate) : w.status === 'conditional' ? `기본 비율 없음, 수입금액 ${won(limit)}원 이하인 해 ${pct(w.small)}` : w.status === 'multiple' ? `경우별, 가장 불리한 경우 ${pct(w.min)}` : '감면 없음 또는 확인 필요'; };
    const regionKeys = [...new Set(E.R.filter((/** @type {any} */ x) => x.entity === first.entity && (unset || x.alt || x.main)).map((/** @type {any} */ x) => x.region.key))];
    if (regionKeys.length > 1) {
      const lines = regionKeys.map(k => {
        const rs = E.entities.map((/** @type {string} */ e) => E.R.find((/** @type {any} */ x) => x.entity === e && x.region.key === k && (unset ? !x.alt : true))).filter(Boolean);
        const lab = rs[0].region.key === 'answer' ? `답하신 위치(${rs[0].region.label})` : rs[0].region.label;
        return `${lab}: ${rs.length > 1 ? rs.map((/** @type {any} */ x) => `${ENT[x.entity]} ${short(x.out)}`).join(', ') : short(rs[0].out)}`;
      });
      add('T-08', T['T-08'].text.replace('{table}', `${lines.join('; ')}.`));
    }
  }
  const t09 = v.stage === 'run' ? mains.find((/** @type {any} */ r) => scenOf(r.out).some((/** @type {any} */ x) => applied(x).some((/** @type {number} */ q) => q > 0.5))) : null;
  if (t09) add('T-09', warnOf(t09.out, T['T-09'].match));
  if ((Ditem('V-4k') || Ditem('V-4f') || Ditem('V-4h') || Ditem('V-4'))) add('T-10', (Ditem('V-4k') || Ditem('V-4f') || Ditem('V-4h') || Ditem('V-4')).todo);
  if (['yes', 'unknown'].includes(v.customer_kr_pe)) add('T-11', (Ditem('V-3a') || Ditem('V-3'))?.todo);
  if (Ditem('V-1') || Ditem('V-2')) add('T-12', ['V-1', 'V-2'].map(Ditem).filter(Boolean).map((/** @type {any} */ i) => i.todo).join(' '));
  if (['other', 'other_info_comm', 'education_service', 'crypto_trading_brokerage', 'unknown'].includes(v.industry) && first) add('T-13', v.industry === 'crypto_trading_brokerage' ? first.out.summary : warnOf(first.out, '업종'));
  if (E.V) {
    const V = E.V;
    const lines = V.salaries.map((/** @type {number} */ x) => {
      const parts = V.costs.map((/** @type {number} */ c) => {
        const r = V.rows.find((/** @type {any} */ q) => q.salary === x && q.cost === c && q.mode === V.mode && q.rate_case === 0);
        const b = r?.out.result?.breakeven;
        return `운영비 ${won(c)}원이면 ${b?.found ? `${won(b.annual_profit)}원` : '손익분기점 없음'}`;
      });
      return `급여 ${won(x)}원: ${parts.join(', ')}`;
    });
    void lines;
    add('T-14', T['T-14'].text.replace('{compare}', '운영비별 손익분기 순이익은 ②의 비교표에 있습니다.'));
    if (V.salaries.includes(0)) add('T-15', warnOf(V.rows.find((/** @type {any} */ r) => r.salary === 0)?.out, T['T-15'].match));
    if (V.profitKnown) {
      const lines16 = V.salaries.map((/** @type {number} */ x) => {
        const get = (/** @type {string} */ m) => V.rows.find((/** @type {any} */ q) => q.salary === x && q.cost === V.costs[0] && q.mode === m && q.rate_case === 0)?.out.result?.corporation;
        const ret = get('retain'), div = get('dividend_all');
        if (!ret || !div) return null;
        return `급여 ${won(x)}원: 법인에 두면 법인 쪽 합계 ${won(ret.total)}원(남은 ${won(ret.retained_after_tax)}원은 배당하면 추가 과세), 모두 배당하면 배당 원천징수 ${won(div.dividend_tax)}원이 더해져 ${won(div.total)}원`;
      }).filter(Boolean);
      if (lines16.length) add('T-16', T['T-16'].text.replace('{compare}', `${lines16.join('; ')}입니다(배당 원천징수 14% 반영).`));
    }
  }
  if (v.stage === 'pre' && state.m !== 'conversion') add('T-18', T['T-18'].text);
  if ((Ditem('W-2a') || Ditem('W-2b') || Ditem('W-2c') || Ditem('W-2')) || Ditem('W-3')) {
    const w = ['W-2a','W-2b','W-2c','W-2', 'W-3'].map(Ditem).filter(Boolean);
    add('T-17', w.length === 1 ? w[0].todo : w.map((/** @type {any} */ i) => `${i.title}: ${i.todo}`).join(' '));
    // 제목을 실제 해당 항목에 맞춘다
    const t17 = traps.find(t => t.id === 'T-17');
    if (t17 && !Ditem('W-3')) t17.title = T['T-17'].title_overseas;
    else if (t17 && !(Ditem('W-2a') || Ditem('W-2b') || Ditem('W-2c') || Ditem('W-2'))) t17.title = T['T-17'].title_kr_corp;
  }
  if (Ditem('W-1')) add('T-18a', `${Ditem('W-1').todo} ${T['T-18a'].suffix}`);
  if (v.stage === 'pre' && (state.m === 'all' || state.m === 'reduction') && (!E.startDate || E.startDate >= '2027-07-01' || v.start_date === null)) add('T-19', T['T-19'].text);
  if (['yes', 'planning'].includes(v.rnd) && redOk) add('T-20', T['T-20'].text);
  if (['yes', 'planning', 'granted'].includes(v.stock_option) && Ditem('S-1')) add('T-21', Ditem('S-1').todo);
  if (corpR && E.situation !== 'ind_to_corp' && scenOf(corpR.out).some((/** @type {any} */ x) => applied(x).some((/** @type {number} */ q) => q > 0.3 && q < 1))) add('T-22', warnOf(corpR.out, T['T-22'].match) || T['T-22'].text);
  if (redOk) add('T-23', T['T-23'].text);
  if(ventureRelevant && venture) {
    if(venture.available==='conditional') add('T-24',T['T-24'].text.replace('{deadline}',venture.deadline));
    if(['conditional','likely','review'].includes(venture.available)) add('T-25',T['T-25'].text);
    if(['likely','review'].includes(venture.available)||v.venture_status==='confirmed') add('T-26',T['T-26'].text);
    if(E.situation==='ind_to_corp') { const tr=traps.find(x=>x.id==='T-01'); if(tr)tr.text=joinSentences(tr.text,'다만 국세청은 법인전환 요건을 갖추고 개인사업 창업일부터 3년 이내에 벤처기업 확인을 받은 사안에 제6조②를 적용할 수 있다고 회신했습니다(서면-2016-법인-2909[법인세과-634]). 전환 요건은 별도로 확인해야 합니다.'); }
    if(['conditional','likely'].includes(venture.available)) { const tr=traps.find(x=>x.id==='T-03'); if(tr)tr.text=joinSentences(tr.text,'벤처확인 감면(제6조②)은 지역 구분이 없어 대안이 될 수 있습니다(위 벤처기업 확인 항목 참고).'); }
  }
  if(Ditem('V-1')||Ditem('V-2')) add('T-27',T['T-27'].text);
  if(Ditem('W-2a')||Ditem('W-2c')) add('T-28',T['T-28'].text);
  const pgTrap=traps.find(x=>x.id==='T-10'); if(pgTrap)pgTrap.title=Ditem('V-4k')?'해외 결제대행사를 거쳐 원화로 받은 대금에 영세율이 적용되지 않는다는 회신이 있습니다':Ditem('V-4f')?'결제대행사가 외화로 송금해도 수령 요건 검토가 필요합니다':'해외 결제대행사 대금을 어떤 방식으로 받는지 먼저 살펴보세요';
  const wTrap=traps.find(x=>x.id==='T-17'); if(wTrap && !Ditem('W-3'))wTrap.title=Ditem('W-2a')?'한국에서 일한 해외 개인에게 대금을 지급하려면 원천징수 여부를 검토해야 합니다':Ditem('W-2b')?'해외에서만 일한 경우에도 조세조약에 따라 원천징수할 수 있습니다':Ditem('W-2c')?'기술·노하우 사용 대가는 사용료로 볼 수 있습니다':'해외 개인에게 외주를 맡겼다면 일한 장소와 결과물 권리를 누가 갖는지부터 정리하세요';
  // ①에 실제로 실린 함정만 최우선으로 둔다. ④에서 잘리기 전 전체 후보를 사용한다.
  const keyTrapId = trapFits && keyTrapKind ? KT[keyTrapKind].trap_ids.find(id => traps.some(t => t.id === id)) || null : null;
  const consultTraps = selectConsultTraps(tree, traps, keyTrapId);
  // 6개를 넘으면 중요도(tree traps.priority) 순으로 자른다.
  const trapPriority = id => answeredQ('A6') && ['planning','confirmed'].includes(v.venture_status) && ['T-24','T-25','T-26'].includes(id) ? 9 : (T[id].priority ?? 99);
  const trapsOut = traps.sort((x,y)=>trapPriority(x.id)-trapPriority(y.id)).slice(0,tree.report.max_traps).sort((x,y)=>(T[x.id].priority??99)-(T[y.id].priority??99));

  // ⑤ 가정과 확인 필요
  const H = tree.check_methods;
  /** @type {Array<{item:string, value:string, why:string, how:string, kind:string}>} */
  const assumptions = [];
  for (const [qid, quote] of Object.entries(state.p || {})) {
    if (!p.visible.some((/** @type {any} */ x) => x.id === qid && x.answered)) continue;
    const ans = state.a[qid];
    const shown = Object.entries(ans).map(([f, x]) => `${labelOf(tree, f, x)}`).join(', ');
    assumptions.push({ item: `${tree.question_titles[qid] || '답'} 답(대화 중 말씀하신 값)`, value: shown, why: `대화 중 말씀하신 문장: 「${String(quote).slice(0, 120)}」`, how: '말씀하신 내용이 맞는지 확인', kind: '대화 중 말씀하신 값' });
  }
  assumptions.push(...E.rows);
  if (E.V) {
    // 엔진이 대표 급여를 이익 범위로 줄였으면 표의 「실제 반영」 값과 함께 그 경고를 적는다.
    const seenSal = new Set();
    for (const r of E.V.rows) {
      if (r.out.error) continue;
      const act = r.out.result.corporation.ceo_salary;
      if (Math.abs(act - r.salary) < 1) continue;
      const key = `${r.cost}|${Math.round(act)}`;
      if (seenSal.has(key)) continue;
      const firstRow = seenSal.size === 0;
      seenSal.add(key);
      assumptions.push({ item: `대표 급여(법인 운영비 ${won(r.cost)}원 가정)`, value: `실제 반영 ${won(act)}원`, why: firstRow ? '입력하신 급여가 이익에서 법인 운영비와 사업주 사회보험료를 뺀 범위를 넘어, 그 범위로 줄여 계산했습니다(급여 입력은 이익 범위로 제한됩니다).' : '위와 같은 이유로 줄여 계산했습니다.', how: H.expert, kind: '가정' });
    }
  }
  if (first && first.args.startup_date < '2026-01-01' && (state.m === 'all' || state.m === 'reduction')) assumptions.push({ item: '2025년 이전 창업분의 적용 조문', value: '지금 조문의 2025년 이전 비율표로 계산', why: '창업 당시 법과 부칙 경과규정을 확인해야 합니다.', how: H.expert, kind: '확인 필요' });
  if (traps.some(t => t.id === 'T-01') && ['ind_to_corp', 'run_ind'].includes(E.situation)) assumptions.push({ item: '개인 감면기간이 법인으로 이어지는지', value: '판정하지 않음', why: '이 도구가 확인하지 않은 사항입니다.', how: H.expert, kind: '확인 필요' });
  if (E.V && ['ind_to_corp', 'run_ind', 'pre_undecided', 'unknown'].includes(E.situation)) assumptions.push({ item: '법인전환 자체의 세금(양도소득세 이월과세 등)', value: '반영하지 않음', why: '비교 계산은 한 해 세금·사회보험만 봅니다.', how: H.expert, kind: '확인 필요' });
  if (answeredQ('A2') && first) assumptions.push({ item: '업종 선택과 사업자등록 업종코드', value: labelOf(tree, 'industry', v.industry), why: '답하신 업종이 한국표준산업분류 세분류와 맞는지 확인해야 합니다.', how: H.industry_code, kind: '확인 필요' });
  // 업종을 둘 하는 경우: 하나라도 감면 대상 확인 필요·제외 업종이면 구분경리 확인(3차 페르소나 R4)
  const MI = tree.report.mixed_industry;
  if (answeredQ('A2') && v.industry_second && !['none', 'unknown'].includes(v.industry_second) && (MI.unsettled.includes(v.industry) || MI.unsettled.includes(v.industry_second))) assumptions.push({ item: MI.item, value: `${labelOf(tree, 'industry', v.industry)}, ${labelOf(tree, 'industry_second', v.industry_second)}`, why: MI.why, how: H.separate_books, kind: '확인 필요' });
  const engineAssume = new Set(), engineUnv = new Set();
  /** 부록 주제 묶음용: 항목 → 그 항목을 낸 엔진 도구 이름 @type {Map<string,string>} */
  const toolOfItem = new Map();
  for (const o of outs) { (o.assumptions || []).forEach((/** @type {string} */ x) => { engineAssume.add(x); if (!toolOfItem.has(x)) toolOfItem.set(x, o.tool); }); (o.unverified || []).forEach((/** @type {string} */ x) => { engineUnv.add(x); if (!toolOfItem.has(x)) toolOfItem.set(x, o.tool); }); }
  for (const x of engineAssume) assumptions.push({ item: x, value: '계산 전제', why: '엔진이 이 전제로 계산했습니다.', how: H.expert, kind: '엔진 가정' });
  for (const x of engineUnv) assumptions.push({ item: x, value: '판정하지 않음', why: '이 도구가 확인하지 않은 사항입니다.', how: /계약|입금|수령|정산/.test(x) ? H.contract : H.expert, kind: '확인 필요' });

  // 중복 항목 제거: 같은 항목 이름이거나, 이미 이용자 언어 행으로 들어간 항목(C2b 작업 장소·결과물 권리)과 같은 엔진 문구는 한 번만 둔다.
  {
    const norm = (/** @type {any} */ x) => String(x).replace(/[\s.,;:·・()「」\[\]~\-]/g, '');
    const covered = new Set();
    if (assumptions.some(a => a.item.startsWith(tree.question_titles.C2b))) ['해외 개인의 작업 장소', '결과물 권리 귀속'].forEach(x => covered.add(norm(x)));
    const seenItem = new Set();
    const kept = [];
    for (const a of assumptions) {
      const k = norm(a.item);
      if (covered.has(k) || seenItem.has(k)) continue;
      seenItem.add(k);
      kept.push(a);
    }
    assumptions.splice(0, assumptions.length, ...kept);
  }

  // ⑥ 전문가 검토가 필요한 지점
  /** @type {string[]} */
  const review = [];
  for (const r of mains) {
    const s = /** @type {any} */ (rView(r.out)).status;
    if (s === 'likely_not_eligible') review.push(`창업으로 보지 않는 사유와 그 예외 요건(${ENT[r.entity]})`);
    if (s === 'multiple' || s === 'region_review') review.push(`확인되지 않은 사실에 따라 갈리는 감면 결과(${ENT[r.entity]})`);
  }
  if (answeredQ('G2a')) review.push('사업·자산을 넘겨받은 방식과 사업용자산 비율 계산');
  if (E.situation === 'ind_to_corp') review.push('법인 전환 여부·시점·방식');
  if (E.V && E.V.profitKnown) {
    const pr = E.V.rows.find((/** @type {any} */ r) => r.primary && !r.out.error);
    const b = pr?.out.result.breakeven;
    if (b?.found && E.V.salaryKnown) review.push(`지금 순이익은 손익분기 순이익(${won(b.annual_profit)}원)과 ${won(Math.abs(E.V.profit - b.annual_profit))}원 차이가 납니다. 운영비·급여 가정에 따라 유리한 쪽이 바뀔 수 있습니다.`);
  }
  if (answeredQ('C2a') && ['partly', 'no'].includes(v.withholding_done)) review.push('지급한 외주비의 원천징수 정리');
  const prim0 = E.V ? E.V.rows.find((/** @type {any} */ r) => r.primary && !r.out.error) : null;
  if (E.V && E.V.profitKnown && E.V.profit >= 100000000 && prim0 && prim0.out.result.difference > 0) review.push(tree.report.high_income_note);
  if (Dout && !Dout.error) { const need = Dout.result.items.filter((/** @type {any} */ i) => i.status === '확인 필요').map((/** @type {any} */ i) => i.title); if (need.length) review.push(`체크리스트 확인 필요 항목: ${need.join(', ')}`); }
  const consultSrc = outs[0];
  const consultOn = !!consultSrc?.consult?.available;
  // 상담 전송이 꺼져 있으면 「진단서를 보내 상담을 요청」 문장을 쓰지 않고 꺼짐 안내만 쓴다.
  /** @type {any} */
  const consult = consultOn
    ? { available: true, tool: 'request_interview_consult', about: tree.report.consult_about, line: tree.report.consult_line, how: tree.report.consult_agent_note, trigger_id: `DEV-MCP-INTERVIEW-${state.m}` }
    : { available: false, line: '', how: consultSrc?.consult?.how || '', trigger_id: `DEV-MCP-INTERVIEW-${state.m}` };

  const disc = disclaimer(rules.as_of);
  const asked = state.k.length;
  // ⑤ 본문에는 이용자가 직접 확인할 항목(대화 중 말씀하신 값, 잘 모르겠어요, 묻지 못한 항목, 가정, 서류로 확인할 항목) 중 상위 3개만 둔다. 나머지는 부록 주제별 묶음.
  const KIND_ORDER = { '대화 중 말씀하신 값': 0, '잘 모르겠어요': 1, '묻지 못한 항목': 2, '가정': 3 };
  // 그다음은 이용자가 서류로 직접 확인할 수 있는 항목(업종코드·고시·계약서와 입금 내역)
  const rankOf = (/** @type {any} */ a) => (a.kind in KIND_ORDER ? /** @type {any} */ (KIND_ORDER)[a.kind] : a.how !== H.expert ? 4 : 99);
  const userRows = assumptions.map((a, i) => ({ a, i })).filter(x => rankOf(x.a) < 99)
    .sort((x, y) => rankOf(x.a) - rankOf(y.a) || x.i - y.i).map(x => x.a);
  // 상위 3개 순서: 결론을 바꾸는 사실 > 기한이 걸린 일 > 나머지(트리 report.confirm_priority)
  const CP = tree.report.confirm_priority;
  const decisiveRe = new RegExp(CP.decisive_match), deadlineRe = new RegExp(CP.deadline_match);
  const prio = (/** @type {any} */ a) => CP.decisive_kinds.includes(a.kind) || decisiveRe.test(a.item) ? 0 : deadlineRe.test(a.item) ? 1 : 2;
  const assumptionsTop = userRows.map((a, i) => ({ a, i })).sort((x, y) => prio(x.a) - prio(y.a) || x.i - y.i).map(x => x.a).slice(0, tree.report.confirm_top_max);
  const assumptionsExpert = assumptions.filter(a => !assumptionsTop.includes(a));
  // 개수 기준은 하나: 확인 필요 항목 = ⑤ 표 + 부록 = assumptions 전체. ①과 상담 본문도 이 수를 쓴다.
  const confirm = { total: assumptions.length, top: assumptionsTop.length, rest: assumptionsExpert.length };
  // 부록: 나머지 항목을 주제별 묶음(최대 5개)으로 센다. 전체 목록은 JSON assumptions_expert에 그대로 둔다.
  const assumptionGroups = groupAssumptions(tree, assumptionsExpert, toolOfItem);
  conclusion = conclusion.replace('__N__', String(confirm.total));

  // 상담 전송이 켜져 있을 때만: 법인 연결 문장, 첫 달 확인 항목, 요금 구간, 대시보드 예시(대표 결정 2026-12-02).
  if (consult.available) {
    const CC = tree.report.consult_continuity;
    const corpFavored = !!(E.V && E.V.profitKnown && prim0 && prim0.out.result.difference > 0);
    consult.continuity = (CC.situations.includes(E.situation) && !v.no_corp) || corpFavored ? CC.line : null;
    consult.career = tree.report.consult_career;
    consult.first_consult = tree.report.consult_first;
    consult.transfer = situationLine(tree.report.consult_transfer, E.situation);
    consult.registration = situationLine(tree.report.consult_registration, E.situation);
    const EX = tree.report.consult_exit;
    consult.exit_review = EX.situations.includes(E.situation) && (EX.dilution.includes(v.dilution_risk) || EX.stock_option.includes(v.stock_option)) ? EX.line : null;
    const fm = firstMonthItems(tree, actions, [...assumptionsTop, ...assumptionsExpert]);
    consult.first_month = fm.length ? { intro: tree.report.consult_first_month.intro, items: fm } : null;
    consult.fees = feeBlock(tree, rules, v, state.a?.A5, seoulYear(ctx.now), profitIn);
    consult.demo = { line: demoLine(tree), url: tree.report.consult_demo.url };
  }

  // 마크다운
  const md = [];
  md.push(`# 진단서 (규칙 기준일 ${rules.as_of}, 인터뷰 ${asked}문항)`, '', '## ① 한 줄 결론', conclusion, '', '## ② 판정 근거', '| 판정 | 엔진 결과 | 근거 조문(시행일, 확인일) |', '|---|---|---|');
  for (const r of basisRows) md.push(`| ${cell(r.item)} | ${cell(r.result)} | ${cell(r.basis)} |`);
  for (const t of tables) md.push('', t);
  if (basisList.length) { md.push('', '근거 조문 목록'); for (const b of basisList) md.push(`- ${b.law} ${b.article} (시행 ${b.effective || '표시 없음'}, 확인 ${b.checked})`); }
  md.push('', '## ③ 지금 할 일(우선순위 순)');
  actions.forEach((a, i) => md.push(`${i + 1}. ${a.text}${a.deadline ? ` (기한: ${a.deadline})` : ''}`));
  if (!actions.length) md.push('- 지금 바로 할 일로 정리된 항목이 없습니다.');
  md.push('', '## ④ 놓치기 쉬운 부분(대표님에게 해당하는 것만)');
  for (const t of trapsOut) md.push(`- ${t.title}: ${t.text}${t.text.includes(t.basis) ? '' : ` (${t.basis})`}`);
  if (!trapsOut.length) md.push('- 답하신 내용에 해당하는 항목이 없습니다.');
  md.push('', '## ⑤ 가정과 확인 필요(직접 확인하실 것)', '| 항목 | 이번 계산에 쓴 값 | 왜 확인이 필요한가 | 확인 방법 |', '|---|---|---|---|');
  for (const a of assumptionsTop) md.push(`| ${cell(a.item)} | ${cell(a.value)} | ${cell(a.why)} | ${cell(a.how)} |`);
  if (!assumptionsTop.length) md.push('| 없음 | | | |');
  if (assumptionsExpert.length) md.push('', tree.report.confirm_rest_line.replace('{n}', String(confirm.rest)));
  else if (confirm.total) md.push('', tree.report.confirm_count_line_all.replace('{total}', String(confirm.total)));
  md.push('', '## ⑥ 전문가 검토가 필요한 지점');
  for (const r of review) md.push(`- ${r}`);
  // 켜져 있으면 이용자용 안내만, 꺼져 있으면 꺼짐 안내만 쓴다(대화 모델용 지시는 JSON consult.how에 둔다).
  if (consult.available) {
    // 상담 안내(대표 승인 3줄)는 상담 신청 안내 문장 바로 위에 둔다.
    const cut = consult.line.lastIndexOf('\n\n');
    /** @type {string[]} */
    const extra = [];
    if (consult.continuity) extra.push(consult.continuity);
    if (consult.transfer) extra.push(consult.transfer);
    if (consult.registration) extra.push(consult.registration);
    if (consult.exit_review) extra.push(consult.exit_review);
    if (consult.first_month) extra.push([consult.first_month.intro, ...consult.first_month.items.map((/** @type {string} */ x) => `- ${x}`)].join('\n'));
    const F = consult.fees;
    extra.push([F.head, ...F.lines.map((/** @type {string} */ x) => `- ${x}`), ...(F.footnote ? [`※ ${F.footnote}`] : [])].join('\n'));
    extra.push(consult.demo.line);
    const ex = `\n\n${extra.join('\n\n')}`;
    // 경력 한 줄은 안내 3줄 바로 아래(대표 결정 2026-12-02)
    md.push(cut < 0 ? [...consult.about, consult.career, consult.first_consult, ...extra, consult.line].join('\n') : `${consult.line.slice(0, cut)}\n\n${consult.about.map((/** @type {string} */ x) => `- ${x}`).join('\n')}\n\n${consult.career}\n${consult.first_consult}${ex}\n\n${consult.line.slice(cut + 2)}`);
  }
  else if (consult.how) md.push(consult.how);
  md.push('', '## ⑦ 면책', disc);
  if (assumptionsExpert.length) {
    md.push('', `## ${tree.report.confirm_appendix_title.replace('{n}', String(confirm.rest))}`);
    for (const g of assumptionGroups) md.push(`- ${g.line}`);
  }

  return {
    markdown: md.join('\n'),
    report: { conclusion, basis: basisRows, tables, basis_refs: basisList, actions, traps: trapsOut, consult_traps: consultTraps, key_trap_id: keyTrapId, assumptions, assumptions_top: assumptionsTop, assumptions_expert: assumptionsExpert, assumption_groups: assumptionGroups.map(g => ({ topic: g.name, count: g.items.length, line: g.line })), confirm_counts: confirm, review_points: review, consult, disclaimer: disc, asked_count: asked }
  };
}

/** 운영자 요약: ① 핵심 > 답변에 따라 발생 > 일반 안내. 분류·개수·동률 기준은 트리에 둔다. */
export function selectConsultTraps(tree, traps, keyTrapId) {
  const config = tree.report.consult_traps;
  const rank = t => t.id === keyTrapId ? 0 : config.general_ids.includes(t.id) ? 2 : 1;
  return [...traps].sort((a, b) => rank(a) - rank(b) || (tree.traps[a.id].priority ?? 99) - (tree.traps[b.id].priority ?? 99)).slice(0, config.max);
}
