// @ts-check
// 인터뷰 답을 기존 엔진 3개(R 감면, V 비교, D 체크리스트) 입력으로 바꾸고 호출한다(2.1~2.4절 엔진 필드 매핑).
// 판정·숫자는 엔진만 계산한다. 이 모듈은 입력을 만들고, 대체값을 썼으면 ⑤에 적을 행을 남긴다.
import { checkStartupTaxReduction } from '../tools/reduction.js';
import { simulateCorpConversion } from '../tools/conversion.js';
import { checkDevTaxIssues } from '../tools/devtax.js';
import { normalizeSido } from '../calc/region.js';
import { seoulToday, fiscalYearLabel } from '../dates.js';
import { REAL_SIDO, startIso } from './flow.js';

/** 지역 미정일 때 대표 지역 3곳(D-08) */
export const REP_REGIONS = [
  { key: 'overcrowded', label: '과밀억제권역(서울특별시 중구)', sido: '서울특별시', sigungu: '중구' },
  { key: 'metro_other', label: '수도권 그 밖(경기도 화성시, 인구감소지역 아님)', sido: '경기도', sigungu: '화성시', decline: 'no' },
  { key: 'non_metro', label: '수도권 외(부산광역시 중구)', sido: '부산광역시', sigungu: '중구' }
];
export const SALARY_LEVELS = [30000000, 40000000, 60000000];
export const COST_CASES = [6000000, 0];

const SERVICE_FROM_INDUSTRY = { software_dev_supply: 'software_dev', programming: 'programming', system_integration: 'system_integration', info_service: 'other_info_service' };

/**
 * @param {any} tree @param {any} state @param {any} p plan 결과(남은 질문 없음) @param {{rules:any, now:Date, consultEnabled?:boolean}} ctx
 */
export function runEngines(tree, state, p, ctx) {
  const v = p.vars;
  const ectx = { rules: ctx.rules, now: ctx.now, consultEnabled: ctx.consultEnabled };
  const topic = state.m;
  const visibleIds = new Set(p.visible.map((/** @type {any} */ x) => x.id));
  const droppedIds = new Set(p.dropped.map((/** @type {any} */ x) => x.id));
  /** @type {Array<{item:string, value:string, why:string, how:string, kind:string}>} */
  const rows = [];
  const D = tree.defaults, H = tree.check_methods;
  /** 대체값 기록. qid가 예산으로 빠졌으면 「묻지 못한 항목」, 답이 모름이면 「잘 모르겠어요」 */
  const note = (/** @type {string} */ qid, /** @type {string} */ title, /** @type {string} */ key, /** @type {string} */ how) => {
    const kind = droppedIds.has(qid) ? '묻지 못한 항목' : '잘 모르겠어요';
    rows.push({ item: `${title}(${kind})`, value: D[key].value, why: D[key].why, how: H[how], kind });
  };
  const answered = (/** @type {string} */ qid) => visibleIds.has(qid) && Object.prototype.hasOwnProperty.call(state.a, qid);
  const unknownOrDropped = (/** @type {string} */ qid, /** @type {string} */ field) => droppedIds.has(qid) || (answered(qid) && (state.a[qid][field] === null || state.a[qid][field] === 'unknown'));

  const today = seoulToday(ctx.now);
  const situation = v.situation || 'unknown';
  if (situation === 'unknown' && answered('G1')) note('G1', '사업 형태와 단계', 'situation', 'expert');

  // 시작일
  let startDate = startIso(v.start_date);
  if (visibleIds.has('G3')) {
    if (!startDate) {
      startDate = v.stage === 'run' ? `${today.slice(0, 4)}-01-01` : today;
      note('G3', '시작일', v.stage === 'run' ? 'start_date_run' : 'start_date_pre', 'expert');
    } else if (String(v.start_date).length === 7) {
      rows.push({ item: '시작일(월까지만 답함)', value: `${startDate}(${D.start_month.value})`, why: D.start_month.why, how: H.expert, kind: '가정' });
    }
  }
  const Y = v.stage === 'pre' && startDate ? Number(startDate.slice(0, 4)) : Number(today.slice(0, 4));
  // 법인 사업연도: 대화에서 말한 결산월(없으면 12월). 첫해(올해) 매출은 그 날짜가 속한 사업연도로 둔다.
  const fye = Number.isInteger(v.fiscal_year_end_month) && v.fiscal_year_end_month >= 1 && v.fiscal_year_end_month <= 12 ? v.fiscal_year_end_month : 12;
  const YC = fiscalYearLabel(v.stage === 'pre' && startDate ? startDate : today, fye);

  // ---------- R: 창업감면 ----------
  /** @type {any[]} */
  const R = [];
  const callR = topic === 'all' || topic === 'reduction';
  /** @type {string[]} */
  let entities = [];
  if (callR) {
    entities = ['pre_ind', 'run_ind'].includes(situation) ? ['individual'] : ['pre_corp', 'run_corp'].includes(situation) ? ['corporation'] : ['individual', 'corporation'];
    const NO = { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' };
    /** @type {any} */
    let excl = { ...NO };
    if (situation !== 'ind_to_corp') {
      const o = v.origin;
      if (o === 'unknown' || o === undefined) { excl = { succession: 'unknown', converted_from_sole_prop: 'unknown', reopened_same: 'unknown', expansion: 'unknown' }; if (visibleIds.has('G2')) note('G2', '시작 방식', 'origin', 'expert'); }
      else if (o === 'took_over') {
        const t = v.takeover_type;
        excl.succession = ['business', 'assets_gt30'].includes(t) ? 'yes' : t === 'assets_le30' ? 'no' : 'unknown';
        if (t === 'assets_le30') rows.push({ item: '자산 인수 비율 30% 이하(답한 값)', value: D.takeover_le30.value, why: D.takeover_le30.why, how: H.contract, kind: '가정' });
        else if (t === 'spinoff') rows.push({ item: '회사 사업 일부를 떼어 나온 창업(답한 값)', value: D.takeover_spinoff.value, why: D.takeover_spinoff.why, how: H.contract, kind: '가정' });
        else if (t !== 'business' && t !== 'assets_gt30') note('G2a', '넘겨받은 방식', 'takeover_type', 'contract');
      } else if (o === 'reopened') excl.reopened_same = 'yes';
      else if (o === 'expansion') excl.expansion = 'yes';
      else if (o === 'own_sole_prop') excl.converted_from_sole_prop = 'yes';
    } else {
      rows.push({ item: '지금 개인사업의 시작 방식', value: '새로 시작한 개인사업으로 계산', why: '개인사업을 시작할 때의 방식은 묻지 않았습니다.', how: H.expert, kind: '가정' });
    }
    // 나이·병역
    let age = typeof v.age === 'number' ? v.age : 41;
    if (visibleIds.has('A1') && typeof v.age !== 'number') note('A1', '대표 나이', 'age', 'expert');
    const mil = typeof v.military_months === 'number' ? v.military_months : 0;
    if (visibleIds.has('A1a') && typeof v.military_months !== 'number') note('A1a', '병역 기간', 'military_months', 'expert');
    // 업종
    let industry = v.industry && v.industry !== 'unknown' ? v.industry : 'other';
    if (visibleIds.has('A2') && industry === 'other' && v.industry !== 'other') note('A2', '주된 업종', 'industry', 'industry_code');
    // 동업·최대주주
    if (visibleIds.has('A3') && v.a3_corp_form && unknownOrDropped('A3', 'largest_shareholder')) note('A3', '최대주주 여부', 'largest_shareholder', 'contract');
    if (visibleIds.has('A3') && !v.a3_corp_form && unknownOrDropped('A3', 'co_business')) note('A3', '동업 여부', 'co_business', 'contract');
    if (visibleIds.has('A4')) {
      if (v.a4_type === 'decline' && unknownOrDropped('A4', 'decline_area')) note('A4', '인구감소지역 여부', 'decline_area', 'decline_list');
      if (v.a4_type === 'dong' && unknownOrDropped('A4', 'dong')) note('A4', '사업장 읍·면·동', 'dong', 'expert');
    }
    if (visibleIds.has('A4b') && unknownOrDropped('A4b', 'decline_area')) note('A4b', '인구감소지역 여부', 'decline_area', 'decline_list');
    if (visibleIds.has('A5') && (droppedIds.has('A5') || (typeof v.revenue_y1 !== 'number' && typeof v.revenue_y2 !== 'number'))) note('A5', '연도별 수입금액', 'revenue_y', 'expert');
    if (visibleIds.has('A3a') && unknownOrDropped('A3a', 'dilution_risk')) note('A3a', '지분이 줄어들 가능성', 'dilution_risk', 'contract');

    /** 연도별 매출 키: 개인은 달력연도, 법인은 사업연도 @param {number} y1 */
    const revenueFrom = y1 => {
      /** @type {any} */
      const o = {};
      if (typeof v.revenue_y1 === 'number') o[String(y1)] = v.revenue_y1;
      if (typeof v.revenue_y2 === 'number') o[String(y1 + 1)] = v.revenue_y2;
      return o;
    };

    // 지역
    const unset = !REAL_SIDO(v.sido);
    if (unset && visibleIds.has('G4')) rows.push({ item: `사업장 위치(${v.sido === 'undecided' ? '아직 정하지 않음' : '잘 모르겠어요'})`, value: D.sido.value, why: D.sido.why, how: H.expert, kind: '잘 모르겠어요' });
    const sidoN = unset ? null : normalizeSido(v.sido);
    /** @type {any} */
    // 서울은 모든 구가 과밀억제권역이라 구를 모르면 대표 구(중구)로 계산한다. 수도권 밖 시·도는 시·군·구 없이 수도권 외로 판정된다.
    const seoulNoGu = sidoN === '서울특별시' && !v.sigungu;
    const mainRegion = unset ? null : { key: 'answer', label: `${sidoN}${v.sigungu ? ` ${v.sigungu}` : ''}`, sido: sidoN, sigungu: sidoN === '세종특별자치시' ? (v.sigungu || '세종특별자치시') : seoulNoGu ? '중구' : (v.sigungu || ''), dong: v.dong || undefined, decline: v.decline_area };
    if (seoulNoGu) rows.push({ item: '사업장 구(답하지 않음)', value: '서울특별시 중구로 계산', why: '서울은 모든 구가 과밀억제권역이라 구에 따라 결과가 달라지지 않습니다.', how: H.expert, kind: '가정' });
    else if (!unset && (sidoN === '경기도' || sidoN === '인천광역시') && !v.sigungu) rows.push({ item: '사업장 시·군·구(잘 모르겠어요)', value: D.sigungu.value, why: D.sigungu.why, how: H.expert, kind: '잘 모르겠어요' });
    const regions = unset ? REP_REGIONS : [mainRegion];

    const argsFor = (/** @type {string} */ entity, /** @type {any} */ reg) => {
      /** @type {any} */
      const a = {
        entity_type: entity, startup_date: startDate || today, age_at_startup: age, sido: reg.sido, sigungu: reg.sigungu, industry,
        exclusion_answers: situation === 'ind_to_corp' && entity === 'corporation' ? { ...NO, converted_from_sole_prop: 'yes' } : excl
      };
      a.venture_confirmed = ({confirmed:'yes',planning:'planned',no:'no'})[v.venture_status] || 'unknown';
      if(v.venture_date) a.venture_confirm_date = startIso(v.venture_date);
      if (mil) a.military_service_months = mil;
      if (reg.dong) a.dong = reg.dong;
      if (reg.decline && reg.decline !== 'unknown') a.is_population_decline_area = reg.decline;
      if (entity === 'corporation') a.is_largest_shareholder = situation !== 'ind_to_corp' && ['yes', 'yes_solo', 'no'].includes(v.largest_shareholder) ? (v.largest_shareholder === 'no' ? 'no' : 'yes') : 'unknown';
      if (entity === 'individual' && answered('A3') && !v.a3_corp_form) {
        const m = { co_largest: 'yes', co_not_largest: 'no', unknown: 'unknown' };
        if (v.co_business in m) a.is_largest_profit_share = /** @type {any} */ (m)[v.co_business];
      } else if (entity === 'individual' && droppedIds.has('A3') && !v.a3_corp_form) a.is_largest_profit_share = 'unknown';
      if (entity === 'corporation' && fye !== 12) a.fiscal_year_end_month = fye;
      const revenueByYear = revenueFrom(entity === 'corporation' ? YC : Y);
      if (Object.keys(revenueByYear).length) a.revenue_by_year = revenueByYear;
      return a;
    };
    for (const e of entities) for (const reg of regions) {
      const args = argsFor(e, reg);
      R.push({ entity: e, region: { key: reg.key, label: reg.label }, main: reg === regions[0], args, out: checkStartupTaxReduction(args, ectx) });
    }
    // T-08: 등록 전이고 과밀억제권역이면 같은 조건에서 지역만 바꾼 결과(주 형태 하나만)
    if (!unset && v.stage === 'pre' && v.region_overcrowded) {
      for (const e of entities) for (const reg of REP_REGIONS.slice(1)) {
        const args = argsFor(e, reg);
        R.push({ entity: e, region: { key: reg.key, label: reg.label }, main: false, alt: true, args, out: checkStartupTaxReduction(args, ectx) });
      }
    }
  }
  const mainR = (/** @type {string} */ e) => R.find(x => x.entity === e && x.main);

  // ---------- V: 개인·법인 비교 ----------
  /** @type {any} */
  let V = null;
  /** @type {any} */
  let convR = null;
  const callV = (topic === 'all' && v.b_on) || topic === 'conversion';
  if (callV) {
    const profitKnown = typeof v.annual_profit === 'number';
    if (!profitKnown) note('B1', '1년 순이익', 'annual_profit', 'expert');
    const salaryKnown = typeof v.ceo_salary === 'number';
    if (!salaryKnown) note('B2', '대표 급여', 'ceo_salary', 'expert');
    if (typeof v.dependents !== 'number' && visibleIds.has('B2')) note('B2', '기본공제 인원', 'dependents', 'expert');
    const costKnown = typeof v.corp_extra_cost === 'number';
    if (!costKnown) note('B3', '법인 운영비', 'corp_extra_cost', 'expert');
    const modeKnown = v.retained_plan === 'retain' || v.retained_plan === 'dividend_all';
    if (!modeKnown) note('B3', '남은 이익 처리', 'retained_plan', 'expert');
    const salaries = salaryKnown ? [v.ceo_salary] : SALARY_LEVELS;
    // 본 계산 운영비는 입력값(모르면 600만원), 비교는 0원(입력이 0원이면 600만원)
    const costs = costKnown ? (v.corp_extra_cost > 0 ? [v.corp_extra_cost, 0] : [0, COST_CASES[0]]) : COST_CASES;
    const mode = modeKnown ? v.retained_plan : 'dividend_all';
    const alt = mode === 'retain' ? 'dividend_all' : 'retain';
    /** 감면율 경우 */
    /** @type {Array<{individual_rate:number, corp_rate:number, source:string}>} */
    let rateCases = [{ individual_rate: 0, corp_rate: 0, source: 'none' }];
    if (topic === 'conversion') {
      if (answered('B0')) {
        const r = v.current_reduction_rate;
        if (r === 'unknown') {
          convR = convReduction(v, ectx, today);
          if (!convR) note('B0', '지금 받는 감면율', 'current_reduction_rate', 'expert');
          else rows.push({ item: '지금 받는 감면율(잘 모르겠어요)', value: tree.report.conversion_rate.engine_value, why: D.current_reduction_rate.why, how: H.expert, kind: '잘 모르겠어요' });
          if (convR) {
            const opts = rateOptions(convR.out, Number(today.slice(0, 4)));
            rateCases = opts.map(x => ({ individual_rate: x, corp_rate: 0, source: 'engine_conv' }));
            rows.push({ item: tree.report.conversion_rate.industry_item, value: tree.report.conversion_rate.industry_value, why: tree.report.conversion_rate.industry_why, how: H.industry_code, kind: '가정' });
          } else rateCases = [{ individual_rate: 0, corp_rate: 0, source: 'user' }, { individual_rate: 0.5, corp_rate: 0, source: 'user' }];
        }
        else rateCases = [{ individual_rate: Number(r) / 100, corp_rate: 0, source: 'user' }];
      }
    } else {
      const ind = rateOptions(mainR('individual')?.out, Y);
      const corp = situation === 'ind_to_corp' || situation === 'run_ind' ? [0] : rateOptions(mainR('corporation')?.out, YC);
      if (ind.length === 1 && corp.length === 1) rateCases = [{ individual_rate: ind[0], corp_rate: corp[0], source: 'engine' }];
      else rateCases = [{ individual_rate: ind[0], corp_rate: corp[0], source: 'engine' }, { individual_rate: ind[ind.length - 1], corp_rate: corp[corp.length - 1], source: 'engine' }];
    }
    const dependents = typeof v.dependents === 'number' ? v.dependents : 1;
    const profit = profitKnown ? v.annual_profit : 0;
    /** @type {any[]} */
    const rowsV = [];
    const run = (/** @type {number} */ s, /** @type {number} */ c, /** @type {string} */ m, /** @type {number} */ ri) => {
      const rc = rateCases[ri];
      /** @type {any} */
      const args = { annual_profit: profit, ceo_salary: s, dependents_count: dependents, corp_extra_cost: c, retained_mode: m };
      if (rc.individual_rate || rc.corp_rate) args.reduction = { individual_rate: rc.individual_rate, corp_rate: rc.corp_rate };
      return { salary: s, cost: c, mode: m, rate_case: ri, rates: rc, primary: c === costs[0] && ri === 0 && m === mode, args, out: simulateCorpConversion(args, ectx) };
    };
    rateCases.forEach((_, ri) => { for (const s of salaries) for (const c of costs) rowsV.push(run(s, c, mode, ri)); });
    for (const s of salaries) rowsV.push(run(s, costs[0], alt, 0));
    V = { profitKnown, salaryKnown, costKnown, modeKnown, profit, salaries, costs, mode, alt, rateCases, rows: rowsV, year: Y };
  }

  // R 재호출: V의 과세표준·산출세액을 estimated_tax로(D-07)
  /** @type {any[]} */
  const Rex = [];
  if (callR && V && V.profitKnown && V.profit > 0) {
    const first = V.rows.find((/** @type {any} */ r) => r.primary && !r.out.error);
    const ri = mainR('individual');
    if (ri && first && first.out.result.individual.income_tax_before_reduction > 0) {
      const I = first.out.result.individual;
      const args = { ...ri.args, estimated_tax: { year: Y, tax_base: I.tax_base, computed_tax: I.income_tax_before_reduction } };
      Rex.push({ entity: 'individual', args, out: checkStartupTaxReduction(args, ectx) });
    }
    const rc = mainR('corporation');
    if (rc && situation !== 'ind_to_corp' && V.salaryKnown && first && first.out.result.corporation.corp_tax_before_reduction > 0) {
      const C = first.out.result.corporation;
      const args = { ...rc.args, estimated_tax: { year: YC, tax_base: C.corp_tax_base, computed_tax: C.corp_tax_before_reduction } };
      Rex.push({ entity: 'corporation', args, out: checkStartupTaxReduction(args, ectx) });
    } else if (rc && situation !== 'ind_to_corp' && !V.salaryKnown) {
      rows.push({ item: '법인 감면액 예시', value: '계산하지 않음', why: '대표 급여를 정하지 않으셔서 법인 과세표준을 하나로 정할 수 없습니다.', how: H.expert, kind: '가정' });
    }
  }

  // ---------- D: 개발자 체크리스트 ----------
  /** @type {any} */
  let Dout = null, Dargs = null;
  const callD = topic === 'all' || topic === 'devtax';
  if (callD) {
    if (!v.revenue_list.length) {
      if (visibleIds.has('G5')) rows.push({ item: '매출 유형(잘 모르겠어요 또는 없음)', value: D.revenue.value, why: D.revenue.why, how: H.contract, kind: '잘 모르겠어요' });
    }
    {
      const entity = PREFIX(situation) ? 'not_yet' : situation === 'run_ind' ? 'individual' : situation === 'run_corp' || situation === 'ind_to_corp' ? 'corporation' : 'not_yet';
      if (situation === 'ind_to_corp') rows.push({ item: '체크리스트 사업 형태', value: '법인 설립 뒤 기준', why: '개인사업을 법인으로 옮기는 중이라 설립 뒤 기준으로 보았습니다.', how: H.expert, kind: '가정' });
      const col = new Set();
      for (const r of v.revenue_list) { if (r === 'overseas_b2c_web_stripe') col.add('overseas_pg_settlement'); if (/appstore$/.test(r)) col.add('appstore_payout'); }
      // C1 「둘 다」는 외국환은행 원화 수령과 해외 결제대행사 정산을 함께 넣는다.
      if (v.b2b_collection === 'both') { col.add('fx_bank_krw'); col.add('overseas_pg_settlement'); }
      else if (v.b2b_collection && v.b2b_collection !== 'unknown') col.add(v.b2b_collection);
      else if (visibleIds.has('C1')) note('C1', '해외 대금 받는 방식', 'b2b_collection', 'contract');
      /** @type {any} */
      const a = { entity_type: entity, revenue_types: v.revenue_list };
      if (col.size) a.collection_methods = [...col];
      if (v.customer_kr_pe) { a.customer_has_kr_pe = v.customer_kr_pe; if (v.customer_kr_pe === 'unknown') note('C1', '고객사의 한국 사업장', 'customer_kr_pe', 'contract'); }
      else if (droppedIds.has('C1')) note('C1', '고객사의 한국 사업장', 'customer_kr_pe', 'contract');
      if (topic === 'devtax') {
        if (v.service_category) { a.service_category = v.service_category === 'unknown' ? 'other' : v.service_category; if (v.service_category === 'unknown') note('C1b', '해외 공급 용역 종류', 'service_category', 'contract'); }
        else if (droppedIds.has('C1b')) note('C1b', '해외 공급 용역 종류', 'service_category', 'contract');
      }
      else if (v.industry) a.service_category = /** @type {any} */ (SERVICE_FROM_INDUSTRY)[v.industry] || 'other';
      if (answered('C2')) {
        const outs = v.outsource_list.filter((/** @type {string} */ x) => x !== 'unknown');
        if (outs.length) a.outsourcing_types = outs.includes('none') && outs.length > 1 ? outs.filter((/** @type {string} */ x) => x !== 'none') : outs;
        if (v.outsource_list.includes('unknown') && !outs.filter((/** @type {string} */ x) => x !== 'none').length) note('C2', '외주 상대', 'outsource', 'contract');
      } else if (visibleIds.has('C2')) note('C2', '외주 상대', 'outsource', 'contract');
      if (answered('C2a') ? v.withholding_done === 'unknown' : droppedIds.has('C2a')) note('C2a', '원천징수 신고·납부', 'withholding_done', 'contract');
      if (answered('C3')) {
        // 모름은 엔진에 no로 넘기고 ⑤에만 확인 필요로 적는다(없는 계획을 있는 것처럼 체크리스트에 넣지 않는다).
        a.has_rnd_team = v.rnd === 'unknown' ? 'no' : v.rnd;
        if (v.rnd === 'unknown') note('C3', '연구 조직', 'rnd', 'expert');
        if (v.stock_option) { a.stock_option_plan = v.stock_option === 'unknown' ? 'no' : v.stock_option === 'granted' ? 'yes' : v.stock_option; if (v.stock_option === 'unknown') note('C3', '스톡옵션 계획', 'stock_option', 'expert'); }
      } else if (visibleIds.has('C3')) {
        rows.push({ item: '연구 조직·스톡옵션 계획(묻지 못한 항목)', value: '체크리스트에 넣지 않음', why: '연구·인력개발비 세액공제와 스톡옵션 비과세는 요건과 신청이 필요합니다.', how: H.expert, kind: '묻지 못한 항목' });
      }
      a.is_venture = v.venture_status==='confirmed'?'yes':v.venture_status==='no'?'no':'unknown';
      for(const [from,to] of Object.entries({ovs_place:'overseas_outsource_place',ovs_deliverable:'overseas_outsource_nature',ovs_country:'overseas_outsource_country',pg_currency:'pg_currency',pg_payer:'pg_payer'})) if(v[from]!=null) a[to]=v[from];
      for(const [qid,fields] of Object.entries({A6:['venture_status','venture_date'],C1c:['pg_currency','pg_payer'],C2b:['ovs_place','ovs_deliverable'],C2c:['ovs_country']})) if(droppedIds.has(qid) || (answered(qid) && (qid==='A6' ? ['venture_status'] : fields).some(f=>v[f]==null||v[f]==='unknown'))) { const kind=droppedIds.has(qid)?'묻지 못한 항목':'잘 모르겠어요'; const dk={A6:'venture_status',C1c:'pg_settlement',C2b:'ovs_work',C2c:'ovs_country'}[qid]; rows.push({item:`${tree.question_titles[qid]}(${kind})`,value:D[dk].value,why:D[dk].why,how:qid==='A6'?H.venture:H.contract,kind}); }
      Dargs = a;
      Dout = checkDevTaxIssues(a, ectx, { allowEmptyRevenue: true });
    }
  }
  const ageUnknown = callR && visibleIds.has('A1') && typeof v.age !== 'number';
  return { R, Rex, V, convR, D: Dout ? { args: Dargs, out: Dout } : null, rows, year: Y, corpYear: YC, fiscalEnd: fye, startDate, situation, entities, ageUnknown };
}

/**
 * 법인전환 주제에서 지금 개인사업 감면율을 엔진으로 판정한다(개업일·지역을 알 때만). 업종은 묻지 않으므로 목록 밖 업종으로 넘기고, 진단서에는 「업종이 감면 대상이라는 가정」을 적는다.
 * @param {any} v @param {any} ectx @param {string} today
 */
function convReduction(v, ectx, today) {
  const st = startIso(v.start_date);
  if (!st || !REAL_SIDO(v.sido)) return null;
  const sido = normalizeSido(v.sido);
  if ((sido === '경기도' || sido === '인천광역시') && !v.sigungu) return null;
  /** @type {any} */
  const args = { entity_type: 'individual', startup_date: st, age_at_startup: typeof v.age === 'number' ? v.age : 41, sido, sigungu: sido === '세종특별자치시' ? (v.sigungu || '세종특별자치시') : sido === '서울특별시' && !v.sigungu ? '중구' : (v.sigungu || ''), industry: 'other', exclusion_answers: { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' } };
  if (typeof v.military_months === 'number' && v.military_months) args.military_service_months = v.military_months;
  void today;
  return { args, out: checkStartupTaxReduction(args, ectx) };
}

/** @param {string} s */
const PREFIX = s => s.startsWith('pre_');

/**
 * R 결과에서 Y년 감면율 경우(보수적 값이 먼저).
 * @param {any} out @param {number} Y @returns {number[]}
 */
export function rateOptions(out, Y) {
  if (!out || out.error || ['likely_not_eligible', 'not_eligible'].includes(out.verdict)) return [0];
  const res = out.result;
  const pick = (/** @type {any[]} */ years) => {
    const e = (years || []).find(y => y.year === String(Y));
    if (!e) return { lo: 0, hi: 0 };
    return { lo: e.rate ?? 0, hi: e.conditional ? (e.rate_if_revenue_at_most ?? e.rate ?? 0) : (e.rate ?? 0) };
  };
  if (res.scenarios) {
    const ps = res.scenarios.map((/** @type {any} */ s) => pick(s.years));
    const lo = Math.min(...ps.map((/** @type {any} */ x) => x.lo)), hi = Math.min(...ps.map((/** @type {any} */ x) => x.hi));
    return lo === hi ? [lo] : [lo, hi];
  }
  if (!res.years) return [0];
  const x = pick(res.years);
  return x.lo === x.hi ? [x.lo] : [x.lo, x.hi];
}
