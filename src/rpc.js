// @ts-check
// newline-delimited JSON-RPC 2.0 처리. 처리하는 메서드: initialize, notifications/initialized, ping, tools/list, tools/call,
// prompts/list, prompts/get. 클라이언트가 elicitation을 지원하면 start_interview 처리 중에 서버가 elicitation/create 요청을 보낸다.
import { readFileSync } from 'node:fs';
import { loadRules } from './rules.js';
import { listTools, callTool, SERVER_INSTRUCTIONS } from './tools.js';
import { TOPICS } from './interview/index.js';
import { reportImageBlocks } from './image.js';

const SUPPORTED = ['2025-03-26', '2025-06-18', '2025-11-25'];
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const PROMPTS = [{
  name: 'interview',
  title: '세무 진단 인터뷰',
  description: '공인회계사가 상담하는 순서대로 한 번에 한 질문씩 묻고 마지막에 진단서를 드립니다.',
  arguments: [{ name: 'topic', description: 'all(통합), reduction(창업감면), conversion(개인·법인 비교), devtax(개발자 매출·외주·R&D) 중 하나. 비우면 all', required: false }]
}];

/** @param {string} topic */
export const promptText = topic =>
  `한국 세무 진단 인터뷰를 시작해 주세요. start_interview 도구를 topic="${topic}"로 호출하고, 서버가 돌려주는 질문을 한 번에 하나씩 ask와 choices 그대로 보여 주세요. ` +
  '제가 답하기 전에는 다음 질문으로 넘어가지 말고, 제 답을 answer_interview에 그대로 넣어 주세요. 제가 모른다고 하면 추측하지 말고 unknown 또는 빈 값으로 보내 주세요. ' +
  '진단서가 나오면 report_markdown을 숫자와 결론을 바꾸지 말고 그대로 보여 주세요.';

/** 클라이언트 capability에서 form elicitation 지원 여부 @param {any} caps */
export function supportsFormElicitation(caps) {
  const e = caps && caps.elicitation;
  if (!e || typeof e !== 'object') return false;
  const keys = Object.keys(e);
  return keys.length === 0 || 'form' in e || !('url' in e);
}

/**
 * @param {{env?:Record<string,string|undefined>, now?:Date, fetchImpl?:typeof fetch, rules?:any, send?:(m:any)=>void, elicitTimeoutMs?:number}} [opts]
 */
export function createHandler(opts = {}) {
  const env = opts.env || process.env;
  const rules = opts.rules || loadRules();
  const ok = (/** @type {any} */ id, /** @type {any} */ result) => ({ jsonrpc: '2.0', id, result });
  const err = (/** @type {any} */ id, /** @type {number} */ code, /** @type {string} */ message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  /** 세션 상태(stdio 연결 하나) */
  const session = { protocolVersion: SUPPORTED[0], clientCaps: /** @type {any} */ ({}) };
  /** 서버→클라이언트 요청 대기열 */
  const pending = new Map();
  let seq = 0;
  const timeoutMs = opts.elicitTimeoutMs ?? (Number(env.KR_DEV_TAX_ELICITATION_TIMEOUT_MS) || 15 * 60 * 1000);

  /** @param {string} method @param {any} params @returns {Promise<any>} */
  const request = (method, params) => new Promise((resolve, reject) => {
    if (!opts.send) { reject(new Error('no transport')); return; }
    const id = `kdt-${++seq}`;
    const t = setTimeout(() => { pending.delete(id); reject(new Error('timeout')); }, timeoutMs);
    if (typeof t.unref === 'function') t.unref();
    pending.set(id, { resolve: (/** @type {any} */ r) => { clearTimeout(t); resolve(r); }, reject: (/** @type {any} */ e) => { clearTimeout(t); reject(e); } });
    opts.send({ jsonrpc: '2.0', id, method, params });
  });

  // elicitation은 2025-06-18 규격부터 있다. 그보다 낮은 버전으로 협상한 연결에서는 보내지 않는다.
  const elicitationOn = () => !!opts.send && String(env.KR_DEV_TAX_ELICITATION || 'on').toLowerCase() !== 'off' && session.protocolVersion >= '2025-06-18' && supportsFormElicitation(session.clientCaps);

  /** @param {any} msg @returns {Promise<any|null>} 알림·응답이면 null */
  return async function handle(msg) {
    // 서버가 보낸 요청(elicitation/create)에 대한 클라이언트 응답
    if (msg && typeof msg === 'object' && !Array.isArray(msg) && msg.jsonrpc === '2.0' && msg.method === undefined && 'id' in msg && ('result' in msg || 'error' in msg)) {
      const pnd = pending.get(msg.id);
      if (pnd) { pending.delete(msg.id); if ('error' in msg) pnd.reject(msg.error); else pnd.resolve(msg.result); }
      return null;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return err(msg && typeof msg === 'object' && 'id' in msg ? msg.id : null, -32600, 'Invalid Request');
    }
    const isNotification = !('id' in msg) || msg.id === undefined;
    const { id, method, params } = msg;
    if (isNotification) return null; // notifications/initialized 등 알림에는 응답하지 않는다.
    switch (method) {
      case 'initialize': {
        const v = SUPPORTED.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED[0];
        session.protocolVersion = v;
        session.clientCaps = params?.capabilities && typeof params.capabilities === 'object' ? params.capabilities : {};
        return ok(id, { protocolVersion: v, capabilities: { tools: {}, prompts: {} }, serverInfo: { name: pkg.name, version: pkg.version }, instructions: SERVER_INSTRUCTIONS });
      }
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: listTools(env) });
      case 'prompts/list': return ok(id, { prompts: PROMPTS });
      case 'prompts/get': {
        if (params?.name !== 'interview') return err(id, -32602, `Unknown prompt: ${params?.name}`);
        const topic = params?.arguments?.topic || 'all';
        if (!TOPICS.includes(topic)) return err(id, -32602, `Invalid params: topic must be one of ${TOPICS.join(', ')}`);
        return ok(id, { description: PROMPTS[0].description, messages: [{ role: 'user', content: { type: 'text', text: promptText(topic) } }] });
      }
      case 'tools/call': {
        const name = params?.name;
        if (typeof name !== 'string') return err(id, -32602, 'Invalid params: name');
        if (!listTools(env).some(t => t.name === name)) return err(id, -32602, `Unknown tool: ${name}`);
        let out;
        try {
          const elicit = ['start_interview', 'request_interview_consult', 'send_consult_request'].includes(name) && elicitationOn() ? (/** @type {any} */ p) => request('elicitation/create', p) : undefined;
          out = await callTool(name, params.arguments, { rules, env, now: opts.now, fetchImpl: opts.fetchImpl, elicit, protocolVersion: session.protocolVersion });
        } catch (e) {
          process.stderr.write(`tool error: ${name} ${e instanceof Error ? e.name : 'Error'}\n`); // 입력값은 기록하지 않는다.
          return ok(id, { content: [{ type: 'text', text: JSON.stringify({ tool: name, error: { message: '내부 오류로 계산하지 못했습니다.' } }) }], isError: true });
        }
        // 진단서 응답이면 진단서 텍스트 뒤에 대시보드 예시 이미지 1장(설명 텍스트 포함)을 붙인다. 링크 텍스트는 진단서 ⑥에 그대로 있다.
        return ok(id, { content: [{ type: 'text', text: JSON.stringify(out) }, ...reportImageBlocks(out, env)], structuredContent: out, ...(out.error || out.sent === false ? { isError: true } : {}) });
      }
      default: return err(id, -32601, `Method not found: ${method}`);
    }
  };
}
