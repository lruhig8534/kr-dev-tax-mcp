import test from 'node:test';
import assert from 'node:assert/strict';
import { red, text } from './helpers.mjs';

const pctOf = o => o.result.rate;
const yearsRates = o => o.result.years.map(y => y.rate);

test('R1 개인 34세 부산: 청년, NON_METRO, 100%, 최저한세 제외 경고', () => {
  const o = red({ age_at_startup: 34, sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.verdict, 'eligible');
  assert.equal(o.result.youth.is_youth, true);
  assert.equal(o.result.region.class, 'NON_METRO');
  assert.equal(o.result.rate, 1);
  assert.match(o.result.rate_source, /나목1\)/);
  assert.ok(o.warnings.some(w => w.includes('100%') && w.includes('최저한세 적용에서 빠집니다')));
});

test('R2 개인 35세 부산: 비청년 50%(나목3)), 수입금액 1억4백만원 이하 연도는 제6조제6항 100%', () => {
  const o = red({ age_at_startup: 35, sido: '부산광역시', sigungu: '해운대구', revenue_by_year: { 2026: 90000000, 2027: 104000000, 2028: 104000001 } });
  assert.equal(o.result.youth.is_youth, false);
  assert.equal(o.result.rate, 0.5);
  assert.match(o.result.rate_source, /나목3\)/);
  const y = Object.fromEntries(o.result.years.map(x => [x.year, x]));
  assert.equal(y['2026'].rate, 1); assert.match(y['2026'].rate_source, /제6조제6항제2호가목/);
  assert.equal(y['2027'].rate, 1); // 경계값 포함
  assert.equal(y['2028'].rate, 0.5); // 1원 초과면 제1항 비율
  assert.equal(y['2029'].conditional, true);
  assert.equal(y['2029'].rate_if_revenue_at_most, 1);
});

test('R3 36세 병역 24개월: 차감 후 34세 청년 100%', () => {
  const o = red({ age_at_startup: 36, military_service_months: 24, sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.result.youth.adjusted_age, 34);
  assert.equal(o.result.youth.is_youth, true);
  assert.equal(o.result.rate, 1);
});

test('R4 41세 병역 96개월: 72개월만 차감해 35세, 비청년, 경고', () => {
  const o = red({ age_at_startup: 41, military_service_months: 96, sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.result.youth.adjusted_age, 35);
  assert.equal(o.result.youth.is_youth, false);
  assert.ok(o.warnings.some(w => w.includes('72개월') || w.includes('6년')));
});

test('R4b birth_date 사용: 생일 기준 병역 차감, 출력에 생년월일을 되돌려 쓰지 않음', () => {
  // 1992-08-01생, 2026-03-02 창업 시 만 33세. 생일을 30개월 늦춰(1995-02-01) 다시 세면 만 31세.
  const o = red({ age_at_startup: undefined, birth_date: '1992-08-01', military_service_months: 30, sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.result.youth.age_at_startup, 33);
  assert.equal(o.result.youth.adjusted_age, 31);
  assert.ok(!text(o).includes('1992-08-01'));
});

test('R5 서울 강남구 청년: OVERCROWDED 50%', () => {
  const o = red({});
  assert.equal(o.result.region.class, 'OVERCROWDED');
  assert.equal(o.result.rate, 0.5);
});

test('R6 경기 수원시 청년: OVERCROWDED 50%', () => {
  const o = red({ sido: '경기', sigungu: '수원시' });
  assert.equal(o.result.region.class, 'OVERCROWDED');
  assert.equal(o.result.rate, 0.5);
});

test('R7 인천 연수구(송도): needs_review, 경제자유구역 질문', () => {
  const o = red({ sido: '인천', sigungu: '연수구', dong: '송도동' });
  assert.equal(o.verdict, 'needs_review');
  assert.ok(o.next_questions.some(q => q.includes('인천경제자유구역')));
  assert.ok(Array.isArray(o.result.rate_table_paragraph1) && o.result.rate_table_paragraph1.length > 0);
});

test('R8 경기 화성시 인구감소 no: METRO_OTHER 75%', () => {
  const o = red({ sido: '경기도', sigungu: '화성시', is_population_decline_area: 'no' });
  assert.equal(o.result.region.class, 'METRO_OTHER');
  assert.equal(o.result.rate, 0.75);
  assert.match(o.result.rate_source, /나목2\)/);
});

test('R8b 경기 화성시 인구감소 yes: METRO_DECLINE 100%, unknown이면 두 결과와 needs_review', () => {
  const y = red({ sido: '경기도', sigungu: '화성시', is_population_decline_area: 'yes' });
  assert.equal(y.result.region.class, 'METRO_DECLINE'); assert.equal(y.result.rate, 1);
  const u = red({ sido: '경기도', sigungu: '화성시' });
  assert.equal(u.verdict, 'needs_review');
  assert.deepEqual(u.result.scenarios.map(s => s.rate).sort(), [0.75, 1]);
});

test('R9 2025-12-31 창업 화성시 청년: 과밀 외 100%(가목1))', () => {
  const o = red({ sido: '경기도', sigungu: '화성시', startup_date: '2025-12-31', is_population_decline_area: 'no' });
  assert.equal(o.result.rate, 1);
  assert.match(o.result.rate_source, /가목1\)/);
});

test('R10 2026-01-01 창업 화성시 청년: 75%', () => {
  const o = red({ sido: '경기도', sigungu: '화성시', startup_date: '2026-01-01', is_population_decline_area: 'no' });
  assert.equal(o.result.rate, 0.75);
});

test('R11 서울 마포구 45세 수입금액 104,000,000: 제6조제6항 50%', () => {
  const o = red({ age_at_startup: 45, startup_date: '2026-01-05', sigungu: '마포구', revenue_by_year: { 2026: 104000000 } });
  assert.equal(o.result.rate, null);
  assert.equal(o.result.years[0].rate, 0.5);
  assert.match(o.result.years[0].rate_source, /제6조제6항제2호다목/);
  assert.equal(o.verdict, 'conditional'); // 나머지 연도는 수입금액에 달려 있음
});

test('R12 수입금액 104,000,001: 제1항 비율 없음, 제6항 불가 → 0%', () => {
  const o = red({ age_at_startup: 45, startup_date: '2026-01-05', sigungu: '마포구', revenue_by_year: { 2026: 104000001 } });
  assert.equal(o.result.years[0].rate, 0);
  assert.equal(o.result.years[1].conditional, true);
});

test('R13 법인 30세 최대주주 no 부산: 비청년 50%, 최대주주 요건 경고', () => {
  const o = red({ entity_type: 'corporation', age_at_startup: 30, is_largest_shareholder: 'no', sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.result.youth.is_youth, false);
  assert.equal(o.result.rate, 0.5);
  assert.ok(o.warnings.some(w => w.includes('최대주주')));
});

test('R14 법인 30세 최대주주 unknown: 청년·비청년 두 결과, needs_review', () => {
  const o = red({ entity_type: 'corporation', age_at_startup: 30, is_largest_shareholder: 'unknown', sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.verdict, 'needs_review');
  assert.deepEqual(o.result.scenarios.map(s => [s.youth, s.rate]), [[true, 1], [false, 0.5]]);
});

test('R15 가상자산 매매·중개업: not_eligible(제6조제3항제8호다목)', () => {
  const o = red({ industry: 'crypto_trading_brokerage' });
  assert.equal(o.verdict, 'not_eligible');
  assert.ok(o.summary.includes('제8호다목'));
});

test('R16 제외 전문직: not_eligible(제6조제3항제10호)', () => {
  const o = red({ industry: 'excluded_professional' });
  assert.equal(o.verdict, 'not_eligible');
  assert.ok(o.summary.includes('제10호'));
});

test('R17 개인사업 법인 전환: likely_not_eligible, 상담 권유', () => {
  const o = red({ exclusion_answers: { succession: 'no', converted_from_sole_prop: 'yes', reopened_same: 'no', expansion: 'no' } });
  assert.equal(o.verdict, 'likely_not_eligible');
  assert.ok(o.summary.includes('제10항제2호') && o.summary.includes('상담'));
  assert.equal(o.result.rate, undefined); // 비율 계산 생략
});

test('R18 경기 시흥시: needs_review, 반월특수지역 질문', () => {
  const o = red({ sido: '경기도', sigungu: '시흥시' });
  assert.equal(o.verdict, 'needs_review');
  assert.ok(o.next_questions.some(q => q.includes('반월특수지역')));
});

test('R19 남양주: 동 없음 needs_review / 호평동 OVERCROWDED / 별내동 수도권 비과밀', () => {
  assert.equal(red({ sido: '경기도', sigungu: '남양주시' }).verdict, 'needs_review');
  assert.equal(red({ sido: '경기도', sigungu: '남양주시', dong: '호평동' }).result.region.class, 'OVERCROWDED');
  const o = red({ sido: '경기도', sigungu: '남양주시', dong: '별내동', is_population_decline_area: 'no' });
  assert.equal(o.result.region.class, 'METRO_OTHER');
});

test('R20 2028-01-02 창업: not_eligible', () => {
  const o = red({ startup_date: '2028-01-02' });
  assert.equal(o.verdict, 'not_eligible');
  assert.ok(o.summary.includes('2027-12-31'));
  assert.equal(red({ startup_date: '2027-12-31' }).verdict, 'eligible');
});

test('R21 법인 2026-05-11 설립, 첫 사업연도 수입 6,000만원: 일수 93,191,489 / 월수 90,000,000, 제6항 적용', () => {
  const o = red({ entity_type: 'corporation', startup_date: '2026-05-11', age_at_startup: 45, is_largest_shareholder: 'no', revenue_by_year: { 2026: 60000000 } });
  const y = o.result.years[0];
  assert.equal(y.annualized_revenue.by_days, 93191489);
  assert.equal(y.annualized_revenue.by_months, 90000000);
  assert.equal(y.small_revenue_special, true);
  assert.equal(y.rate, 0.5);
  assert.match(y.rate_source, /제6조제6항/);
});

test('R21b 연환산 방식에 따라 기준을 사이에 두면 needs_review', () => {
  // 6,700만원: 일수 환산 104,063,829(기준 초과), 월수 환산 100,500,000(기준 이하)
  const o = red({ entity_type: 'corporation', startup_date: '2026-05-11', age_at_startup: 45, is_largest_shareholder: 'no', revenue_by_year: { 2026: 67000000 } });
  assert.equal(o.result.years[0].annualized_revenue.by_days > 104000000, true);
  assert.equal(o.result.years[0].annualized_revenue.by_months <= 104000000, true);
  assert.equal(o.verdict, 'needs_review');
});

test('R22 예시 1-2: 최저한세 적용 감면 300만원', () => {
  const o = red({ entity_type: 'corporation', startup_date: '2026-05-11', age_at_startup: 36, military_service_months: 24, is_largest_shareholder: 'yes', sido: '경기도', sigungu: '화성시', is_population_decline_area: 'no', industry: 'programming', estimated_tax: { year: 2027, tax_base: 100000000, computed_tax: 10000000 } });
  assert.equal(o.verdict, 'eligible');
  assert.equal(o.result.rate, 0.75);
  assert.deepEqual(o.result.youth, { is_youth: true, age_at_startup: 36, military_deduction_months: 24, military_deduction_years: 2, adjusted_age: 34 });
  assert.deepEqual(o.result.period.years, ['2026', '2027', '2028', '2029', '2030']);
  const e = o.result.example_year;
  assert.equal(e.reduction_before_min_tax, 7500000);
  assert.equal(e.min_tax, 7000000);
  assert.equal(e.reduction_after_min_tax, 3000000);
  assert.equal(e.cap_5e8_applied, false);
  assert.ok(o.warnings.some(w => w.includes('감면율이 30%를 넘어도')));
});

test('예시 1-2 대조: 병역 없으면 36세 비청년 25%, 감면 250만원, 최저한세 영향 없음', () => {
  const o = red({ entity_type: 'corporation', startup_date: '2026-05-11', age_at_startup: 36, is_largest_shareholder: 'yes', sido: '경기도', sigungu: '화성시', is_population_decline_area: 'no', industry: 'programming', estimated_tax: { year: 2027, tax_base: 100000000, computed_tax: 10000000 } });
  assert.equal(o.result.rate, 0.25);
  assert.equal(o.result.example_year.reduction_after_min_tax, 2500000);
  assert.equal(o.result.example_year.min_tax, 7000000);
});

test('R23 예시 1-4: 5억원 한도, 100% 감면은 최저한세 제외', () => {
  const o = red({ sido: '부산광역시', sigungu: '해운대구', startup_date: '2026-04-01', estimated_tax: { year: 2026, computed_tax: 600000000 } });
  const e = o.result.example_year;
  assert.equal(e.min_tax_exempt, true);
  assert.equal(e.cap_5e8_applied, true);
  assert.equal(e.reduction_final, 500000000);
  assert.equal(e.tax_after_reduction, 100000000);
});

test('R24 개인 개시일 2026-01-01, 5년 내 소득 없음: 시작 연도 두 후보, needs_review', () => {
  const o = red({ age_at_startup: 45, startup_date: '2026-01-01', first_income_year: 2032 });
  assert.equal(o.verdict, 'needs_review');
  assert.deepEqual(o.result.period.candidates.map(c => c.start), ['2030', '2031']);
});

test('R24b 개시일이 1월 1일이 아니면 5년 되는 날이 속한 연도가 시작 연도(후보 1개)', () => {
  const o = red({ age_at_startup: 45, startup_date: '2026-03-02', first_income_year: 2040, sigungu: '마포구' });
  assert.equal(o.result.period.start, '2031');
  assert.equal(o.result.period.candidates, undefined);
});

test('예시 1-1: 개인 청년 서울 강남구 2026년 창업 50%, 감면 414만원, 2026~2030', () => {
  const o = red({ estimated_tax: { year: 2026, tax_base: 58500000, computed_tax: 8280000 } });
  assert.equal(o.verdict, 'eligible');
  assert.equal(o.result.rate, 0.5);
  assert.match(o.result.rate_source, /나목3\)/);
  assert.deepEqual(o.result.period.years, ['2026', '2027', '2028', '2029', '2030']);
  assert.equal(o.result.example_year.min_tax, 2898000); // 8,280,000 × 35%
  assert.equal(o.result.example_year.reduction_final, 4140000);
});

test('예시 1-3: 개인 비청년 서울 마포구 해마다 달라짐', () => {
  const o = red({ age_at_startup: 45, startup_date: '2026-01-05', sigungu: '마포구', revenue_by_year: { 2026: 90000000, 2027: 120000000 } });
  const y = o.result.years;
  assert.equal(y[0].rate, 0.5);
  assert.equal(y[1].rate, 0);
  assert.equal(y[2].conditional, true);
  assert.equal(y[2].rate_if_revenue_at_most, 0.5);
  assert.equal(y[2].rate, 0);
});

test('입력 검증: 법인은 is_largest_shareholder 필수, 알 수 없는 필드·형식 오류는 error 필드', () => {
  const a = red({ entity_type: 'corporation' });
  assert.ok(a.error && a.error.fixes.some(f => f.includes('is_largest_shareholder')));
  assert.ok(a.disclaimer);
  const b = red({ startup_date: '2026-02-30' });
  assert.ok(b.error.fixes.some(f => f.includes('startup_date')));
  const c = red({ foo: 1 });
  assert.ok(c.error.fixes.some(f => f.includes('foo')));
  const d = red({ revenue_by_year: { 2026: -1 } });
  assert.ok(d.error);
  const e = red({ age_at_startup: undefined });
  assert.ok(e.error.fixes.some(f => f.includes('age_at_startup')));
});

test('제외 사유 unknown은 계산하되 needs_review, 중소기업 no는 not_eligible, 업종 other는 needs_review', () => {
  const u = red({ exclusion_answers: { ...{ succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no' }, expansion: 'unknown' } });
  assert.equal(u.verdict, 'needs_review'); assert.equal(u.result.rate, 0.5);
  assert.equal(red({ is_sme: 'no' }).verdict, 'not_eligible');
  assert.equal(red({ industry: 'other' }).verdict, 'needs_review');
});

test('시·도 약칭 정규화와 시·군·구 확인 필요 처리', () => {
  assert.equal(red({ sido: '서울', sigungu: '강남구' }).result.region.class, 'OVERCROWDED');
  const o = red({ sido: '서울', sigungu: '여기' });
  assert.equal(o.verdict, 'needs_review');
});

test('과밀억제권역 + 인구감소지역 yes 응답은 판정을 멈추고 needs_review', () => {
  const o = red({ is_population_decline_area: 'yes' });
  assert.equal(o.verdict, 'needs_review');
  assert.ok(o.summary.includes('인구감소지역'));
});

test('출력 형식: 공통 필드, basis 형식, 면책 문구, 생년월일 미노출', () => {
  const o = red({});
  for (const k of ['tool', 'rules_version', 'verdict', 'summary', 'result', 'basis', 'inputs_echo', 'assumptions', 'warnings', 'unverified', 'next_questions', 'consult', 'disclaimer']) assert.ok(k in o, k);
  assert.equal(o.rules_version, '2026-12-02');
  assert.equal(o.consult.trigger_id, 'DEV-MCP-REDUCTION');
  assert.equal(o.consult.available, false);
  for (const b of o.basis) for (const k of ['id', 'law', 'article', 'effective', 'checked']) assert.ok(b[k], `${b.id}.${k}`);
  assert.ok(o.disclaimer.includes('2026-12-02'));
  assert.ok(o.unverified.length > 0);
});

// ---- 2차 수정 회귀 테스트 ----
const OVER = { age_at_startup: 45, startup_date: '2026-01-05', sigungu: '마포구' };

test('A0 제1항 비율이 없고 제6항이 수입금액에 달린 경우: 수입금액 미입력은 conditional, 문구 정리', () => {
  const o = red(OVER);
  assert.equal(o.verdict, 'conditional');
  assert.ok(o.summary.includes('제6조제1항의 감면 비율은 없습니다'));
  assert.ok(!o.summary.includes('감면율 없음입니다'));
  assert.ok(o.summary.includes('수입금액이 104,000,000원 이하인 과세연도에만'));
});

test('A0 모든 연도 수입금액이 기준 이하면 eligible, 전 연도 초과면 not_eligible, 일부만 입력하면 conditional', () => {
  const all = (v) => Object.fromEntries(['2026', '2027', '2028', '2029', '2030'].map(y => [y, v]));
  assert.equal(red({ ...OVER, revenue_by_year: all(90000000) }).verdict, 'eligible');
  const no = red({ ...OVER, revenue_by_year: all(200000000) });
  assert.equal(no.verdict, 'not_eligible');
  assert.equal(red({ ...OVER, revenue_by_year: { 2026: 200000000 } }).verdict, 'conditional');
  // 제1항 비율이 있으면 수입금액과 무관하게 eligible
  assert.equal(red({ age_at_startup: 35, sido: '부산', sigungu: '해운대구' }).verdict, 'eligible');
  // 확인 필요 사유가 있으면 needs_review가 우선
  assert.equal(red({ ...OVER, is_sme: 'unknown' }).verdict, 'needs_review');
});

test('A1 연환산 대상은 실제 기간이 1년 미만인지로 판단: 12월 결산 법인 2026-01-02 설립', () => {
  const o = red({ entity_type: 'corporation', startup_date: '2026-01-02', age_at_startup: 45, is_largest_shareholder: 'no', revenue_by_year: { 2026: 100000000 } });
  const a = o.result.years[0].annualized_revenue;
  assert.ok(a, '1년 미만이라 연환산 대상');
  assert.equal(a.days, 364);
  assert.equal(a.by_days, Math.round(100000000 * 365 / 364));
  assert.equal(a.by_months, 100000000);
  // 1월 1일 설립은 꼭 1년이라 연환산하지 않는다
  const full = red({ entity_type: 'corporation', startup_date: '2026-01-01', age_at_startup: 45, is_largest_shareholder: 'no', revenue_by_year: { 2026: 100000000 } });
  assert.equal(full.result.years[0].annualized_revenue, undefined);
  // 윤년을 지나는 1년 기간도 1년으로 본다(사업연도 3월 결산, 2027-03-01 설립)
  const leap = red({ entity_type: 'corporation', startup_date: '2027-03-01', fiscal_year_end_month: 2, age_at_startup: 45, is_largest_shareholder: 'no', revenue_by_year: { 2028: 100000000 } });
  assert.equal(leap.result.years[0].annualized_revenue, undefined);
});

test('A2 birth_date 없이 병역 개월이 12의 배수가 아니어서 34/35세가 갈리면 두 시나리오와 needs_review', () => {
  // 36세, 병역 18개월: 버림 계산 35세(비청년), 올림 계산 34세(청년)
  const o = red({ age_at_startup: 36, military_service_months: 18, sido: '부산', sigungu: '해운대구' });
  assert.equal(o.verdict, 'needs_review');
  assert.deepEqual(o.result.scenarios.map(s => [s.youth, s.rate]), [[true, 1], [false, 0.5]]);
  // birth_date가 있으면 하나로 정해진다
  const b = red({ age_at_startup: undefined, birth_date: '1989-12-01', military_service_months: 18, sido: '부산', sigungu: '해운대구' });
  assert.equal(b.result.scenarios, undefined);
  // 12의 배수이거나 경계가 아니면 그대로
  assert.equal(red({ age_at_startup: 30, military_service_months: 7, sido: '부산', sigungu: '해운대구' }).result.scenarios, undefined);
  // 법인 최대주주 no와 결합하면 비청년 하나
  const c = red({ entity_type: 'corporation', is_largest_shareholder: 'no', age_at_startup: 36, military_service_months: 18, sido: '부산', sigungu: '해운대구' });
  assert.equal(c.result.scenarios, undefined);
  assert.equal(c.result.youth.is_youth, false);
});

test('A3 estimated_tax.year가 감면기간 밖이면 감면율 0과 「감면기간 밖 연도」 경고', () => {
  const o = red({ sido: '부산', sigungu: '해운대구', estimated_tax: { year: 2035, tax_base: 50000000, computed_tax: 5000000 } });
  assert.equal(o.result.example_year.rate, 0);
  assert.equal(o.result.example_year.reduction_final, 0);
  assert.equal(o.result.example_year.tax_after_reduction, 5000000);
  assert.ok(o.warnings.some(w => w.includes('감면기간 밖 연도')));
  const inside = red({ sido: '부산', sigungu: '해운대구', estimated_tax: { year: 2030, computed_tax: 5000000 } });
  assert.equal(inside.result.example_year.rate, 1);
});

test('A4 first_income_year가 창업 과세연도보다 이르면 입력 오류', () => {
  const o = red({ first_income_year: 2025 });
  assert.ok(o.error && o.error.fixes.some(f => f.includes('first_income_year')));
  assert.equal(red({ first_income_year: 2026 }).error, undefined);
  // 12월 외 결산 법인: 2026-05-11 설립, 3월 결산이면 첫 사업연도 라벨은 2027
  const c = { entity_type: 'corporation', startup_date: '2026-05-11', fiscal_year_end_month: 3, age_at_startup: 45, is_largest_shareholder: 'no' };
  assert.ok(red({ ...c, first_income_year: 2026 }).error);
  assert.equal(red({ ...c, first_income_year: 2027 }).error, undefined);
});

test('A5 인천: 동구·미추홀구·부평구·계양구는 과밀억제권역, 목록에 없는 구·군은 not_found', () => {
  for (const gu of ['동구', '미추홀구', '부평구', '계양구']) assert.equal(red({ sido: '인천', sigungu: gu }).result.region.class, 'OVERCROWDED', gu);
  for (const gu of ['연수구', '중구', '서구', '남동구']) assert.equal(red({ sido: '인천', sigungu: gu }).verdict, 'needs_review', gu);
  for (const gu of ['강화군', '옹진군']) assert.equal(red({ sido: '인천', sigungu: gu, is_population_decline_area: 'no' }).result.region.class, 'METRO_OTHER', gu);
  const o = red({ sido: '인천', sigungu: '가나다구' });
  assert.equal(o.verdict, 'needs_review');
  assert.ok(o.result.region.status === 'not_found');
});

test('A5 시·도는 17개 광역 시·도 이름이나 약칭만 허용: 오타는 입력 오류', () => {
  const o = red({ sido: '서올', sigungu: '강남구' });
  assert.ok(o.error && o.error.fixes.some(f => f.includes('sido')));
  const names = ['서울특별시', '부산광역시', '대구광역시', '인천광역시', '광주광역시', '대전광역시', '울산광역시', '세종특별자치시', '경기도', '강원특별자치도', '충청북도', '충청남도', '전북특별자치도', '전라남도', '경상북도', '경상남도', '제주특별자치도'];
  const abbr = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
  assert.equal(names.length, 17);
  for (const n of [...names, ...abbr]) {
    const o2 = red({ sido: n, sigungu: n.startsWith('서울') ? '강남구' : n.startsWith('인천') || n === '인천' ? '부평구' : n.startsWith('경기') ? '수원시' : '중구' });
    assert.equal(o2.error, undefined, n);
  }
});

test('A6 개인 공동사업장 경고: 최대 사업자가 둘 이상이면 모두 요건 충족(시행령 제5조제1항)', () => {
  for (const v of ['yes', 'no', 'unknown']) {
    const o = red({ is_largest_profit_share: v });
    assert.ok(o.warnings.some(w => w.includes('손익분배비율이 가장 큰 사업자가 둘 이상이면 그 모두가 청년 요건을 충족해야 합니다(시행령 제5조제1항)')), v);
  }
  assert.ok(!red({}).warnings.some(w => w.includes('둘 이상이면')));
});
