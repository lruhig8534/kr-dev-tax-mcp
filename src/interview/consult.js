// @ts-check
// request_interview_consult: 끝난 인터뷰의 진단서 요약을 상담 접수 서버로 보낸다.
// 이용자가 직접 요청하고 두 동의(수집·이용, 국외 이전)를 각각 직접 했을 때만 전송한다.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { schema, validate } from '../schema.js';
import { disclaimer } from '../output.js';
import { consultEnabled, collectConsent, postConsult, OPERATOR_HEADER, TOPIC_LABELS, consultTitle, consultQuestion, operatorContent, CONSENT_PROPS, FAIL_GUIDE, UNCONFIRMED_REPEAT, ALREADY_SENDING, LEDGER_FULL, newLedger, clip, hashKey, normalizeContact } from '../consult.js';
import { plan, labelOf, regionOf, regionLabel, REAL_SIDO } from './flow.js';
import { TREE, respond, resolveState } from './index.js';
import { normalizeSido } from '../calc/region.js';
import { consultFeeLine } from './fees.js';
import { validNow, isBadNow } from '../dates.js';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
export const HEADER = OPERATOR_HEADER;
const SITUATIONS = { pre_ind: '개인 창업 예정', pre_corp: '법인 설립 예정', pre_undecided: '창업 형태 고민', run_ind: '개인 운영·법인전환 고민', run_ind_stay: '개인사업 유지', run_corp: '법인 운영 중', ind_to_corp: '개인사업 법인전환' };
export const buildConsultTitle = v => consultTitle(v.focus || v.topic || 'all', SITUATIONS[v.situation] || '상황 확인 전', REAL_SIDO(v.sido) ? normalizeSido(v.sido) : '지역 확인 전');
// 진단서 안의 다른 절을 찾아보라는 문장은 운영자 메일에 옮기지 않는다.
const standalone = text => String(text || '').split(/(?<=[.!?])\s+/).filter(x => !/[①②③④⑤⑥⑦⑧⑨]|__(?:N)__/.test(x)).join(' ').trim();

export const interviewConsultSchema = schema({
  session_id: { type: 'string', minLength: 1, maxLength: 20, description: '진단서까지 끝난 인터뷰의 session_id(이 값을 넣으세요)' },
  state: { type: 'string', minLength: 1, maxLength: 20000, description: '예비 값. 세션을 찾지 못할 때만 마지막 응답의 state를 넣습니다.' },
  ...CONSENT_PROPS,
  message: { type: 'string', maxLength: 1000, description: '이용자가 추가로 묻고 싶은 내용(선택)' }
});

/** 같은 state의 중복 전송 방지(프로세스 메모리 기준). 접수 확인 불가(unconfirmed)도 남겨 다시 보내지 않는다. */
const SUBMITTED = newLedger();
/** 송신본 장부: 실제 송신본(가림·절단 뒤)+정규화 연락처+출처. 다른 세션의 같은 송신본도 막는다(TTL·한도 규칙은 같다). */
const SENT_CONTENT = newLedger();
export const _resetSubmitted = () => { SUBMITTED.clear(); SENT_CONTENT.clear(); };
export const _interviewLedgerForTest = () => SUBMITTED;
/** @param {string} s */
const keyOf = s => createHash('sha256').update(s).digest('hex');

/**
 * 전송 본문. 판단에 필요한 요약만 넣는다(생년월일·주소 상세·이름 등은 넣지 않는다).
 * @param {any} rep 진단서 응답 @param {any} vars 파생 상태 @param {string|undefined} message @param {any} rules
 */
export function buildConsultContent(rep, vars, message, rules) {
  const v = vars;
  const R = rep.engine_outputs.reduction.find((/** @type {any} */ x) => x.main)?.output;
  const youth = R?.result?.youth;
  const lines = [HEADER, '', '[이용자 요청]', `- 관심 주제: ${TOPIC_LABELS[v.focus || v.topic || 'all'] || '전체 진단'}`];
  if (['run_ind', 'ind_to_corp'].includes(v.situation)) lines.push('- 맡기고 싶은 일의 신호: 법인전환 고민');
  const question = consultQuestion(message);
  if (/세무(?:대리인|사)(?:이|가|은|는)?\s*(?:있|계십)|기존\s*세무(?:대리인|사)(?!\s*(?:이|가|은|는)?\s*없)/.test(question)) lines.push('- 맡기고 싶은 일의 신호: 기존 세무대리인 있음(이용자 질문 참고)');
  const requestEnd = lines.length;
  lines.push('', '[요약]');
  const add = (k, val) => { if (val) lines.push(`- ${k}: ${val}`); };
  add('상황', v.situation ? labelOf(TREE, 'situation', v.situation) : '확인 전');
  add('시작 방식', v.origin ? labelOf(TREE, 'origin', v.origin) : null);
  add('창업일(예정일)', 'start_date' in v ? v.start_date || '모름' : null);
  if ('sido' in v) add('지역', REAL_SIDO(v.sido) ? `${normalizeSido(v.sido)} (${regionLabel(regionOf(rules, { sido: v.sido, sigungu: v.sigungu }))})` : '확인 전');
  add('청년 여부', youth ? (v.age === null ? '나이 미응답(비청년 기준 계산)' : youth.is_youth === null ? '경우별(확인 필요)' : youth.is_youth ? '청년' : '청년 아님') : '확인 전');
  add('업종', v.industry ? [v.industry, v.industry_second].filter(x => x && x !== 'none').map(x => labelOf(TREE, 'industry', x)).join(', ') : null);
  const rev = (v.revenue_list || [v.revenue_main, v.revenue_second]).filter(x => x && x !== 'none');
  if (rev.length) add('매출 형태', rev.map(x => labelOf(TREE, 'revenue_main', x)).join(', '));
  const money = x => typeof x === 'number' ? x.toLocaleString('ko-KR') + '원' : '모름';
  if ('annual_profit' in v) add('연 순이익 답', money(v.annual_profit));
  for (const [field, label] of [['revenue_y1', '첫해/올해 매출 답'], ['revenue_y2', '다음해 매출 답']]) if (field in v) add(label, money(v[field]));
  const outs = (v.outsource_list || [v.outsource_main, v.outsource_second]).filter(Boolean);
  add('외주 상대', outs.length ? outs.map(x => labelOf(TREE, 'outsource_main', x)).join(', ') : '미응답');
  if (v.withholding_done || outs.includes('kr_individual_freelancer')) add('프리랜서 원천징수', v.withholding_done ? labelOf(TREE, 'withholding_done', v.withholding_done) : v.stage === 'pre' ? '미응답(사업자등록 전이면 등록 후 확인)' : '미응답');
  lines.push('', '[진단 결과]', standalone(rep.report.conclusion));
  if (rep.report.consult_traps.length) add('핵심 함정', rep.report.consult_traps.map(x => standalone(x.title)).filter(Boolean).join(' / '));
  lines.push('', '[먼저 확인할 것]');
  rep.report.assumptions_top.forEach((a, i) => lines.push(`${i + 1}. ${a.item}`));
  lines.push('', '[요금 안내 기준]', rep.report.consult.fees ? consultFeeLine(TREE, rep.report.consult.fees) : '월 기장료 안내 없음');
  const source = `DEV-MCP-INTERVIEW-${v.topic || 'all'}`;
  const basis = `\n\n[기준] 규칙 기준일 ${rules.as_of}, ${pkg.name} ${pkg.version}, 인터뷰 ${rep.asked_count}문항, 출처 코드 ${source}`;
  // 질문을 앞에 배치하면서도 길이 초과 시 기준·요금·확인 항목을 보존한다.
  // 기준 줄은 따로 넘겨 먼저 확보한다(길이가 넘쳐도 잘리지 않음).
  const rest = '\n' + lines.slice(requestEnd).join('\n');
  const before = lines.slice(0, requestEnd).join('\n') + '\n- 추가 질문: ';
  return operatorContent(before, question, rest, basis);
}

/**
 * @param {any} args
 * @param {{rules:any, now?:Date, env:Record<string,string|undefined>, fetchImpl?:typeof fetch, elicit?:(p:any)=>Promise<any>, protocolVersion?:string, timeoutMs?:number}} ctx
 */
export async function requestInterviewConsult(args, ctx) {
  // 기준 시각은 한 요청에서 한 번만 정한다. 잘못된 값이면 현재 시각으로 대체하고 now_replaced로 남긴다.
  const nowRaw = ctx.now;
  const out = await consultOnce(args, ctx, validNow(nowRaw));
  return isBadNow(nowRaw) ? { ...out, now_replaced: true } : out;
}

/** @param {any} args @param {any} ctx @param {Date} now */
async function consultOnce(args, ctx, now) {
  const TOOL = 'request_interview_consult';
  const asOf = ctx.rules.as_of;
  const fail = (/** @type {string} */ message, /** @type {string[]} */ fixes, /** @type {any} */ extra = {}) => ({ tool: TOOL, sent: false, error: { message, fixes }, ...extra, disclaimer: disclaimer(asOf) });
  if (!consultEnabled(ctx.env)) return fail('상담 전송 기능이 꺼져 있습니다.', ['이 설치본에서는 상담 접수를 보낼 수 없습니다. 진단서는 그대로 이용하실 수 있습니다.']);
  const errors = validate(args, interviewConsultSchema);
  if (errors.length) return fail('입력값을 확인해 주세요.', errors);
  const dec = resolveState(args, ctx);
  if ('error' in dec) return fail(dec.error, ['직전 응답의 session_id를 넣거나, 서버가 다시 시작됐다면 마지막 state를 함께 넣어 주세요. 둘 다 안 되면 start_interview로 다시 시작해 주세요.']);
  // 같은 인터뷰(세션과 답이 같은 상태)로는 한 번만 접수한다(같은 세션의 동시 폼 방지). 다른 세션의 같은 송신본은 아래 송신본 장부가 막는다.
  const key = keyOf(JSON.stringify({ sid: dec.state.sid, a: dec.state.a, k: dec.state.k, m: dec.state.m }));
  if (SUBMITTED.get(key)?.status === 'sending') return fail('이미 전송 중입니다.', [ALREADY_SENDING], { status: 'already_sending' });
  if (SUBMITTED.get(key)?.status === 'unconfirmed') return fail('앞선 상담 신청이 접수됐는지 확인하지 못했습니다.', [UNCONFIRMED_REPEAT], { status: 'receipt_unconfirmed', guide: FAIL_GUIDE });
  if (SUBMITTED.has(key)) return { tool: TOOL, sent: true, status: 'already_submitted', consult_id: SUBMITTED.get(key)?.consult_id, message: '이 진단서로 이미 상담 신청을 접수했습니다. 다시 보내지 않았습니다. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.', disclaimer: disclaimer(asOf) };
  const rctx = { rules: ctx.rules, now, env: ctx.env, consultEnabled: true };
  const p = plan(TREE, dec.state, { rules: ctx.rules, now });
  if (p.next) return fail('아직 진단서가 없습니다.', ['남은 질문에 모두 답해 진단서를 받은 뒤 상담을 신청할 수 있습니다.']);
  const rep = respond(dec.state, rctx, 'get_interview_report');
  if (!SUBMITTED.set(key, { status: 'sending' })) return fail('상담 신청 미전송', [LEDGER_FULL], { status: 'busy' });
  /** @type {string|null} 이 호출이 송신본 장부에 등록한 키 */
  let ckey = null;
  try {
    const cc = await collectConsent(args, ctx, '이 진단서를 공인회계사 임지훈에게 보내 상담을 신청합니다. 아래 안내를 확인하시고 연락처를 입력해 주세요.');
    if (!cc.ok) {
      if (cc.status === 'consent_required') return { tool: TOOL, status: cc.status, message: cc.message, notice: cc.notice, instruction: cc.instruction, disclaimer: disclaimer(asOf) };
      return fail(cc.message, [cc.message], { status: cc.status, ...(cc.notice ? { notice: cc.notice, instruction: cc.instruction } : {}) });
    }
    const content = clip(buildConsultContent(rep, p.vars, cc.message, ctx.rules));
    const trigger_id = buildConsultTitle(p.vars);
    // 송신본 기준 중복 확인과 전송 중 등록은 fetch 전에 await 없이 한 번에 한다.
    ckey = hashKey({ content, contact: normalizeContact(cc.contact), source: `DEV-MCP-INTERVIEW-${p.vars.topic || 'all'}` });
    const prev = SENT_CONTENT.get(ckey);
    if (prev?.status === 'sending') { ckey = null; return fail('이미 전송 중입니다.', [ALREADY_SENDING], { status: 'already_sending' }); }
    if (prev?.status === 'unconfirmed') { ckey = null; return fail('앞선 상담 신청이 접수됐는지 확인하지 못했습니다.', [UNCONFIRMED_REPEAT], { status: 'receipt_unconfirmed', guide: FAIL_GUIDE }); }
    if (prev?.status === 'submitted') { ckey = null; return { tool: TOOL, sent: true, status: 'already_submitted', consult_id: prev.consult_id, message: '이 진단서로 이미 상담 신청을 접수했습니다. 다시 보내지 않았습니다. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.', disclaimer: disclaimer(asOf) }; }
    if (!SENT_CONTENT.set(ckey, { status: 'sending' })) { ckey = null; return fail('상담 신청 미전송', [LEDGER_FULL], { status: 'busy' }); }
    const r = await postConsult({ content, contact: cc.contact, name: cc.name, trigger_id }, ctx);
    if (!r.ok && r.status === 'receipt_unconfirmed') { SUBMITTED.set(key, { status: 'unconfirmed' }); SENT_CONTENT.set(ckey, { status: 'unconfirmed' }); }
    if (!r.ok) return fail('상담 신청을 전송하지 못했습니다.', [r.reason], { status: r.status || 'send_failed', guide: FAIL_GUIDE, report_markdown: rep.report_markdown });
    SUBMITTED.set(key, { status: 'submitted', consult_id: r.consult_id });
    SENT_CONTENT.set(ckey, { status: 'submitted', consult_id: r.consult_id });
    return {
      tool: TOOL, sent: true, status: 'submitted', consult_id: r.consult_id, trigger_id, consent_via: cc.via,
      message: `상담 신청을 접수했습니다${r.consult_id ? `(접수 번호 ${r.consult_id})` : ''}. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.`,
      disclaimer: disclaimer(asOf)
    };
  } finally {
    if (SUBMITTED.get(key)?.status === 'sending') SUBMITTED.delete(key);
    if (ckey && SENT_CONTENT.get(ckey)?.status === 'sending') SENT_CONTENT.delete(ckey);
  }
}
