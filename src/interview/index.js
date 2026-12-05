// @ts-check
// 인터뷰 도구 3개(start_interview, answer_interview, get_interview_report)와 elicitation(form) 진행기.
import { schema, validate } from '../schema.js';
import { disclaimer } from '../output.js';
import { loadTree, plan, presentQuestion, normalizeAnswer, semanticCheck, midpointText, evaluate } from './flow.js';
import { encodeState, decodeState } from './state.js';
import { newSessionId, saveSession, loadSession } from './session.js';
import { runEngines } from './engines.js';
import { buildReport } from './report.js';
import { validNow, isBadNow } from '../dates.js';

export const TREE = loadTree();
export const TOPICS = ['all', 'reduction', 'conversion', 'devtax'];

const prefillItem = {
  type: 'object',
  properties: {
    question_id: { type: 'string', maxLength: 10, description: '질문 번호(예: G1, A1)' },
    answer: { description: '그 질문의 답 객체(필드 이름 → 값). G3에는 대화에서 말한 결산월(fiscal_year_end_month, 1~12), 사업자등록 신청일(apply_date, YYYY-MM-DD)도 넣을 수 있습니다. 따로 묻지 마세요.' },
    user_quote: { type: 'string', minLength: 1, maxLength: 500, description: '이용자가 대화에서 직접 말한 원문 문장(필수). 짐작한 값은 넣지 마세요.' }
  },
  required: ['question_id', 'answer', 'user_quote'],
  additionalProperties: false
};

export const startSchema = schema({
  topic: { type: 'string', enum: TOPICS, description: 'all(통합, 최대 12문항) 또는 reduction(창업감면)·conversion(개인·법인 비교)·devtax(개발자 매출·외주·R&D) 중 하나(최대 10문항). 비우면 all' },
  prefill: { type: 'array', maxItems: 20, items: prefillItem, description: '이용자가 대화에서 이미 직접 말한 사실만 넣습니다. user_quote에 이용자 원문 문장이 꼭 있어야 하며, 넣은 질문은 다시 묻지 않습니다.' }
});

const sessionProp = { type: 'string', minLength: 1, maxLength: 20, description: '직전 응답의 session_id(8자). 이 값을 넣으세요.' };
const stateProp = { type: 'string', minLength: 1, maxLength: 20000, description: '예비 값. 서버가 다시 시작돼 session_id로 이어지지 않을 때만 직전 응답의 state를 그대로 넣습니다.' };

export const answerSchema = schema({
  session_id: sessionProp,
  state: stateProp,
  question_id: { type: 'string', maxLength: 10, description: '서버가 보낸 question_id. 이전 답을 고치려면 그 질문 번호를 넣습니다.' },
  answer: { description: '답 객체(필드 이름 → 값). 예: {"situation":"run_ind"} 또는 {"ceo_salary":null,"dependents":1}. 필드가 하나면 값만 보내도 됩니다. 모르면 enum 필드는 unknown, 숫자·날짜는 빈 값({}도 됨)' },
  answers: { description: 'answer와 같습니다(별칭).' },
  user_quote: { type: 'string', maxLength: 500, description: '이용자가 아직 묻지 않은 질문의 답을 먼저 말했을 때 그 원문 문장(이때는 필수)' }
}, ['question_id']);

export const reportSchema = schema({
  session_id: sessionProp,
  state: stateProp
});

/** @typedef {{rules:any, now?:Date, env?:Record<string,string|undefined>, consultEnabled?:boolean}} Ctx */

/** @param {Ctx} ctx */
const FIXED = Symbol('fixed-now');
/**
 * 요청 기준 시각을 한 번만 정한다(이미 정한 ctx면 그대로 돌려준다). 잘못된 now는 현재 시각으로 대체하고 now_replaced로 표시한다.
 * @param {any} ctx @returns {any}
 */
const full = ctx => {
  if (ctx[FIXED]) return ctx;
  const raw = ctx.now;
  return { ...ctx, rules: ctx.rules, now: validNow(raw), consultEnabled: ctx.consultEnabled, now_replaced: isBadNow(raw), [FIXED]: true };
};
/** @param {any} fc */
const nowFlag = fc => (fc.now_replaced ? { now_replaced: true } : {});
const EXPECT = { tree_version: TREE.tree_version, rules_version: TREE.rules_version };

/** @param {string} tool @param {Ctx} ctx @param {string} message @param {string[]} fixes @param {string} [code] */
const fail = (tool, ctx, message, fixes, code) => ({ tool, rules_version: ctx.rules.rules_version, error: { message, fixes, ...(code ? { code } : {}) }, disclaimer: disclaimer(ctx.rules.as_of) });

/** @param {any} st */
const clone = st => JSON.parse(JSON.stringify(st));

/**
 * session_id 또는 state로 인터뷰 상태를 찾는다(session_id 우선, 없으면 state로 복구).
 * @param {any} args @param {Ctx} ctx
 * @returns {{state:any} | {error:string, code:string}}
 */
export function resolveState(args, ctx) {
  if (args.session_id !== undefined) {
    const s = loadSession(args.session_id);
    if (s) return { state: s };
    if (args.state === undefined) return { error: `세션(${String(args.session_id).slice(0, 20)})을 찾지 못했습니다. 서버가 다시 시작됐거나 2시간이 지났을 수 있습니다.`, code: 'session_not_found' };
  }
  if (args.state === undefined) return { error: '세션 정보가 없습니다. session_id를 넣어 주세요.', code: 'missing' };
  const dec = decodeState(args.state, EXPECT, ctx.env);
  if ('error' in dec) return dec;
  if (!dec.state.sid) dec.state.sid = newSessionId();
  saveSession(dec.state.sid, dec.state);
  return { state: dec.state };
}

const RESTART_FIX = ['직전 응답의 session_id를 넣어 다시 호출하세요. 서버가 다시 시작됐다면 직전 응답의 state를 그대로 함께 넣으면 이어집니다. 둘 다 안 되면 처음부터 다시 시작해 주세요: start_interview를 호출하세요.'];

/**
 * 다음 질문 또는 진단서를 만든다.
 * @param {any} state @param {Ctx} ctx @param {string} tool @param {Record<string,any>} [extra]
 */
export function respond(state, ctx, tool, extra = {}) {
  const fc = full(ctx);
  if (!state.sid) state.sid = newSessionId();
  saveSession(state.sid, state);
  const p = plan(TREE, state, fc);
  if (!p.next) return reportResponse(state, fc, tool, p, extra);
  const q = presentQuestion(TREE, p.next.id, p.next.d);
  // 남은 질문 수는 상한 기준으로 센다(조건부 질문이 나타나도 늘지 않고, 답할 때마다 1씩 준다).
  const remainingMax = Math.max(1, p.max - state.k.length);
  return {
    tool, type: 'question',
    session_id: state.sid,
    ...(extra.midpoint_summary ? { midpoint_summary: extra.midpoint_summary } : {}),
    question_id: q.question_id, ask: q.ask, fields: q.fields, choices: q.choices, why: q.why,
    progress: `${state.k.length + 1}/${p.max}`,
    progress_detail: { asked: state.k.length, max: p.max, remaining_estimate: remainingMax, remaining_now: p.remaining.length },
    ...extra,
    ...nowFlag(fc),
    agent_note: `${extra.midpoint_summary ? `${TREE.agent_notes.midpoint} ` : ''}${TREE.agent_notes.question} ${TREE.session_note}`,
    state: encodeState(state, ctx.env)
  };
}

/** @param {any} state @param {Ctx} ctx @param {string} tool @param {any} p @param {Record<string,any>} extra */
function reportResponse(state, ctx, tool, p, extra) {
  const fc = full(ctx);
  const E = runEngines(TREE, state, p, fc);
  const R = buildReport(TREE, state, p, E, fc);
  return {
    tool, type: 'report', rules_version: ctx.rules.rules_version,
    report_markdown: R.markdown,
    report: R.report,
    engine_outputs: {
      reduction: E.R.map((/** @type {any} */ x) => ({ entity: x.entity, region: x.region, main: !!x.main, output: x.out })),
      reduction_example: E.Rex.map((/** @type {any} */ x) => ({ entity: x.entity, output: x.out })),
      conversion: E.V ? E.V.rows.map((/** @type {any} */ r) => ({ ceo_salary: r.salary, corp_extra_cost: r.cost, retained_mode: r.mode, reduction: r.rates, primary: r.primary, output: { verdict: r.out.verdict, summary: r.out.summary, result: r.out.result } })) : [],
      devtax: E.D ? E.D.out : null
    },
    answers_echo: state.a,
    dropped_questions: p.dropped.map((/** @type {any} */ x) => x.id),
    asked_count: state.k.length,
    ...extra,
    ...nowFlag(fc),
    agent_note: `${TREE.agent_notes.report} ${TREE.report.confirm_agent_note} ${TREE.session_note}`,
    session_id: state.sid,
    state: encodeState(state, ctx.env),
    disclaimer: disclaimer(ctx.rules.as_of)
  };
}

/**
 * 답 하나를 반영한다. 반환: { state, reask?, notice?, midpoint?, error? }
 * @param {any} state0 @param {string} qid @param {any} raw @param {string|undefined} quote @param {Ctx} ctx
 */
export function applyAnswer(state0, qid, raw, quote, ctx, opts = { prefill: false, form: false }) {
  const fc = full(ctx);
  const state = clone(state0);
  const p = plan(TREE, state, fc);
  const q = TREE.questions[qid];
  const inc = TREE.topics[state.m].include;
  if (!q || (inc && !inc.includes(qid))) return { state, notice: `${qid}는 이 인터뷰에 없는 질문입니다. 현재 질문에 답해 주세요.` };
  const cur = p.next?.id;
  const vis = p.visible.find((/** @type {any} */ x) => x.id === qid);
  if (opts.prefill && !(vis && vis.answered)) {
    if (!quote || !quote.trim()) return { state, notice: `${qid}: user_quote(이용자 원문 문장)가 없어 받지 않았습니다.` };
    const d = vis ? vis.d : evaluate(TREE, state, fc).vars;
    const n = normalizeAnswer(TREE, qid, d, raw);
    if ('error' in n) return { state, notice: `${qid} 답을 받지 못했습니다. ${n.error}` };
    state.a[qid] = n.value;
    state.p[qid] = quote.slice(0, 500);
  } else if (qid === cur) {
    const n = normalizeAnswer(TREE, qid, p.next.d, raw, !!opts.form);
    if ('error' in n) return { state, reask: `${TREE.reask.type} ${n.error}` };
    const msg = semanticCheck(TREE, qid, n.value, p.next.d, fc);
    if (msg && !(state.r[qid] >= 1)) { state.r[qid] = 1; return { state, reask: msg }; }
    state.a[qid] = n.value;
    if (!state.k.includes(qid)) state.k.push(qid);
    delete state.p[qid];
  } else if (vis && vis.answered) {
    const n = normalizeAnswer(TREE, qid, vis.d, raw);
    if ('error' in n) return { state, notice: `${qid} 답을 고치지 못했습니다. ${n.error}` };
    state.a[qid] = n.value;
    if (!state.k.includes(qid)) delete state.p[qid];
    if (quote && !state.k.includes(qid)) state.p[qid] = quote.slice(0, 500);
  } else {
    if (!quote || !quote.trim()) return { state, notice: `지금 질문은 ${cur}입니다. 아직 묻지 않은 질문(${qid})의 답은 이용자가 직접 말한 경우에만 user_quote(이용자 원문 문장)와 함께 보낼 수 있습니다.` };
    const d = vis ? vis.d : evaluate(TREE, state, fc).vars;
    const n = normalizeAnswer(TREE, qid, d, raw);
    if ('error' in n) return { state, notice: `${qid} 답을 받지 못했습니다. ${n.error}` };
    state.a[qid] = n.value;
    state.p[qid] = quote.slice(0, 500);
  }
  /** @type {any} */
  const out = { state };
  const after = plan(TREE, state, fc);
  const mpAt = state.m === 'all' ? (TREE.limits.midpoint_after_all ?? TREE.limits.midpoint_after) : TREE.limits.midpoint_after;
  if (!state.ms && state.k.length >= mpAt && after.next) {
    state.ms = 1;
    out.midpoint = midpointText(TREE, after, fc);
  }
  return out;
}

/** @param {any} args @param {Ctx} ctx */
export function newState(args, ctx) {
  const topic = args.topic || 'all';
  /** @type {any} */
  const state = { v: 1, tv: TREE.tree_version, rv: ctx.rules.rules_version, m: topic, a: {}, k: [], p: {}, r: {}, ms: 0, sid: newSessionId() };
  /** @type {{accepted:string[], rejected:Array<{question_id:string, reason:string}>}} */
  const pre = { accepted: [], rejected: [] };
  for (const item of args.prefill || []) {
    const r = applyAnswer(state, item.question_id, item.answer, item.user_quote, ctx, { prefill: true });
    if (r.reask || r.notice) pre.rejected.push({ question_id: item.question_id, reason: r.reask || r.notice });
    else { Object.assign(state, r.state); pre.accepted.push(item.question_id); }
  }
  return { state, pre };
}

/** @param {any} args @param {Ctx} ctx */
export function startInterview(args, ctx0) {
  const ctx = full(ctx0);
  const TOOL = 'start_interview';
  const errors = validate(args, startSchema);
  if (errors.length) return fail(TOOL, ctx, '입력값을 확인해 주세요.', errors);
  const { state, pre } = newState(args, ctx);
  const topic = state.m;
  return respond(state, ctx, TOOL, {
    intro: TREE.intro,
    guide: topic === 'all' ? TREE.guide.all : TREE.guide.topic,
    topic,
    ...(args.prefill?.length ? { prefill_result: pre } : {})
  });
}

/** @param {any} args @param {Ctx} ctx */
export function answerInterview(args, ctx0) {
  const ctx = full(ctx0);
  const TOOL = 'answer_interview';
  const errors = validate(args, answerSchema);
  if (errors.length) return fail(TOOL, ctx, '입력값을 확인해 주세요.', errors);
  const raw = args.answer !== undefined ? args.answer : args.answers;
  if (raw === undefined) return fail(TOOL, ctx, '입력값을 확인해 주세요.', ['입력.answer: 필수 항목입니다(answers도 받습니다).']);
  const dec = resolveState(args, ctx);
  if ('error' in dec) return fail(TOOL, ctx, dec.error, RESTART_FIX, dec.code);
  const r = applyAnswer(dec.state, args.question_id, raw, args.user_quote, ctx);
  /** @type {any} */
  const extra = {};
  if (r.reask) extra.reask = r.reask;
  if (r.notice) extra.notice = r.notice;
  if (r.midpoint) extra.midpoint_summary = r.midpoint;
  return respond(r.state, ctx, TOOL, extra);
}

/** @param {any} args @param {Ctx} ctx */
export function getInterviewReport(args, ctx0) {
  const ctx = full(ctx0);
  const TOOL = 'get_interview_report';
  const errors = validate(args, reportSchema);
  if (errors.length) return fail(TOOL, ctx, '입력값을 확인해 주세요.', errors);
  const dec = resolveState(args, ctx);
  if ('error' in dec) return fail(TOOL, ctx, dec.error, RESTART_FIX, dec.code);
  const p = plan(TREE, dec.state, full(ctx));
  if (p.next) {
    return respond(dec.state, ctx, TOOL, {
      report_refused: { message: TREE.agent_notes.pending, remaining_questions: p.remaining.map((/** @type {any} */ x) => x.id) }
    });
  }
  return respond(dec.state, ctx, TOOL);
}

/**
 * 폼 스키마(평평한 필드만). 협상 버전이 2025-11-25 이상이면 oneOf[{const,title}], 낮으면 enum+enumNames.
 * @param {any[]} fields @param {string} protocolVersion
 */
export function formSchema(fields, protocolVersion) {
  const titled = String(protocolVersion) >= '2025-11-25';
  /** @type {Record<string,any>} */
  const properties = {};
  /** @type {string[]} */
  const required = [];
  for (const f of fields) {
    if (f.type === 'boolean') {
      properties[f.name] = { type: 'boolean', title: f.title, description: f.description };
    } else if (f.enum) {
      properties[f.name] = titled
        ? { type: 'string', title: f.title, oneOf: f.enum.map((/** @type {string} */ v, /** @type {number} */ i) => ({ const: v, title: f.labels[i] })) }
        : { type: 'string', title: f.title, enum: f.enum, enumNames: f.labels };
      if (f.required !== false) required.push(f.name);
    } else if (f.type === 'number' || f.type === 'integer') {
      properties[f.name] = { type: f.type, title: f.title, description: f.description, ...(f.minimum !== undefined ? { minimum: f.minimum } : {}), ...(f.maximum !== undefined ? { maximum: f.maximum } : {}) };
    } else {
      properties[f.name] = { type: 'string', title: f.title, description: f.description, ...(f.maxLength ? { maxLength: f.maxLength } : {}) };
    }
  }
  return { type: 'object', properties, required };
}

/**
 * elicitation 진행: 질문마다 폼을 띄우고, 다 받으면 진단서를 돌려준다.
 * 이용자가 거절·취소하거나 클라이언트가 오류를 내면 그 시점 state로 도구 방식 질문을 돌려준다.
 * @param {any} args @param {Ctx} ctx @param {(params:any)=>Promise<any>} elicit @param {string} protocolVersion
 */
export async function startInterviewWithElicitation(args, ctx0, elicit, protocolVersion) {
  const ctx = full(ctx0);
  const TOOL = 'start_interview';
  const errors = validate(args, startSchema);
  if (errors.length) return fail(TOOL, ctx, '입력값을 확인해 주세요.', errors);
  let { state, pre } = newState(args, ctx);
  const fc = full(ctx);
  const base = { topic: state.m, ...(args.prefill?.length ? { prefill_result: pre } : {}) };
  let first = true, midpoint = '', reask = '', tries = 0, lastQ = '';
  const fallback = (/** @type {string} */ status, /** @type {string} */ note) => respond(state, ctx, TOOL, { ...base, intro: TREE.intro, guide: state.m === 'all' ? TREE.guide.all : TREE.guide.topic, elicitation: { status, note }, ...(midpoint ? { midpoint_summary: midpoint } : {}) });
  for (let guard = 0; guard < 100; guard++) {
    const p = plan(TREE, state, fc);
    if (!p.next) return respond(state, ctx, TOOL, { ...base, elicitation: { status: 'completed', note: '폼으로 모든 질문에 답을 받았습니다.' } });
    const q = presentQuestion(TREE, p.next.id, p.next.d);
    if (q.question_id !== lastQ) { tries = 0; lastQ = q.question_id; }
    if (tries >= 3) return fallback('reask_limit', '같은 질문의 답 형식이 여러 번 맞지 않아 대화로 이어서 진행합니다.');
    const msg = [
      ...(first ? [TREE.intro, ''] : []),
      ...(midpoint ? [midpoint, ''] : []),
      ...(reask ? [reask, ''] : []),
      `[${state.k.length + 1}/${p.max}] ${q.ask}`, '', q.why
    ].join('\n');
    /** @type {any} */
    const params = { message: msg, requestedSchema: formSchema(q.fields, protocolVersion) };
    if (String(protocolVersion) >= '2025-11-25') params.mode = 'form';
    /** @type {any} */
    let res;
    try { res = await elicit(params); } catch {
      return fallback('unavailable', '폼 입력을 받지 못해 대화로 이어서 진행합니다. 아래 질문 하나만 그대로 보여 주세요.');
    }
    first = false;
    const action = res && res.action;
    if (action !== 'accept') return fallback(action === 'decline' ? 'declined' : 'cancelled', '폼 입력을 멈추셨습니다. 같은 질문부터 대화로 이어서 진행합니다.');
    const r = applyAnswer(state, q.question_id, res.content || {}, undefined, ctx, { prefill: false, form: true });
    state = r.state;
    midpoint = '';
    if (r.reask) { reask = r.reask; tries++; continue; }
    reask = '';
    if (r.midpoint) midpoint = r.midpoint;
  }
  return fallback('reask_limit', '대화로 이어서 진행합니다.');
}
