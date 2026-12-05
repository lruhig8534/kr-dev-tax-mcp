import { parseDate, addYears, iso, seoulToday, fiscalYearLabel } from '../dates.js';
export function ventureAlternative(a, now, years = []) {
  const start = parseDate(a.startup_date);
  const deadline = [iso(addYears(start, 3)), '2027-12-31'].sort()[0];
  const date = a.venture_confirm_date?.length === 7 ? `${a.venture_confirm_date}-01` : a.venture_confirm_date;
  const confirmed = a.venture_confirmed === 'yes' && date && parseDate(date) && date <= seoulToday(now) && date >= a.startup_date && date <= deadline;
  const ex = a.exclusion_answers || {};
  const excluded = ['succession','reopened_same','expansion'].some(k => ex[k] === 'yes') || ['crypto_trading_brokerage','excluded_professional','video_room','news_provision'].includes(a.industry) || a.is_sme === 'no';
  const late = !confirmed && seoulToday(now) > deadline;
  const industryReview = ['other','other_info_comm','education_service'].includes(a.industry);
  const available = excluded || late || (date && !confirmed) ? 'no' : ex.converted_from_sole_prop === 'yes' || industryReview ? 'review' : confirmed ? 'likely' : 'conditional';
  // 법인은 사업연도(종료연도 라벨)로 감면 엔진의 과세연도와 맞춘다.
  const fye = a.entity_type === 'corporation' ? (a.fiscal_year_end_month || 12) : 12;
  const year = fiscalYearLabel(confirmed ? date : a.startup_date, fye);
  return { available, deadline, deadline_basis: '제6조② 본문', rate: 0.5, rate_source: '제6조제2항',
    period_rule: '확인받은 날 이후 최초로 소득이 발생한 과세연도부터 그 다음 과세연도 개시일부터 4년 이내에 끝나는 과세연도까지',
    assumed_years: Array.from({length:5},(_,i)=>String(year+i)),
    assumptions: confirmed ? [fye === 12 ? `소득이 확인받은 해(${year}년)에 처음 생긴다고 가정했습니다.` : `소득이 확인받은 날이 속한 사업연도(${year}년 종료분)에 처음 생긴다고 가정했습니다.`] : [],
    compare: Array.from({length:5},(_,i)=>{ const y=String(year+i), main=years.find(x=>x.year===y); const r=main?.rate ?? 0; const conditional=main?.rate_if_revenue_at_most; return {year:y,rate_main:r,rate_venture:0.5,higher:r>0.5?'main':r===0.5||conditional===0.5?'same':conditional>0.5?'depends_on_revenue':'venture',note:main?.conditional?'제6조⑥은 수입금액이 1억4백만원 이하인 해에만 적용됩니다.':''}; }),
    conflicts:['제1항을 적용받는 경우 제2항은 적용하지 않습니다(②단서).','제2항을 적용받으면 제6항 제외(⑥단서)'],
    notes:['벤처확인 감면 50%는 최저한세 대상입니다(제132조①4호·②4호).','과세연도별 감면세액 합계는 5억원을 넘지 못합니다(제6조⑬).','벤처기업 확인이 취소되면 취소일이 속하는 과세연도부터 감면이 중단됩니다. 유효기간이 만료되면 만료일이 속하는 과세연도부터 중단되지만, 과세연도 종료일 현재 다시 확인받았다면 만료에 따른 중단에서 제외됩니다(제6조②1·2호).','시행령 제5조④ 기업 요건과 같은 조⑤ 연구개발비 비율 유지 요건을 충족하는지 살펴보세요.','과세표준신고 때 세액감면신청서를 내야 합니다(제6조⑫).'],
    unverified:['①에서 ②로 옮길 수 있는 시점과 연도별 선택 가능 여부를 살펴보세요(법인세과-1301은 2009년 회신).','벤처기업법 제2조의2 요건과 확인 절차를 살펴보세요(원문 미조회).','사전-2026-법규소득-0322[법규과-750] 회신 뒷부분(2025.1.1. 이후 확인분 관련) 내용','조특법 제6조 2027-01-01 시행판 ② 전문 대조','사업 개시일의 정확한 날짜와 3년 계산 방법을 검토받으세요.',...(ex.converted_from_sole_prop==='yes'?['조특법 제31조·제32조의 법인전환 요건을 검토받으세요(원문 미조회).']:[]),...(industryReview?['감면 대상 업종의 한국표준산업분류와 시행령 제5조④ 기업 요건을 대조해 보세요.']:[])],
    reason: late?'deadline':excluded?'excluded':date&&!confirmed?'confirmation_date':null };
}
