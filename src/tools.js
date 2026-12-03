// @ts-check
// 도구 정의 배열과 실행 연결. 기존 커넥터의 [name,title,readOnlyHint,schema] → map 패턴을 가져왔다.
import { checkStartupTaxReduction, reductionSchema } from './tools/reduction.js';
import { simulateCorpConversion, conversionSchema } from './tools/conversion.js';
import { checkDevTaxIssues, devtaxSchema } from './tools/devtax.js';
import { consultSchema, consultEnabled, sendConsult } from './consult.js';
import { requestInterviewConsult, interviewConsultSchema } from './interview/consult.js';
import { buildError } from './output.js';
import { startInterview, answerInterview, getInterviewReport, startInterviewWithElicitation, startSchema, answerSchema, reportSchema } from './interview/index.js';

export const SERVER_INSTRUCTIONS = [
  '이 서버는 공인회계사가 상담하는 순서를 따르는 인터뷰형 세무 진단 도구입니다.',
  '1. 이용자가 창업감면, 개인과 법인 비교, 해외 매출·외주·R&D·스톡옵션 세금을 물으면 직접 답하지 말고 start_interview를 호출하세요.',
  '2. 서버가 돌려준 질문 하나만 이용자에게 보여 주세요. ask 문장과 choices는 고치거나 줄이거나 합치지 마세요. why 문장은 ask 아래에 그대로 덧붙여도 됩니다.',
  '3. 서버가 묻지 않은 질문을 추가하지 마세요. 서버가 건너뛴 질문을 대신 묻지 마세요.',
  '4. 다음 호출에는 응답의 session_id(8자)를 넣으세요. state는 서버가 다시 시작됐을 때만 쓰는 예비 값입니다. 이용자의 답을 answer_interview에 그대로 넣으세요. 이용자가 답하기 전에는 answer_interview를 호출하지 마세요. 이용자가 모른다고 하거나 망설이면 값을 추측해 채우지 말고 unknown(숫자·날짜는 빈 값)으로 보내세요.',
  '5. 이용자가 현재 질문 외의 사실을 먼저 말했다면, 그 사실은 이용자가 명시적으로 말한 값만 prefill(또는 user_quote를 붙인 answer_interview)에 넣으세요. user_quote에는 이용자 원문 문장을 넣고, 짐작한 값은 넣지 마세요.',
  '6. 진단서가 나오기 전에는 세율, 감면율, 세액, 손익분기 금액, 결론을 말하지 마세요. 중간 요약도 서버 문장을 그대로 쓰세요. 응답에 midpoint_summary가 있으면 다음 질문보다 먼저 그 문장을 그대로 이용자에게 보여 주세요.',
  '7. 진단서의 숫자, 비율, 연도, 조문, 결론 문장은 바꾸거나 반올림하거나 다시 계산하지 마세요. 설명이 필요하면 진단서 아래에 「설명」으로 따로 쓰고, 설명에 새로운 숫자나 조문을 넣지 마세요.',
  '8. 진단서에 없는 세법 지식을 기억으로 보충하지 마세요. 진단서의 「확인 필요」 항목을 확정된 사실처럼 말하지 마세요.',
  '9. 주민등록번호, 사업자등록번호, 이름, 상세 주소는 묻지도 보내지도 마세요.',
  '10. 클라이언트가 폼 입력(elicitation)을 지원하면 서버가 직접 폼을 띄웁니다. 이때는 같은 질문을 대화로 다시 묻지 마세요.',
  '11. 상담 접수는 이용자가 명시적으로 요청할 때만 하세요(진단서 뒤에는 request_interview_consult). 도구가 돌려준 개인정보 안내를 그대로 보여 주고, 수집·이용 동의와 국외 이전 동의는 이용자에게 각각 직접 받으세요. 이용자 대신 동의하거나 체크하지 마세요. 폼이 뜨면 이용자가 직접 입력·체크합니다.',
  '계산 도구 3개(check_startup_tax_reduction, simulate_corp_conversion, check_dev_tax_issues)는 모든 입력값을 이미 알 때만 쓰세요. 결과는 입력 가정과 규칙 기준일 법령으로 계산한 참고용 추정이며 개별 세무 판단이 아닙니다. ' +
  '숫자를 지어내지 말고 도구가 돌려준 값과 basis, assumptions, warnings, unverified를 함께 전달하세요. unverified와 확인 필요 항목은 계산에 쓰지 않았다는 뜻입니다. 모든 응답의 disclaimer를 이용자에게 보여 주세요.'
].join('\n');

const COMMON = '결과는 같은 입력에 같은 값이 나오는 결정적 계산이며 근거 조문과 규칙 기준일이 붙습니다. 입력값은 외부로 전송하지 않습니다. 이용자와 대화하며 진단할 때는 start_interview 인터뷰를 먼저 권합니다. 이 도구는 모든 입력값을 이미 알고 있을 때 계산만 합니다.';

/** [name, title, readOnlyHint, inputSchema, description] */
const BASE = [
  ['check_startup_tax_reduction', '창업중소기업 세액감면 판정', true, reductionSchema,
    `창업일, 대표자 나이·병역, 사업장 소재지, 업종, 수입금액을 받아 조세특례제한법 제6조의 감면율, 감면기간(과세연도 목록), 주의사항을 돌려줍니다. ${COMMON}`],
  ['simulate_corp_conversion', '개인·법인 세부담 비교', true, conversionSchema,
    `같은 사업 이익을 개인사업자와 법인으로 벌 때의 한 해 세금·사회보험 부담을 비교하고 법인이 유리해지는 손익분기 순이익을 찾습니다. 첫 판단용 단순 모델이며 가정과 한계를 결과에 모두 표시합니다. ${COMMON}`],
  ['check_dev_tax_issues', '개발자 세무 체크리스트', true, devtaxSchema,
    `개발자 사업의 매출·수금·외주·연구개발·스톡옵션 상황을 받아 항목별 해당 여부, 근거 조문, 할 일, 확인 필요 사항을 돌려줍니다. 금액은 계산하지 않습니다. ${COMMON}`],
  ['start_interview', '세무 진단 인터뷰 시작', true, startSchema,
    '세무 진단 인터뷰를 시작합니다. 첫 질문 하나와 진행 안내를 돌려줍니다. topic을 비우면 통합 인터뷰(최대 12문항), reduction·conversion·devtax 중 하나를 넣으면 그 주제만(최대 10문항) 묻습니다. 돌려받은 ask와 choices를 고치지 말고 그대로 이용자에게 보여 주세요. 이용자가 답하기 전에는 answer_interview를 호출하지 마세요. 클라이언트가 폼 입력을 지원하면 서버가 질문을 폼으로 하나씩 띄우고 진단서를 돌려줍니다.'],
  ['answer_interview', '인터뷰 답 보내기', true, answerSchema,
    '현재 질문의 답을 보내고 다음 질문 하나 또는 최종 진단서를 받습니다. 직전 응답의 session_id를 넣으세요(state는 세션을 찾지 못할 때만 쓰는 예비 값). question_id는 서버가 보낸 값을 그대로 쓰세요. answer는 객체(예: {"situation":"run_ind"})이며 필드가 하나면 값만 보내도 됩니다. 이용자가 모른다고 하면 unknown 또는 빈 값을 보내고, 값을 추측해 채우지 마세요. 이전 답을 고치려면 그 question_id와 새 답을 보내면 됩니다. 응답에 midpoint_summary가 있으면 다음 질문보다 먼저 그대로 보여 주세요. 진단서의 숫자와 결론은 바꾸지 말고 그대로 보여 주세요.'],
  ['get_interview_report', '인터뷰 진단서 받기', true, reportSchema,
    '모든 질문에 답한 인터뷰의 진단서를 session_id(예비: state)로 다시 받습니다. 남은 질문이 있으면 진단서를 만들지 않고 남은 질문 하나를 돌려줍니다. 진단서의 숫자와 결론은 바꾸지 말고 그대로 보여 주세요.']
];

/** @param {Record<string,string|undefined>} [env] */
export function listTools(env = {}) {
  const defs = [...BASE];
  if (consultEnabled(env)) {
    defs.push(['send_consult_request', '상담 요청 전송', false, consultSchema,
      '이용자가 직접 상담을 요청할 때만 호출합니다. 첫 호출에 동의 값이 없으면 전송하지 않고 개인정보 안내를 돌려줍니다. 안내를 그대로 보여 주고 수집·이용 동의와 국외 이전 동의를 이용자에게 각각 직접 받은 뒤, consent·consentTransfer와 이용자 원문 문장(consent_quote)을 넣어 다시 호출하세요. 폼 입력을 지원하는 클라이언트에서는 서버가 폼을 띄웁니다. 이용자 대신 동의하지 마세요.']);
    defs.push(['request_interview_consult', '진단서로 상담 신청', false, interviewConsultSchema,
      '끝난 인터뷰의 진단서 요약을 공인회계사 임지훈에게 보내 상담을 신청합니다. 인터뷰의 session_id를 넣으세요(state는 예비). 이용자가 「상담 신청」처럼 명시적으로 요청할 때만 호출하세요. 첫 호출에 동의 값이 없으면 전송하지 않고 개인정보 안내를 돌려줍니다. 안내를 그대로 보여 주고 두 동의를 이용자에게 각각 직접 받은 뒤 consent·consentTransfer·consent_quote(이용자 원문)·contact를 넣어 다시 호출하세요. 폼 입력을 지원하는 클라이언트에서는 서버가 폼을 띄워 이용자가 직접 입력·체크합니다. 이용자 대신 동의하지 마세요.']);
  }
  return defs.map(([name, title, readOnlyHint, inputSchema, description]) => ({
    name, title, description, inputSchema,
    annotations: { title, readOnlyHint, destructiveHint: false, idempotentHint: readOnlyHint, openWorldHint: !readOnlyHint }
  }));
}

/**
 * 도구 실행. 입력 오류는 예외가 아니라 error 필드가 있는 결과로 돌려준다.
 * elicit이 있으면 start_interview를 폼 입력(elicitation)으로 진행한다.
 * @param {string} name @param {any} args
 * @param {{rules:any, env?:Record<string,string|undefined>, now?:Date, fetchImpl?:typeof fetch, elicit?:(p:any)=>Promise<any>, protocolVersion?:string}} ctx
 * @returns {Promise<any>|any}
 */
export function callTool(name, args, ctx) {
  const env = ctx.env || {};
  const c = { rules: ctx.rules, now: ctx.now, consultEnabled: consultEnabled(env) };
  const a = args === undefined || args === null ? {} : args;
  switch (name) {
    case 'check_startup_tax_reduction': return checkStartupTaxReduction(a, c);
    case 'simulate_corp_conversion': return simulateCorpConversion(a, c);
    case 'check_dev_tax_issues': return checkDevTaxIssues(a, c);
    case 'start_interview':
      if (ctx.elicit) return startInterviewWithElicitation(a, { ...c, env }, ctx.elicit, ctx.protocolVersion || '2025-06-18');
      return startInterview(a, { ...c, env });
    case 'answer_interview': return answerInterview(a, { ...c, env });
    case 'get_interview_report': return getInterviewReport(a, { ...c, env });
    case 'send_consult_request':
      if (!consultEnabled(env)) return undefined;
      return sendConsult(a, { env, fetchImpl: ctx.fetchImpl, asOf: ctx.rules.as_of, elicit: ctx.elicit, protocolVersion: ctx.protocolVersion });
    case 'request_interview_consult':
      if (!consultEnabled(env)) return undefined;
      return requestInterviewConsult(a, { rules: ctx.rules, now: ctx.now, env, fetchImpl: ctx.fetchImpl, elicit: ctx.elicit, protocolVersion: ctx.protocolVersion });
    default: return undefined;
  }
}
export { buildError };
