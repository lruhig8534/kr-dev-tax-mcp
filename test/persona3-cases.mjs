// 3차 페르소나 시험(2026-12-02) 조건. 답은 보고서 대화 기록에서 옮겼고, 묻지 않은 질문은 「잘 모르겠어요」로 답한다.
import { runPath } from './interview-helpers.mjs';

export const R3P = {
  R1: { G0: { focus: 'all' }, G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2026-08-03' }, G4: { sido: '경기도', sigungu: '수원시' }, G5: { revenue_types: ['domestic_b2b', 'consulting_education'] }, A1: { age: 41 }, A2: { industry: 'system_integration' }, A5: { revenue_y1: 120000000, revenue_y2: 200000000 }, B1: { annual_profit: 90000000 }, B2: { ceo_salary: null, dependents: null }, C2: { outsourcing_types: ['none'] } },
  R2: { G0: { focus: 'all' }, G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2025-03-04' }, G4: { sido: '서울특별시', sigungu: '성동구' }, G5: { revenue_types: ['domestic_b2c_appstore', 'overseas_b2c_appstore'] }, A1: { age: 31 }, A2: { industry: 'software_dev_supply' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'yes' }, C2: { outsourcing_types: ['none'] }, C3: { rnd: 'yes', stock_option: 'granted' }, A6: { venture_status: 'confirmed', venture_date: '2025-09' } },
  R3: { G0: { focus: 'all' }, G1: { situation: 'pre_ind' }, G2: { origin: 'new' }, G3: { start_date: '2026-12-14' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, G5: { revenue_types: ['overseas_b2c_web_stripe'] }, A1: { age: 26 }, A2: { industry: 'software_dev_supply' }, A3: { co_business: 'solo' }, C1c: { pg_currency: 'krw', pg_payer: 'unknown' }, C2: { outsourcing_types: ['none'] }, C3: { rnd: 'no' } },
  R4: { G0: { focus: 'reduction' }, G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2024-05-02' }, G4: { sido: '경기도', sigungu: '화성시' }, G5: { revenue_types: ['domestic_b2b', 'consulting_education'] }, A1: { age: 46 }, A2: { industry: 'programming', industry_second: 'education_service' }, A5: { revenue_y1: 600000000, revenue_y2: null }, C2: { outsourcing_types: ['kr_individual_freelancer'] }, C2a: { withholding_done: 'yes' }, A6: { venture_status: 'no' } },
  R5: { G1: { situation: 'run_ind' }, B0: { current_reduction_rate: 'unknown' }, G3: { start_date: '2023-01-02' }, G4: { sido: '대구광역시', sigungu: '수성구' }, A1: { age: 38 }, A1a: { military_months: 0 }, B1: { annual_profit: 140000000 }, B2: { ceo_salary: 60000000, dependents: 2 }, B3: { corp_extra_cost: null, retained_plan: 'retain' } }
};
export const R2_PREFILL = { prefill: [{ question_id: 'B1', answer: { annual_profit: -50000000 }, user_quote: '올해 매출은 1억5천인데 순이익은 5천만원 적자예요.' }] };

/** 표에 없는 질문은 「잘 모르겠어요」로 답한다. ctxOver로 상담 전송 켜짐 등을 넘긴다. */
export const runR = (name, topic = 'all', start = {}, ctxOver) => runPath(r => {
  const a = R3P[name][r.question_id];
  if (a !== undefined) return a;
  return Object.fromEntries(r.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : f.type === 'boolean' ? false : null]));
}, topic, start, ctxOver);
