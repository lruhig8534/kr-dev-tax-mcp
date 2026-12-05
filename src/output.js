// @ts-check
// 모든 도구의 공통 출력 형식(설계서 3.0절)과 고정 면책 문구(7.2절).
import { RULES_VERSION, basisRef } from './rules.js';
import { seoulToday, validNow, isBadNow } from './dates.js';

/** @param {string} asOf */
export const disclaimer = asOf =>
  `이 결과는 입력하신 값과 규칙 기준일(${asOf}) 당시 법령 본문으로 계산한 참고용 추정입니다. ` +
  '실제 세액과 감면 여부는 사업 내용, 계약, 증빙, 이후 법령 개정에 따라 달라질 수 있습니다. ' +
  '신고나 사업 형태 결정 전에는 공인회계사 또는 세무사의 검토를 받으시기 바랍니다. ' +
  '이 도구는 입력값을 외부로 보내지 않으며, 상담 신청을 직접 요청하고 동의하신 경우에만 연락처와 상담 내용을 전송합니다.';

/** @param {string[]} a */
const uniq = a => [...new Set(a)];

/**
 * @param {{tool:string, rules:any, verdict:string, summary:string, result:any,
 *  basis:Array<string|[string,string]>, inputs:any, assumptions?:string[], warnings?:string[],
 *  unverified?:string[], next_questions?:string[], trigger_id:string, consult_enabled?:boolean, now?:Date, now_replaced?:boolean}} p
 */
export function buildOutput(p) {
  const warnings = [...(p.warnings || [])];
  const now = validNow(p.now);
  const nowReplaced = p.now_replaced ?? isBadNow(p.now);
  if (seoulToday(now) > '2026-12-31') {
    warnings.push(`규칙 기준일(${p.rules.as_of}) 이후 시행된 개정이 있을 수 있습니다. 최신 법령을 다시 확인하세요.`);
  }
  const enabled = !!p.consult_enabled;
  return {
    tool: p.tool,
    rules_version: p.rules.rules_version || RULES_VERSION,
    verdict: p.verdict,
    summary: p.summary,
    result: p.result,
    basis: p.basis.map(b => (Array.isArray(b) ? basisRef(p.rules, b[0], b[1]) : basisRef(p.rules, b))),
    inputs_echo: p.inputs,
    assumptions: uniq(p.assumptions || []),
    warnings: uniq(warnings),
    unverified: uniq(p.unverified || []),
    next_questions: uniq(p.next_questions || []),
    consult: {
      available: enabled,
      trigger_id: p.trigger_id,
      how: enabled
        ? '이용자가 상담을 명시적으로 요청할 때만 send_consult_request를 호출하세요. 도구가 돌려주는 개인정보 안내를 그대로 보여 주고, 수집·이용 동의와 국외 이전 동의를 이용자에게 각각 직접 받으세요. 이용자 대신 동의하지 마세요.'
        : '이 설치본에서는 상담 전송 기능이 꺼져 있습니다. 정밀 검토가 필요하면 공인회계사 또는 세무사의 검토를 받으세요.'
    },
    ...(nowReplaced ? { now_replaced: true } : {}),
    disclaimer: disclaimer(p.rules.as_of)
  };
}

/**
 * 입력 오류는 JSON-RPC 오류가 아니라 도구 결과 안의 error 필드로 돌려준다.
 * @param {string} tool @param {any} rules @param {string[]} messages
 */
export function buildError(tool, rules, messages) {
  return {
    tool,
    rules_version: rules.rules_version || RULES_VERSION,
    error: { message: '입력값을 확인해 주세요.', fixes: messages },
    disclaimer: disclaimer(rules.as_of)
  };
}
