import { ventureAlternative } from './venture.js';
// @ts-check
// 1번 도구 check_startup_tax_reduction: 조세특례제한법 제6조 창업중소기업 세액감면 판정.
import { schema, validate } from '../schema.js';
import { table, val, basisRef } from '../rules.js';
import { parseDate, iso, addDays, addYears, addMonths, ageAt, daysInclusive, won, seoulToday, validNow, isBadNow } from '../dates.js';
import { classifyRegion, normalizeSido, REGION_LABELS } from '../calc/region.js';
import { incomeTax, individualMinTax } from '../calc/income-tax.js';
import { corpTax, reduceWithMinTax } from '../calc/corp-tax.js';
import { buildOutput, buildError } from '../output.js';

const yn = { type: 'string', enum: ['yes', 'no', 'unknown'] };
const ymd = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'YYYY-MM-DD' };
const INDUSTRIES = ['software_dev_supply', 'programming', 'system_integration', 'info_service', 'other_info_comm', 'game_dev_supply', 'management_consulting', 'education_service', 'mail_order', 'engineering_rnd', 'news_provision', 'video_room', 'crypto_trading_brokerage', 'excluded_professional', 'other'];
const EXCLUSION_KEYS = ['succession', 'converted_from_sole_prop', 'reopened_same', 'expansion'];

export const reductionSchema = schema({
  entity_type: { type: 'string', enum: ['individual', 'corporation'], description: '개인사업자 또는 법인' },
  startup_date: { ...ymd, description: '창업일(YYYY-MM-DD). 개인은 사업 개시일, 법인은 설립등기일로 가정합니다.' },
  age_at_startup: { type: 'integer', minimum: 0, description: '창업 당시 만 나이. birth_date가 있으면 생략할 수 있습니다.' },
  birth_date: { ...ymd, description: '생년월일. 로컬 계산에만 쓰고 출력에 되돌려 쓰지 않습니다.' },
  military_service_months: { type: 'integer', minimum: 0, description: '병역 이행 개월 수. 72개월까지만 반영합니다.' },
  is_largest_shareholder: { ...yn, description: '법인일 때 필수. 대표가 지배주주등으로서 최대주주(최대출자자)인지' },
  is_largest_profit_share: { ...yn, description: '개인 공동사업장일 때 대표가 손익분배비율 최대 사업자인지' },
  sido: { type: 'string', maxLength: 40, description: '사업장 소재지 시·도' },
  sigungu: { type: 'string', maxLength: 40, description: '사업장 소재지 시·군·구' },
  dong: { type: 'string', maxLength: 40, description: '읍·면·동. 인천 서구, 남양주 판정에 씁니다.' },
  is_population_decline_area: { ...yn, description: '사업장이 인구감소지역인지(수도권 과밀억제권역 밖일 때. 목록은 도구에 없어 이용자 응답을 씁니다)' },
  industry: { type: 'string', enum: INDUSTRIES, description: '주된 업종 코드' },
  is_sme: { ...yn, description: '중소기업 해당 여부(기본 unknown)' },
  revenue_by_year: { type: 'object', additionalProperties: { type: 'number', minimum: 0 }, description: '과세연도별 수입금액(원). 예: {"2026": 90000000}' },
  first_income_year: { type: 'integer', minimum: 2000, maximum: 2100, description: '처음 소득이 발생한 과세연도' },
  fiscal_year_end_month: { type: 'integer', minimum: 1, maximum: 12, description: '법인 사업연도 종료월(기본 12)' },
  exclusion_answers: {
    type: 'object',
    description: '제6조제10항 창업 제외 사유 4문항. succession: 합병·분할·현물출자·사업양수로 사업 승계, converted_from_sole_prop: 개인사업을 법인으로 전환, reopened_same: 폐업 후 같은 종류 사업 재개, expansion: 기존 사업 확장·업종 추가',
    properties: Object.fromEntries(EXCLUSION_KEYS.map(k => [k, yn])),
    required: EXCLUSION_KEYS,
    additionalProperties: false
  },
  venture_confirm_date: { type: 'string', pattern: '^\\d{4}-\\d{2}(-\\d{2})?$' },
  venture_confirmed: { type: 'string', enum: ['yes', 'no', 'unknown', 'planned'], description: '벤처기업 확인 여부(제6조제2항 안내용)' },
  estimated_tax: {
    type: 'object',
    description: '감면액·최저한세 예시 계산용. 예: {"year":2026,"tax_base":100000000,"computed_tax":10000000}',
    properties: {
      year: { type: 'integer', minimum: 2000, maximum: 2100 },
      tax_base: { type: 'number', minimum: 0 },
      computed_tax: { type: 'number', minimum: 0 }
    },
    required: ['year', 'computed_tax'],
    additionalProperties: false
  }
}, ['entity_type', 'startup_date', 'sido', 'sigungu', 'industry', 'exclusion_answers']);

/** @param {number} r */
const pct = r => `${Math.round(r * 1000) / 10}%`;

/**
 * 과세연도 라벨. 개인은 달력연도, 법인은 사업연도 종료일이 속한 연도.
 * @param {Date} d @param {number} fye
 */
const fyLabel = (d, fye) => d.getUTCFullYear() + (d.getUTCMonth() + 1 > fye ? 1 : 0);

/**
 * 감면기간 계산(제6조①).
 * @param {{entity:string, start:Date, fye:number, firstIncomeYear?:number}} a
 */
function computePeriod({ entity, start, fye, firstIncomeYear }) {
  const f = entity === 'corporation' ? fye : 12;
  const first = fyLabel(start, f);
  const assumptions = [];
  let startLabel = firstIncomeYear ?? first;
  if (firstIncomeYear === undefined) assumptions.push(`첫 소득이 발생한 과세연도를 창업연도(${first})로 가정했습니다.`);
  const incl = fyLabel(addDays(addYears(start, 5), -1), f); // 5년이 되는 날을 개시일 당일 포함해 센 경우
  const excl = fyLabel(addYears(start, 5), f); // 개시일 다음 날부터 센 경우
  const caps = [...new Set([incl, excl])];
  let needsReview = false;
  /** @type {number[]} */
  let candidates;
  if (startLabel < Math.min(...caps)) candidates = [startLabel];
  else if (caps.length === 1) candidates = [Math.min(startLabel, caps[0])];
  else { candidates = caps.map(c => Math.min(startLabel, c)); candidates = [...new Set(candidates)]; needsReview = candidates.length > 1; }
  const mk = (/** @type {number} */ s) => ({ start: String(s), end: String(s + 4), years: [0, 1, 2, 3, 4].map(i => String(s + i)) });
  return { ...mk(candidates[0]), candidates: candidates.map(mk), needsReview, assumptions, firstFy: first };
}

/**
 * 청년 판정(시행령 제5조①).
 * @param {{rules:any, a:any, start:Date}} p
 */
function judgeYouth({ rules, a, start }) {
  const min = val(rules, 'youth_age_min'), max = val(rules, 'youth_age_max'), cap = val(rules, 'military_cap_months');
  const warnings = [], unverified = [], assumptions = [];
  let review = false;
  const months = Math.min(a.military_service_months || 0, cap);
  if ((a.military_service_months || 0) > cap) warnings.push(`병역 이행 기간은 ${cap}개월(6년)까지만 반영했습니다.`);
  let age, adjusted, ambiguous = false;
  if (a.birth_date) {
    const birth = /** @type {Date} */ (parseDate(a.birth_date));
    age = ageAt(birth, start);
    adjusted = ageAt(addMonths(birth, months), start);
  } else {
    age = a.age_at_startup;
    adjusted = age - Math.floor(months / 12);
    if (months % 12 !== 0) {
      const lo = age - Math.ceil(months / 12);
      const ok = (/** @type {number} */ x) => x <= max;
      if (ok(adjusted) !== ok(lo)) ambiguous = true;
    }
  }
  /** 나이 요건 후보: 생일을 몰라 갈리면 충족·미충족 두 경우 */
  /** @type {boolean[]} */
  let ageOpts;
  if (age < min) {
    ageOpts = [false];
    warnings.push(`창업 당시 만 ${min}세 미만이면 청년 요건을 충족하지 못합니다. 나이 입력을 확인해 주세요.`);
    unverified.push('창업 당시 나이가 15세 미만인 경우의 처리');
  } else if (ambiguous) {
    ageOpts = [true, false];
    review = true;
    warnings.push('병역 기간이 12개월의 배수가 아니어서 생일에 따라 병역 차감 후 만 나이가 달라지고, 그에 따라 청년 여부가 갈립니다. 청년과 비청년 두 결과를 모두 돌려주며, birth_date를 입력하면 하나로 정해집니다.');
  } else {
    ageOpts = [adjusted <= max];
  }
  /** @type {Set<boolean>} */
  const set = new Set();
  for (const ok of ageOpts) {
    if (!ok) { set.add(false); continue; }
    if (a.entity_type === 'corporation') {
      if (a.is_largest_shareholder === 'yes') set.add(true);
      else if (a.is_largest_shareholder === 'no') {
        set.add(false);
        warnings.push('법인은 대표가 지배주주등으로서 최대주주(최대출자자)여야 청년창업중소기업입니다. 이 요건을 충족하지 못해 일반 창업중소기업 기준으로 계산했습니다.');
      } else { set.add(true); set.add(false); review = true; warnings.push('대표가 최대주주인지 응답이 없어 청년과 비청년 두 결과를 모두 돌려줍니다.'); }
    } else if (a.is_largest_profit_share === 'no') {
      set.add(false); review = true;
      warnings.push('공동사업장은 손익분배비율이 가장 큰 사업자를 대표자로 봅니다. 본인이 최대가 아니면 대표자 기준으로 다시 판정해야 합니다.');
    } else {
      set.add(true);
      if (a.is_largest_profit_share === 'unknown') { review = true; warnings.push('공동사업장이면 손익분배비율이 가장 큰 사업자가 대표자인지 확인해야 합니다.'); }
    }
  }
  if (a.entity_type === 'individual' && a.is_largest_profit_share !== undefined) {
    warnings.push('손익분배비율이 가장 큰 사업자가 둘 이상이면 그 모두가 청년 요건을 충족해야 합니다(시행령 제5조제1항).');
  }
  const options = [true, false].filter(x => set.has(x));
  const ageOk = ageOpts.includes(true);
  return { age, adjusted, months, options, review, warnings, unverified, assumptions, ageOk };
}

/**
 * 비율표 조회.
 * @param {any[]} rows @param {string} period @param {string} region @param {boolean|null} youth
 */
function lookup(rows, period, region, youth) {
  const r = rows.find(x => x.period === period && x.regions.includes(region) && (youth === null || x.youth === youth));
  return r ? { rate: r.rate, source: r.source } : { rate: null, source: null };
}

/** 제6조⑥의 1년 미만 사업연도 연환산(법인 첫 사업연도). */
function annualize(startDate, fye, revenue) {
  const end = new Date(Date.UTC(startDate.getUTCFullYear() + (startDate.getUTCMonth() + 1 > fye ? 1 : 0), fye, 0));
  // 실제 기간이 1년 미만인지는 달력 월 수가 아니라 일수로 본다(설립일부터 1년 뒤 전날까지 가지 못하면 1년 미만).
  if (addDays(addYears(startDate, 1), -1) <= end) return null;
  const days = daysInclusive(startDate, end);
  const months = (end.getUTCFullYear() - startDate.getUTCFullYear()) * 12 + (end.getUTCMonth() - startDate.getUTCMonth()) + 1;
  return { days, months, by_days: Math.round(revenue * 365 / days), by_months: Math.round(revenue * 12 / months) };
}

/**
 * @param {any} args
 * @param {{rules:any, now?:Date, consultEnabled?:boolean}} ctx
 */
export function checkStartupTaxReduction(args, ctx) {
  const { rules } = ctx;
  const TOOL = 'check_startup_tax_reduction';
  const errors = validate(args, reductionSchema);
  const start = parseDate(args?.startup_date);
  if (args?.startup_date && !start) errors.push('입력.startup_date: 실제 존재하는 날짜(YYYY-MM-DD)여야 합니다.');
  if(args?.venture_confirm_date) {
    const vd = args.venture_confirm_date.length===7 ? args.venture_confirm_date+'-01' : args.venture_confirm_date;
    if(!parseDate(vd) || vd>seoulToday(ctx.now) || (start && vd<args.startup_date)) errors.push('벤처기업 확인일은 실제로 존재하는 날짜여야 하며, 창업일 이후부터 오늘까지의 날짜만 입력할 수 있습니다.');
  }
  if (args?.birth_date && !parseDate(args.birth_date)) errors.push('입력.birth_date: 실제 존재하는 날짜(YYYY-MM-DD)여야 합니다.');
  if (args?.age_at_startup === undefined && !args?.birth_date) errors.push('입력.age_at_startup: 만 나이 또는 birth_date 중 하나가 필요합니다.');
  if (args?.entity_type === 'corporation' && args?.is_largest_shareholder === undefined) errors.push('입력.is_largest_shareholder: 법인은 대표가 최대주주인지(yes, no, unknown) 필요합니다.');
  for (const k of Object.keys(args?.revenue_by_year || {})) if (!/^\d{4}$/.test(k)) errors.push(`입력.revenue_by_year.${k}: 키는 4자리 연도여야 합니다.`);
  if (args?.sido && !normalizeSido(args.sido)) errors.push(`입력.sido: 17개 광역 시·도의 정식 이름이나 약칭(예: 서울특별시, 서울, 경기도, 경기)이어야 합니다. 받은 값은 알 수 없는 시·도입니다.`);
  if (start && args?.first_income_year !== undefined) {
    const fy = args.entity_type === 'corporation' ? (args.fiscal_year_end_month || 12) : 12;
    const startFy = fyLabel(start, fy);
    if (args.first_income_year < startFy) errors.push(`입력.first_income_year: 창업 과세연도(${startFy})보다 이를 수 없습니다.`);
  }
  if (errors.length) return buildError(TOOL, rules, errors);

  const a = args;
  const now = validNow(ctx.now);
  const todayIso = seoulToday(now);
  const assumptions = [], warnings = [], unverified = [], nextQ = [];
  let needsReview = false;
  const echo = { ...a }; delete echo.birth_date;
  const basis = [['B-TLCA6', '제6조제1항'], 'B-TLCA-D5', 'B-TLCA132'];
  const out = (/** @type {any} */ o) => {
    const va = ventureAlternative(a, now, o.result?.years || o.result?.scenarios?.[0]?.years || []);
    o.result.venture_alternative = va;
    unverified.push(...va.unverified); assumptions.push(...va.assumptions);
    if (a.venture_confirm_date?.length === 7) assumptions.push('벤처기업 확인일을 해당 월 1일로 가정했습니다.');
    if (va.available === 'no') warnings.push('이 경우에는 벤처확인 감면(제6조②)이 해당하지 않습니다.');
    if (va.available === 'conditional' && ['unknown','planned',undefined].includes(a.venture_confirmed)) nextQ.push(`벤처기업 확인을 ${va.deadline}까지 받을 수 있나요?`);
    return buildOutput({
    tool: TOOL, rules, inputs: echo, trigger_id: 'DEV-MCP-REDUCTION', consult_enabled: ctx.consultEnabled, now, now_replaced: isBadNow(ctx.now),
    ...o,
    assumptions, unverified, next_questions: nextQ, basis: [...(o.basis || basis), 'B-TLCA6-2','B-TLCAD5-4','B-TLCA132-4'],
    warnings: [...warnings, ...(o.warnings || [])]
  }); };
  unverified.push('중소기업 세부 요건은 판정하지 않았습니다.', '창업일의 법정 기준(사업자등록일, 개시일, 설립등기일)', '조특법 시행령 제5조의 2026-12-03·2027-01-01 시행예정 개정 반영 여부');
  assumptions.push(a.entity_type === 'individual' ? '창업일을 사업 개시일로 보았습니다.' : '창업일을 법인 설립등기일로 보았습니다.');
  if (a.startup_date > todayIso) assumptions.push('창업일이 오늘 이후라 창업 예정 기준으로 추정했습니다.');

  // 2) 창업 시점 범위
  if (a.startup_date > val(rules, 'startup_last_date')) {
    return out({ verdict: 'not_eligible', summary: '제6조제1항의 창업 기한(2027-12-31) 이후 창업이라 이 감면 대상이 아닙니다.', result: { reason: '제6조제1항 창업 기한(2027-12-31) 이후입니다.' }, basis: [['B-TLCA6', '제6조제1항']] });
  }
  const periodKey = a.startup_date >= val(rules, 'new_scheme_start_date') ? 'post2026' : 'pre2026';

  // 3) 창업 제외 사유
  const ex = a.exclusion_answers;
  const exLabels = { succession: '사업 승계(제6조제10항제1호)', converted_from_sole_prop: '개인사업의 법인 전환(제6조제10항제2호)', reopened_same: '폐업 후 같은 종류 사업 재개(제6조제10항제3호)', expansion: '기존 사업 확장·업종 추가(제6조제10항제4호)' };
  const hit = EXCLUSION_KEYS.filter(k => ex[k] === 'yes');
  if (hit.length) {
    return out({
      verdict: 'likely_not_eligible',
      summary: `창업으로 보지 않는 사유(${hit.map(k => exLabels[k]).join(', ')})에 해당해 감면 대상이 아닐 가능성이 높습니다. 예외 요건이 있으므로 상담을 권합니다.`,
      result: { exclusion_hits: hit.map(k => ({ key: k, label: exLabels[k] })), note: '비율 계산은 생략했습니다.' },
      warnings: ['제6조제10항의 창업 제외 사유에는 예외 요건이 있어 개별 확인이 필요합니다.'],
      basis: [['B-TLCA6', '제6조제10항']]
    });
  }
  if (EXCLUSION_KEYS.some(k => ex[k] === 'unknown')) {
    needsReview = true;
    warnings.push('창업 제외 사유(제6조제10항) 중 응답하지 않은 항목이 있어 확인이 필요합니다.');
    nextQ.push('합병·분할·현물출자·사업양수, 개인사업의 법인 전환, 폐업 후 재개, 사업 확장에 해당하는 사항이 있나요?');
  }

  // 4) 업종
  const ind = a.industry;
  const excludedInd = { news_provision: '뉴스제공업(제6조제3항제8호나목)', video_room: '비디오물 감상실 운영업(제6조제3항제8호가목)', crypto_trading_brokerage: '가상자산 매매 및 중개업(제6조제3항제8호다목)', excluded_professional: '변호사업·변리사업·법무사업·공인회계사업·세무사업·수의업·행정사 사무소·건축사 사무소(제6조제3항제10호)' };
  if (excludedInd[ind]) {
    return out({ verdict: 'not_eligible', summary: `${excludedInd[ind]}은 창업중소기업 감면 대상 업종에서 제외됩니다.`, result: { industry: ind, reason: excludedInd[ind] }, basis: [['B-TLCA6', '제6조제3항']] });
  }
  if (ind === 'other' || ind === 'other_info_comm') {
    needsReview = true;
    warnings.push(ind === 'other' ? '업종이 목록에 없어 감면 대상 업종인지 판정하지 않았습니다.' : '정보통신업 중 세부 업종이 제외 업종(비디오물 감상실, 뉴스제공업, 가상자산 매매·중개업)에 해당하는지 확인해야 합니다.');
    nextQ.push('주된 업종의 한국표준산업분류 세세분류는 무엇인가요?');
  }

  // 새 업종 3개(원문: 제6조제3항 각 호). 원문 열거만으로 대상 여부를 정할 수 없으면 확인 필요로 둔다.
  if (ind === 'education_service') {
    needsReview = true;
    warnings.push('교육 서비스업은 조특법 제6조제3항제15호가 직업기술 분야 학원과 직업능력개발훈련시설(훈련이 주된 사업인 경우)만 열거하고 있어, 그 밖의 교육은 감면 대상 업종인지 판정하지 않았습니다.');
    nextQ.push('운영하는 교육이 직업기술 분야 학원 또는 직업능력개발훈련시설에 해당하나요?');
  } else if (ind === 'game_dev_supply') {
    assumptions.push('게임 개발·공급업을 정보통신업(제6조제3항제8호)으로 보고 계산했습니다.');
  } else if (ind === 'management_consulting') {
    assumptions.push('경영 컨설팅을 전문, 과학 및 기술 서비스업(제6조제3항제10호)으로 보고 계산했습니다. 변호사업·변리사업·법무사업·공인회계사업·세무사업·수의업 등 같은 호 단서의 제외 업종이 아닌 것으로 보았습니다.');
  }

  // 5) 중소기업 여부
  const sme = a.is_sme || 'unknown';
  if (sme === 'no') {
    return out({ verdict: 'not_eligible', summary: '중소기업이 아니면 창업중소기업 세액감면 대상이 아닙니다.', result: { reason: '중소기업 아님(이용자 응답)' }, basis: [['B-TLCA6', '제6조제1항']] });
  }
  if (sme === 'unknown') { warnings.push('중소기업 해당 여부 응답이 없습니다. 중소기업이 아니면 감면 대상이 아닙니다.'); needsReview = true; nextQ.push('중소기업 해당 여부를 확인하셨나요?'); }
  else assumptions.push('중소기업 요건은 이용자 응답(yes)을 따랐습니다.');

  // 7) 지역
  const region = classifyRegion(rules, { sido: a.sido, sigungu: a.sigungu, dong: a.dong, decline: a.is_population_decline_area });
  const rows1 = table(rules, 'reduction_rate_rows').paragraph1;
  const rows6 = table(rules, 'reduction_rate_rows').paragraph6;
  basis.push('B-MPA-A1', 'B-TLCA2');

  // 11) 감면기간
  const fye = a.fiscal_year_end_month || 12;
  const period = computePeriod({ entity: a.entity_type, start: /** @type {Date} */ (start), fye, firstIncomeYear: a.first_income_year });
  assumptions.push(...period.assumptions);
  if (period.needsReview) {
    needsReview = true;
    warnings.push('사업 개시일부터 5년이 되는 날의 계산(개시일 당일 포함 여부)에 따라 시작 과세연도가 두 가지로 나옵니다. period.candidates를 확인하세요.');
  }

  // 6) 청년
  const youth = judgeYouth({ rules, a, start: /** @type {Date} */ (start) });
  warnings.push(...youth.warnings); unverified.push(...youth.unverified); assumptions.push(...youth.assumptions);
  if (youth.review) needsReview = true;

  if (region.status !== 'ok') {
    needsReview = true;
    const tableOut = rows1.map((/** @type {any} */ r) => ({ period: r.period, youth: r.youth, regions: r.regions.map((/** @type {string} */ x) => REGION_LABELS[x]), rate: r.rate, rate_source: r.source }));
    warnings.push(region.reason || '소재지를 판정하지 못했습니다.');
    if (region.question) nextQ.push(region.question);
    return out({
      verdict: 'needs_review',
      summary: `${region.reason} 소재지를 확정하지 못해 지역별 비율표를 돌려줍니다.`,
      result: { region: { status: region.status, reason: region.reason }, youth: { is_youth: youth.options.length === 1 ? youth.options[0] : null, age_at_startup: youth.age, military_deduction_months: youth.months, adjusted_age: youth.adjusted }, rate_table_paragraph1: tableOut.filter((/** @type {any} */ r) => r.period === periodKey), period: { start: period.start, end: period.end, years: period.years, candidates: period.candidates } }
    });
  }
  assumptions.push(...region.assumptions); unverified.push(...region.unverified);
  if (region.classes.length > 1) needsReview = true;
  if (region.classes.includes('METRO_OTHER') || region.classes.includes('METRO_DECLINE')) nextQ.push('사업장이 수도권 인구감소지역인가요? (행정안전부 고시 목록 기준)');

  const limit = val(rules, 'small_revenue_limit');
  const cap = val(rules, 'reduction_cap');

  /** 시나리오 하나(청년 여부 × 지역 분류)를 평가한다. */
  const evaluate = (/** @type {boolean} */ isYouth, /** @type {string} */ cls) => {
    const p1 = lookup(rows1, periodKey, cls, isYouth);
    const p6 = isYouth ? { rate: null, source: null } : lookup(rows6, periodKey, cls, null);
    const sc = { needs: false, notes: /** @type {string[]} */ ([]) };
    const years = period.years.map(y => {
      const base = { year: y, rate: p1.rate ?? 0, rate_source: p1.source, conditional: false };
      if (isYouth || p6.rate === null) return base;
      const rev = a.revenue_by_year?.[y];
      if (rev === undefined) {
        if (p6.rate > (p1.rate ?? 0)) return { ...base, conditional: true, if_revenue_at_most: limit, rate_if_revenue_at_most: p6.rate, rate_source_if_revenue_at_most: p6.source, note: `수입금액이 ${won(limit)}원 이하이면 ${pct(p6.rate)}(${p6.source}), 넘으면 ${pct(p1.rate ?? 0)}` };
        return base;
      }
      let judged = rev;
      /** @type {any} */ let ann = null;
      if (a.entity_type === 'corporation' && y === String(period.firstFy)) {
        const z = annualize(/** @type {Date} */ (start), fye, rev);
        if (z) {
          ann = { by_days: z.by_days, by_months: z.by_months, days: z.days, months: z.months };
          const inD = z.by_days <= limit, inM = z.by_months <= limit;
          if (inD !== inM) { sc.needs = true; sc.notes.push(`${y}년 수입금액의 연환산 방식(일수 또는 월수)에 따라 기준(${won(limit)}원) 판정이 갈립니다.`); return { ...base, conditional: true, annualized_revenue: ann, if_revenue_at_most: limit, rate_if_revenue_at_most: p6.rate, rate_source_if_revenue_at_most: p6.source, note: '연환산 방식에 따라 제6조제6항 적용 여부가 갈려 확인이 필요합니다.' }; }
          judged = inD ? Math.min(z.by_days, z.by_months) : Math.max(z.by_days, z.by_months);
        }
      }
      const small = judged <= limit;
      const six = small && p6.rate > (p1.rate ?? 0);
      return {
        ...base, ...(ann ? { annualized_revenue: ann } : {}), revenue: rev,
        rate: six ? p6.rate : small ? Math.max(p6.rate, p1.rate ?? 0) : (p1.rate ?? 0),
        rate_source: six ? p6.source : small && p6.rate > 0 && (p1.rate ?? 0) <= p6.rate ? p6.source : p1.source,
        small_revenue_special: small
      };
    });
    // 예시 연도 감면액
    /** @type {any} */ let example = null;
    if (a.estimated_tax) {
      const e = a.estimated_tax;
      const ye = years.find(x => x.year === String(e.year));
      const rate = ye ? ye.rate : 0;
      const note = ye ? undefined : `예시 연도(${e.year})는 감면기간(${period.start}~${period.end}) 밖이라 감면율 0%로 계산했습니다.`;
      if (!ye) sc.notes.push(`감면기간 밖 연도: ${note}`);
      let before, minTax, afterMin, exempt = rate >= 1;
      if (a.entity_type === 'corporation') {
        if (e.tax_base === undefined) { /* 과세표준 없으면 최저한세 계산 불가 */ }
        const r = reduceWithMinTax(rules, e.tax_base ?? 0, e.computed_tax, rate);
        before = r.before; minTax = e.tax_base === undefined && !exempt ? null : r.minTax; afterMin = e.tax_base === undefined && !exempt ? r.before : r.after; exempt = r.exempt;
      } else {
        before = e.computed_tax * rate;
        minTax = exempt || rate <= 0 ? null : individualMinTax(rules, e.computed_tax);
        afterMin = exempt || rate <= 0 ? before : Math.min(before, Math.max(0, e.computed_tax - /** @type {number} */ (minTax)));
      }
      const capped = Math.min(afterMin, cap);
      example = {
        year: e.year, rate, computed_tax: e.computed_tax, ...(e.tax_base !== undefined ? { tax_base: e.tax_base } : {}),
        reduction_before_min_tax: Math.round(before), min_tax: minTax === null ? null : Math.round(minTax), min_tax_exempt: exempt,
        reduction_after_min_tax: Math.round(afterMin), cap_5e8_applied: afterMin > cap,
        reduction_final: Math.round(capped), tax_after_reduction: Math.round(e.computed_tax - capped),
        ...(note ? { note } : {})
      };
    }
    return { youth: isYouth, region: cls, region_label: REGION_LABELS[/** @type {keyof typeof REGION_LABELS} */ (cls)], rate: p1.rate, rate_source: p1.source, small_revenue_rate: p6.rate, small_revenue_source: p6.source, years, example_year: example, needs: sc.needs, notes: sc.notes };
  };

  /** @type {any[]} */
  const scenarios = [];
  for (const y of youth.options) for (const c of region.classes) scenarios.push(evaluate(y, c));
  for (const s of scenarios) { if (s.needs) needsReview = true; warnings.push(...s.notes); }

  // 12) 경고
  warnings.push(
    '과세표준신고와 함께 세액감면신청서를 내야 합니다(제6조제12항).',
    `과세연도별 감면세액 합계가 ${won(cap)}원을 넘으면 넘는 부분은 감면하지 않습니다(제6조제13항).`,
    '같은 과세연도에 제6조 감면과 제127조제4항에 열거된 세액공제를 함께 받을 수 있으면 하나만 고릅니다. 제6조 감면을 받으면 제29조의7·제29조의8을 함께 적용하지 않습니다(제127조제4항 단서). 연구·인력개발비 공제(제10조)와의 관계는 확인 필요입니다.',
    '중소기업이 아니게 되면 그 과세연도부터 감면하지 않습니다(제6조제11항).',
    '비율이 더 낮은 지역으로 사업장을 옮기거나 지점을 두면 남은 기간은 옮긴 지역 기준으로 봅니다(시행령 제5조).',
    '상시근로자가 늘면 추가감면이 있으며(제6조제7항), 이 도구는 계산하지 않고 안내만 합니다. 100% 감면 연도에는 적용하지 않습니다.',
    '신성장 서비스업 특례(제6조제5항)는 2024-12-31 이전 창업·확인분에만 적용되므로 신규 창업자에게는 해당 없습니다.'
  );
  if (youth.options.includes(true)) {
    warnings.push(periodKey === 'post2026'
      ? '감면기간 중 법인 대표가 최대주주 요건을 잃거나 개인 공동사업장에서 손익분배비율 최대 사업자가 아니게 되면 남은 기간 비율이 낮아집니다(2026년 이후 창업: 수도권 외·인구감소지역 50%, 수도권 25%, 과밀억제권역 0%, 시행령 제5조제2항).'
      : '감면기간 중 대표자 요건을 잃으면 남은 기간 비율이 낮아질 수 있습니다(시행령 제5조제2항).');
    nextQ.push(a.entity_type === 'corporation' ? '대표님이 최대주주 지위를 감면기간 내내 유지할 예정인가요?' : '공동사업장이라면 손익분배비율 최대 사업자 지위를 유지할 예정인가요?');
  }
  if (scenarios.some(s => s.rate === 1 || s.years.some((/** @type {any} */ y) => y.rate === 1 || y.rate_if_revenue_at_most === 1))) {
    warnings.push('감면율 100%인 과세연도는 최저한세 적용에서 빠집니다(제132조제1항제4호가목, 제2항제4호가목). 그 밖의 비율이면 최저한세가 적용됩니다. 법인 중소기업 최저한세율은 과세표준의 7%, 개인은 사업소득 산출세액의 35%(3천만원 이하 부분)와 45%입니다.');
  } else {
    warnings.push('100% 미만 감면은 최저한세가 적용됩니다(제132조). 법인 중소기업 최저한세율은 과세표준의 7%, 개인은 사업소득 산출세액의 35%(3천만원 이하 부분)와 45%입니다.');
  }
  if (a.entity_type === 'corporation' && scenarios.some(s => s.rate !== null && s.rate > 0.3 && s.rate < 1)) {
    warnings.push('법인 과세표준 2억원 이하 구간에서는 법인세율 10%와 최저한세율 7%의 차이 때문에 감면율이 30%를 넘어도 실제 감면액은 산출세액의 30%까지입니다(100% 감면 제외).');
  }
  nextQ.push('다른 세액공제(고용 관련 등)를 받을 계획이 있나요?');
  assumptions.push('감면대상소득 비율을 100%(모든 소득이 감면 사업에서 발생)로 가정했습니다.');
  if (a.estimated_tax && a.entity_type === 'corporation' && a.estimated_tax.tax_base === undefined) warnings.push('estimated_tax.tax_base가 없어 법인 최저한세를 계산하지 못했습니다.');

  // 결과 조립
  const main = scenarios[0];
  const multiple = scenarios.length > 1;
  /** 시나리오별 상태: 제1항 비율이 있으면 eligible, 없으면 제6항이 수입금액에 달렸는지(conditional)·이미 충족했는지(eligible)·전부 미달인지(none) */
  const statusOf = (/** @type {any} */ s) => s.rate !== null ? 'eligible'
    : s.years.some((/** @type {any} */ y) => y.conditional) ? 'conditional'
    : s.years.some((/** @type {any} */ y) => y.rate > 0) ? 'eligible' : 'none';
  const statuses = scenarios.map(statusOf);
  const haveRate = statuses.some(x => x !== 'none');
  const verdict = !haveRate ? 'not_eligible' : needsReview ? 'needs_review' : statuses.filter(x => x !== 'none').every(x => x === 'conditional') ? 'conditional' : 'eligible';
  const youthOut = { is_youth: youth.options.length === 1 ? youth.options[0] : null, age_at_startup: youth.age, military_deduction_months: youth.months, military_deduction_years: Math.floor(youth.months / 12), adjusted_age: youth.adjusted };
  /** @type {any} */
  const result = {
    youth: youthOut,
    period: { start: period.start, end: period.end, years: period.years, ...(period.candidates.length > 1 ? { candidates: period.candidates } : {}) }
  };
  if (!multiple) {
    Object.assign(result, {
      region: { class: main.region, label: main.region_label },
      rate: main.rate, rate_source: main.rate_source,
      years: main.years,
      ...(main.small_revenue_rate !== null && !main.youth ? { small_revenue: { rate: main.small_revenue_rate, source: main.small_revenue_source, revenue_limit: limit } } : {}),
      ...(main.example_year ? { example_year: main.example_year } : {})
    });
  } else {
    result.scenarios = scenarios.map(s => ({ youth: s.youth, region: { class: s.region, label: s.region_label }, rate: s.rate, rate_source: s.rate_source, small_revenue_rate: s.small_revenue_rate, years: s.years, ...(s.example_year ? { example_year: s.example_year } : {}) }));
  }

  // 요약
  const first = main;
  let summary;
  if (!haveRate) {
    summary = '입력 조건에서는 제6조제1항 비율이 없고 제6조제6항 특례도 적용되지 않아 감면율이 0%입니다.';
  } else if (multiple) {
    summary = `응답이 부족해 ${scenarios.length}가지 경우의 결과를 모두 돌려줍니다. 확인 필요 항목을 정리한 뒤 다시 판정하세요.`;
  } else {
    const ex = first.example_year;
    const kind = first.youth ? '청년창업중소기업' : '일반 창업중소기업';
    const when = periodKey === 'post2026' ? '2026-01-01 이후' : '2025-12-31 이전';
    summary = first.rate !== null
      ? `${when} ${first.region_label}에서 창업한 ${kind}으로 보아 감면율 ${pct(first.rate)}(${first.rate_source})입니다.`
      : `${when} ${first.region_label}에서 창업한 ${kind}으로 보며, 제6조제1항의 감면 비율은 없습니다.`;
    if (!first.youth && first.small_revenue_rate !== null) summary += first.rate === null
      ? ` 수입금액이 ${won(limit)}원 이하인 과세연도에만 제6조제6항에 따라 ${pct(first.small_revenue_rate)}가 적용되므로 연도별 수입금액에 따라 결과가 달라집니다.`
      : ` 감면기간 중 수입금액이 ${won(limit)}원 이하인 과세연도에는 제6조제6항에 따라 ${pct(first.small_revenue_rate)}가 적용됩니다.`;
    if (ex && ex.reduction_final !== ex.reduction_before_min_tax) summary += ` 예시 연도(${ex.year}) 감면액은 최저한세 또는 한도 때문에 ${won(ex.reduction_before_min_tax)}원에서 ${won(ex.reduction_final)}원으로 줄어듭니다.`;
    else if (ex) summary += ` 예시 연도(${ex.year}) 감면액은 ${won(ex.reduction_final)}원입니다.`;
  }
  if (needsReview && haveRate && !multiple) summary += ' 확인 필요 항목이 있습니다.';
  basis.push(['B-TLCA127', '제127조제4항·제5항']);
  return out({ verdict, summary, result });
}
