import { rules, NOW } from './helpers.mjs';
import { startInterview, answerInterview, getInterviewReport } from '../src/interview/index.js';

export const ictx = { rules, now: NOW, env: {} };

/** 설계서 3.2절 대표 경로 5개(답은 질문 번호별) */
export const PATHS = {
  p1: { G0: { focus: 'all' }, G1: { situation: 'pre_ind' }, G2: { origin: 'new' }, G3: { start_date: '2027-03-02' }, G4: { sido: '서울특별시', sigungu: '강남구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 29 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } },
  p2: { G0: { focus: 'all' }, G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2025-03-03' }, G4: { sido: '서울특별시', sigungu: '송파구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 38 }, A1a: { military_months: 21 }, A2: { industry: 'software_dev_supply' }, A5: { revenue_y1: 160000000, revenue_y2: 180000000 }, B1: { annual_profit: 100000000 }, B2: { ceo_salary: 60000000, dependents: 1 }, B3: { corp_extra_cost: null, retained_plan: 'unknown' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'unknown' }, C3: { rnd: 'no' } },
  p3: { G0: { focus: 'all' }, G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2026-04-01' }, G4: { sido: '경기도', sigungu: '성남시' }, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'overseas_b2c_web_stripe' }, A1: { age: 31 }, A2: { industry: 'software_dev_supply' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'yes' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'partly' }, C3: { rnd: 'no', stock_option: 'no' } },
  p4: { G0: { focus: 'all' }, G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2026-01-05' }, G4: { sido: '서울특별시', sigungu: '마포구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 45 }, A2: { industry: 'software_dev_supply' }, A5: { revenue_y1: 90000000, revenue_y2: 120000000 }, B1: { annual_profit: null }, B2: { ceo_salary: null, dependents: 1 }, B3: { corp_extra_cost: null, retained_plan: 'unknown' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } },
  p5: { G0: { focus: 'all' }, G1: { situation: 'ind_to_corp' }, G3: { start_date: '2024-07-01' }, G4: { sido: '경기도', sigungu: '화성시' }, G5: { revenue_main: 'overseas_b2b_direct', revenue_second: 'domestic_b2b' }, A1: { age: 33 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, B1: { annual_profit: 120000000 }, B2: { ceo_salary: 60000000, dependents: 2 }, B3: { corp_extra_cost: 6000000, retained_plan: 'retain' }, C1: { b2b_collection: 'fx_bank_krw', customer_kr_pe: 'no' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no', stock_option: 'planning' } }
};

/** 도구 방식으로 처음부터 끝까지. answers는 질문 번호 → 답. */
export const NEW_ANSWERS = {A6:{venture_status:'unknown'},C1c:{pg_currency:'unknown',pg_payer:'unknown'},C2b:{ovs_place:'unknown',ovs_deliverable:'unknown'},C2c:{ovs_country:null}};
export function runPath(answers, topic = 'all', startArgs = {}, ctx = ictx) {
  let r = startInterview({ topic, ...startArgs }, ctx);
  const seq = [], responses = [r];
  for (let i = 0; i < 40 && r.type === 'question'; i++) {
    // 통합 인터뷰 첫 질문 G0(가장 궁금한 것)의 답이 없으면 「전부」로 답한다(2026-12-02 페르소나 시험 반영으로 G0 추가).
    const a = typeof answers === 'function' ? answers(r) : (answers[r.question_id] ?? NEW_ANSWERS[r.question_id] ?? (r.question_id === 'G0' ? { focus: 'all' } : undefined));
    if (a === undefined) throw new Error(`답 없음: ${r.question_id}`);
    seq.push(r.question_id);
    r = answerInterview({ state: r.state, question_id: r.question_id, answer: a }, ctx);
    responses.push(r);
    if (r.error) throw new Error(JSON.stringify(r.error));
  }
  return { report: r, seq, responses };
}

/** 2차 페르소나 조건(Q2 법인 매출 4억, Q3 개인 매출 4억, Q4 개인 7천만, Q5 법인 첫해 매출 거의 없음) */
export const Q = {
  Q2: { G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2025-09-01' }, G4: { sido: '서울특별시', sigungu: '강남구' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 39 }, A1a: { military_months: 24 }, A2: { industry: 'software_dev_supply' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'yes' }, A5: { revenue_y1: 400000000, revenue_y2: null }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'yes' }, C3: { rnd: 'planning', stock_option: 'yes' }, A6: { venture_status: 'no' } },
  Q3: { G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2024-01-02' }, G4: { sido: '경기도', sigungu: '고양시' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 35 }, A1a: { military_months: 0 }, A2: { industry: 'programming' }, A5: { revenue_y1: 400000000, revenue_y2: null }, B0: { current_reduction_rate: 'unknown' }, B1: { annual_profit: 160000000 }, B2: { ceo_salary: 70000000, dependents: 3 }, B3: { corp_extra_cost: null, retained_plan: 'retain' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'yes' }, C3: { rnd: 'no' }, A6: { venture_status: 'no' } },
  Q4: { G1: { situation: 'run_ind_stay' }, G2: { origin: 'new' }, G3: { start_date: '2026-02-02' }, G4: { sido: '대전광역시', sigungu: '유성구' }, G5: { revenue_main: 'overseas_b2c_appstore', revenue_second: 'domestic_b2c_appstore' }, A1: { age: 30 }, A1a: { military_months: 21 }, A2: { industry: 'game_dev_supply' }, A3: { co_business: 'solo' }, C1: { b2b_collection: 'other', customer_kr_pe: 'no' }, C2: { outsource_main: 'overseas_individual', outsource_second: 'none' }, C2b: { ovs_place: 'abroad_only', ovs_deliverable: 'custom_work' }, C2c: { ovs_country: '일본' }, C3: { rnd: 'no' }, A6: { venture_status: 'no' } },
  Q5: { G1: { situation: 'pre_corp' }, G2: { origin: 'new' }, G3: { start_date: '2026-12-21' }, G4: { sido: '경기도', sigungu: '성남시' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 44 }, A1a: { military_months: 0 }, A2: { industry: 'management_consulting' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'yes' }, A5: { revenue_y1: 0, revenue_y2: 200000000 }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'unknown' }, C3: { rnd: 'no', stock_option: 'no' }, A6: { venture_status: 'unknown' } }
};
/** Q4는 청년이라 연도별 매출 질문이 나오지 않는다. 대화 중 말한 매출을 prefill로 넘긴 경우 */
export const Q4_PREFILL = { prefill: [{ question_id: 'A5', answer: { revenue_y1: 70000000, revenue_y2: 150000000 }, user_quote: '올해 매출은 7,000만원, 내년은 1억5,000만원 정도 예상해요.' }] };

export { startInterview, answerInterview, getInterviewReport };
