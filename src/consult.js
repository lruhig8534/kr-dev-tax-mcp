// @ts-check
// 상담 접수 전송. 기본값은 켬이며 KR_DEV_TAX_CONSULT가 off·false·0·no(대소문자·앞뒤 공백 무시)면 끈다.
// 전송 주소는 아래 상수(기본값) 또는 KR_DEV_TAX_CONSULT_URL(https만)이다. 두 URL 상수는 이 파일에만 둔다.
// 전송은 이용자가 직접 요청하고, 개인정보 수집·이용 동의와 국외 이전 동의를 각각 직접 했을 때만 한다.
import { schema, validate } from './schema.js';
import { mask } from './mask.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
import { disclaimer } from './output.js';
import { loadTree } from './interview/flow.js';

/** 원격 상담 접수 주소(기본값). 공개 문구 금지어 검사의 예외는 이 상수와 PRIVACY_URL뿐이다. */
export const DEFAULT_CONSULT_URL = 'https://insight.byndtax.com/startup-guide/mcp';
/** 개인정보 처리방침 주소 */
export const PRIVACY_URL = 'https://insight.byndtax.com/startup-guide/privacy';
export const CONSULT_TIMEOUT_MS = 15000;

export const OPERATOR_HEADER = '이용자가 진단을 마치고 상담을 신청했습니다.';
export const TOPIC_LABELS = { all: '전체 진단', unknown: '관심 주제 미정', reduction: '창업감면', conversion: '개인·법인 비교', devtax: '개발자 세무 이슈' };

/** 제목은 검증된 분류값만 사용하고 개인정보·줄바꿈을 넣지 않는다. */
export function consultTitle(topic, situation = '상황 확인 전', region = '지역 확인 전') {
  return mask(`개발자 세무진단 · ${TOPIC_LABELS[topic] || '세무 상담'} · ${situation} · ${region}`).replace(/[\r\n]/g, ' ').slice(0, 60);
}

/** 의미 없는 추가 질문을 운영자가 요청으로 오해하지 않게 정리한다. */
export function consultQuestion(message) {
  const text = String(message || '').trim();
  return !text || /^(?:잘\s*)?(?:모르겠(?:어)?요|모릅니다|모름|없(?:어)?요|없습니다|없음|잘\s*모르겠습니다|모르겠습니다|몰라요|잘\s*몰라요|추가\s*질문\s*없(?:음|습니다|어요)?|unknown|none)[.!?。\s]*$/i.test(text) ? '추가 질문 없음' : text;
}

/**
 * 2,000자 안에 맞춘다. 기준 줄(basis: 기준일·버전·출처)을 먼저 확보하고, 남은 길이를 앞부분(before), 뒷부분(after), 이용자 질문(question) 순으로 나눈다.
 * 넘치는 부분은 「(이하 생략)」으로 줄인다. 출력 순서는 before + question + after + basis.
 * @param {string} before @param {string} question @param {string} after @param {string} [basis]
 */
export function operatorContent(before, question, after, basis = '') {
  const CUT = '(이하 생략)';
  const fit = (/** @type {string} */ t, /** @type {number} */ room) => (t.length <= room ? t : room <= CUT.length ? '' : t.slice(0, room - CUT.length) + CUT);
  const b = mask(basis).slice(0, CONTENT_MAX);
  let room = CONTENT_MAX - b.length;
  const head = fit(mask(before), room); room -= head.length;
  const tail = fit(mask(after), room); room -= tail.length;
  const q = fit(mask(question), room);
  return head + q + tail + b;
}
const CONTENT_MAX = 2000;

export const TRIGGER_IDS = ['DEV-MCP-REDUCTION', 'DEV-MCP-CONVERSION', 'DEV-MCP-DEVTAX'];

/** @param {Record<string,string|undefined>} env */
export const consultEnabled = env => !['off', 'false', '0', 'no'].includes(String(env.KR_DEV_TAX_CONSULT ?? '').trim().toLowerCase());

/** 전송 주소. 환경변수가 https가 아니면 null(전송하지 않음). @param {Record<string,string|undefined>} env */
export const consultUrl = env => {
  const u = env.KR_DEV_TAX_CONSULT_URL;
  if (u === undefined || u === '') return DEFAULT_CONSULT_URL;
  return /^https:\/\//.test(u) ? u : null;
};

/** 동의 고지문(고정 문구). 도구 결과와 폼 메시지에 그대로 쓴다. */
export const CONSENT_NOTICE = [
  '[상담 신청 전 개인정보 안내]',
  '1. 수집 항목: 연락처(이메일 또는 전화번호 중 하나, 필수), 이름(선택), 상담 내용(진단서 요약과 추가 질문)',
  '2. 수집·이용 목적: 남기신 연락처로 상담 일정을 잡고 상담 내용을 검토합니다.',
  '3. 보유 기간: 마지막 상담 연락일부터 1년',
  '4. 국외 이전: Cloudflare, Inc.(미국, 접수 정보 저장), Google LLC(미국, 메일 전달과 시트 기록). 국외 이전은 따로 동의를 받습니다.',
  '5. 거부 권리와 불이익: 두 동의를 거부하실 수 있습니다. 거부하시면 상담을 접수할 수 없습니다. 진단 기능은 계속 이용하실 수 있습니다.',
  '6. 처리자: 공인회계사 임지훈',
  `7. 개인정보 처리방침: ${PRIVACY_URL}`
].join('\n');

export const CONSENT_INSTRUCTION = '아직 전송하지 않았습니다. 위 안내를 이용자에게 그대로 보여 주고, ① 개인정보 수집·이용 동의 ② 개인정보 국외 이전 동의를 각각 따로 직접 물어 답을 받으세요. 이용자 대신 동의하지 마세요. 두 동의를 모두 받은 경우에만 consent:true, consentTransfer:true와 이용자가 동의한 원문 문장(consent_quote), 연락처(contact)를 넣어 다시 호출하세요.';

export const FAIL_GUIDE = `진단서와 진단 기능은 계속 이용하실 수 있습니다. 같은 내용을 여러 번 다시 보내지 마세요.

한도를 초과했다면 한 시간쯤 뒤에 한 번만 다시 시도해 주세요. 계속 안 되면 개인정보 처리방침(${PRIVACY_URL})에 적힌 문의처(전화 02-2088-2270)로 연락해 주세요.`;

/** 접수 여부를 확인할 수 없을 때(200인데 깨진 응답, 시간 초과)의 안내. 같은 요청을 다시 보내지 않는다. */
export const UNCONFIRMED_NOTICE = '같은 내용을 다시 보내지 마시고 전화 02-2088-2270으로 문의해 주세요.';
export const UNCONFIRMED_REPEAT = `앞선 요청이 접수됐는지 확인하지 못해 다시 보내지 않았습니다. ${UNCONFIRMED_NOTICE}`;
export const ALREADY_SENDING = '처음 보낸 요청의 접수 결과를 기다려 주세요. 같은 요청을 다시 보내지 않았습니다.';

/** 장부가 가득 찼을 때(전송 중·확인 불가 기록만 남음) 새 요청을 보내지 않는 안내 */
export const LEDGER_FULL = '지금은 처리 중인 상담 요청이 많아 새 요청을 보내지 않았습니다. 잠시 뒤 다시 시도하거나 02-2088-2270으로 전화해 주세요.';

/** 장부 보존 기간(24시간)과 최대 건수(계산기·인터뷰 장부가 각각) */
export const CALC_LEDGER_TTL_MS = 24 * 3600000;
export const CALC_LEDGER_MAX = 500;

/**
 * 같은 요청의 중복 전송을 막는 장부(프로세스 메모리 기준, 재시작하면 사라진다).
 * 상태: sending(전송 중), submitted(접수됨), unconfirmed(접수 확인 불가). 명백한 실패는 기록하지 않아 다시 시도할 수 있다.
 * 기록 시각부터 ttlMs가 지나면(경과 시간 > ttlMs) 만료로 본다. 새 키를 넣을 때 만료 항목을 먼저 지우고,
 * 그래도 한도가 차 있으면 set이 false를 돌려준다(호출자는 새 요청을 보내지 않는다). 만료 전 기록은 상태와 관계없이 지우지 않는다. now는 밀리초(시험에서 주입).
 * @param {{ttlMs?:number, max?:number}} [opt]
 */
export function newLedger({ ttlMs = CALC_LEDGER_TTL_MS, max = CALC_LEDGER_MAX } = {}) {
  /** @typedef {{status:'sending'|'submitted'|'unconfirmed', consult_id?:string|null}} Entry */
  /** @type {Map<string, {v:Entry, t:number}>} */
  const m = new Map();
  const expire = (/** @type {number} */ now) => { for (const [k, e] of m) if (now - e.t > ttlMs) m.delete(k); };
  return {
    /** @param {string} k @param {number} [now] */
    get(k, now = Date.now()) { const e = m.get(k); if (!e) return undefined; if (now - e.t > ttlMs) { m.delete(k); return undefined; } return e.v; },
    /** @param {string} k @param {number} [now] */
    has(k, now = Date.now()) { return this.get(k, now) !== undefined; },
    /** 있는 키는 상태만 바꾼다. 새 키는 만료 정리 뒤 자리가 있을 때만 넣는다(만료 전 기록은 상태와 관계없이 지우지 않는다). @param {string} k @param {Entry} v @param {number} [now] @returns {boolean} */
    set(k, v, now = Date.now()) {
      expire(now);
      if (!m.has(k) && m.size >= max) return false;
      m.delete(k); m.set(k, { v, t: now });
      return true;
    },
    /** @param {string} k */
    delete(k) { return m.delete(k); },
    clear() { m.clear(); },
    /** 만료 항목을 정리한 뒤의 건수 @param {number} [now] */
    sizeAt(now = Date.now()) { expire(now); return m.size; }
  };
}

/** 장부 키용 연락처 정규화: 이메일은 앞뒤 공백 제거와 소문자, 전화번호는 숫자만 @param {string} c */
export const normalizeContact = c => {
  const t = String(c || '').trim();
  if (t.includes('@')) return t.toLowerCase();
  const d = t.replace(/\D/g, '');
  // 국제 표기(+82, (+82), 82로 시작)는 국내 번호로 바꾼다. 국내 번호는 0이나 1(대표번호)로 시작하므로 82로 시작하지 않는다.
  if (d.startsWith('82')) { const rest = d.slice(2); return rest.startsWith('0') ? rest : `0${rest}`; }
  return d;
};

/** 요청이 서버에 닿지 않은 것이 분명한 오류 코드(연결 거부, DNS, 경로 없음, 연결 시간 초과, 주소 오류, TLS 인증서 오류) */
const NOT_REACHED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_INVALID_URL', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID']);
/**
 * Node fetch(undici) 오류는 TypeError('fetch failed')이고 원인은 err.cause.code(여러 주소면 AggregateError의 errors[].code)에 있다.
 * 원인이 모두 「닿지 않음」 코드일 때만 미전송으로 본다. 그 밖(ECONNRESET, UND_ERR_SOCKET, 원인 없는 오류)은 접수 여부를 알 수 없다.
 * @param {any} e
 */
export function notReached(e) {
  const c = e?.cause;
  const errs = Array.isArray(c?.errors) ? c.errors : [];
  // 「bad port」(fetch가 막는 포트, 연결 전 거절)는 코드가 없어 같은 목록 판정용 이름을 붙인다.
  const codes = [e?.code, c?.code, c?.message === 'bad port' ? 'BAD_PORT' : null, ...errs.map((/** @type {any} */ x) => x?.code || 'NO_CODE')].filter(Boolean);
  return codes.length > 0 && codes.every(x => x === 'BAD_PORT' || NOT_REACHED.has(x));
}
/** @param {any} v */
export const hashKey = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');

export const CONTACT_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$|^\+?[\d ()-]{8,20}$/;

const consentProps = {
  contact: { type: 'string', minLength: 3, maxLength: 200, description: '회신받을 이메일 또는 전화번호(이용자가 직접 알려 준 값)' },
  name: { type: 'string', maxLength: 50, description: '이름(선택)' },
  consent: { type: 'boolean', description: '개인정보 수집·이용 동의(이용자에게 직접 받아야 합니다)' },
  consentTransfer: { type: 'boolean', description: '개인정보 국외 이전 동의(이용자에게 직접 받아야 합니다. 수집·이용 동의와 따로 받습니다)' },
  consent_quote: { type: 'string', maxLength: 500, description: '이용자가 두 동의를 한 원문 문장(도구 방식에서 필수)' }
};

export const consultSchema = schema({
  content: { type: 'string', minLength: 1, maxLength: 2000, description: '상담 내용은 2,000자 이하로 입력합니다. 주민등록번호·사업자등록번호·전화번호·이메일·생년월일 형태는 전송 전에 가립니다.' },
  ...consentProps,
  trigger_id: { type: 'string', enum: TRIGGER_IDS, description: '어느 도구 결과에서 이어진 상담인지' }
}, ['content']);

export const CONSENT_PROPS = consentProps;

/** 전송 본문 정리: mask 후 2,000자 이내(넘으면 뒤를 자르고 「(이하 생략)」) @param {string} s */
export function clip(s) {
  const m = mask(s);
  if (m.length <= 2000) return m;
  const tail = '\n(이하 생략)';
  return m.slice(0, 2000 - tail.length) + tail;
}

/**
 * 상담 접수 서버 계약(서버 코드: startup-guide worker src/index.js의 createWorker·rpc·call·intakeSave를 읽어 정함).
 * 저장 전 실패가 확실한 HTTP 상태: 400(본문 읽기 실패), 403(허용되지 않은 origin), 404(경로), 405(메서드), 413(본문 크기), 415(content-type), 429(앞단 한도).
 * 저장 전 JSON-RPC 오류: -32700(JSON 구문), -32600(요청 형식), -32601(메서드), -32602(인자).
 * 도구 결과 isError 중 저장 전이 확실한 것은 호출 한도 문구(MCP_LIMIT_TEXT)뿐이다. 그 밖의 isError는 입력 검증 실패와 저장(DB) 오류가 같은 문구라 구분할 수 없다.
 * 성공: result.content[0].text = JSON.stringify({ id: crypto.randomUUID(), message: '상담 신청을 접수했습니다. …' }).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRE_SAVE_HTTP = new Set([400, 403, 404, 405, 413, 415, 429]);
const PRE_SAVE_RPC = new Set([-32700, -32600, -32601, -32602]);
const MCP_LIMIT_TEXT = '잠시 후 다시 시도하거나 웹 페이지(https://insight.byndtax.com/startup-guide/)의 상담 신청을 이용해 주세요';
export const CONSULT_OFF = '상담 전송 기능이 꺼져 있어 상담 요청을 보내지 않았습니다.';

/**
 * 원격 접수 서버에 request_consult를 보낸다. 예외를 던지지 않는다.
 * @param {{content:string, contact:string, name?:string, trigger_id?:string}} a
 * @param {{env:Record<string,string|undefined>, fetchImpl?:typeof fetch, timeoutMs?:number}} ctx
 * @returns {Promise<{ok:true, consult_id:string|null} | {ok:false, reason:string, status?:string}>}
 */
export async function postConsult(a, ctx) {
  const url = consultUrl(ctx.env);
  if (!url) return { ok: false, reason: 'KR_DEV_TAX_CONSULT_URL이 https 주소가 아닙니다.' };
  const f = ctx.fetchImpl || globalThis.fetch;
  if (typeof f !== 'function') return { ok: false, reason: '이 Node 버전에는 fetch가 없습니다.' };
  const args = { content: clip(a.content), contact: a.contact.trim(), consent: true, consentTransfer: true, ...(a.name ? { name: a.name.trim().slice(0, 50) } : {}), ...(a.trigger_id ? { trigger_id: a.trigger_id } : {}) };
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_consult', arguments: args } };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ctx.timeoutMs ?? CONSULT_TIMEOUT_MS);
  try {
    // 리다이렉트는 따라가지 않는다(manual). 첫 서버가 POST를 이미 받았으므로 3xx는 접수 확인 불가로 본다.
    if (!consultEnabled(ctx.env)) return { ok: false, status: 'consult_disabled', reason: CONSULT_OFF };
    const res = await f(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body), signal: ac.signal });
    const unsure = (/** @type {string} */ why) => ({ ok: /** @type {false} */ (false), status: 'receipt_unconfirmed', reason: `${why} ${UNCONFIRMED_NOTICE}` });
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) return unsure(`상담 접수 서버에서 다른 주소로 안내하는 응답(${res.status || 'redirect'})이 왔습니다. 접수 여부는 확인할 수 없습니다.`);
    if (res.status === 429) return { ok: false, reason: '상담 접수 한도를 넘었습니다(429).' };
    // 서버 코드상 저장 전에 반환하는 HTTP 오류만 다시 시도할 수 있다(그 밖의 4xx·5xx는 접수 확인 불가).
    if (!res.ok) return PRE_SAVE_HTTP.has(res.status) ? { ok: false, reason: `상담 접수 서버가 오류(${res.status})를 돌려줬습니다.` } : unsure(`상담 접수 서버에서 오류 응답(${res.status})이 왔습니다. 접수 여부는 확인할 수 없습니다.`);
    /** @type {any} */
    let j = null;
    try { j = typeof res.json === 'function' ? await res.json() : null; } catch { j = null; }
    const RECEIPT_BAD = '접수 확인 불가: 상담 서버의 응답으로는 접수됐는지 확인할 수 없습니다.';
    // 1) JSON-RPC 틀: 버전 2.0, id 일치(구문 오류 -32700만 id null), result와 error 중 하나만
    if (!j || typeof j !== 'object' || Array.isArray(j) || j.jsonrpc !== '2.0' || ('result' in j) === ('error' in j)) return unsure(RECEIPT_BAD);
    if ('error' in j) {
      const e = j.error, code = e && typeof e === 'object' ? e.code : undefined;
      const idOk = j.id === body.id || (code === -32700 && j.id === null);
      // 서버가 요청을 해석하기 전에 돌려주는 JSON-RPC 오류만 저장 전 실패로 본다.
      if (idOk && Number.isInteger(code) && PRE_SAVE_RPC.has(code) && typeof e.message === 'string') return { ok: false, reason: `상담 접수 서버가 요청을 받지 않았습니다(${String(e.message).slice(0, 200)}).` };
      return unsure(RECEIPT_BAD);
    }
    if (j.id !== body.id) return unsure(RECEIPT_BAD);
    const r = j.result;
    if (!r || typeof r !== 'object' || !Array.isArray(r.content) || r.content.length !== 1 || r.content[0]?.type !== 'text' || typeof r.content[0].text !== 'string') return unsure(RECEIPT_BAD);
    const txt = r.content[0].text;
    // 2) 도구 오류: 호출 한도(저장 전)만 다시 시도 가능. 그 밖의 isError는 저장 단계 오류일 수 있다.
    if (r.isError === true) return txt === MCP_LIMIT_TEXT ? { ok: false, reason: `상담 접수 서버가 요청을 받지 않았습니다(${txt.slice(0, 200)}).` } : unsure(RECEIPT_BAD);
    if (r.isError !== undefined && r.isError !== false) return unsure(RECEIPT_BAD);
    // 3) 성공: 서버가 돌려주는 형식 그대로일 때만. 텍스트가 JSON 객체이고 id가 crypto.randomUUID 형식(8-4-4-4-12 16진), message가 비어 있지 않은 문자열
    /** @type {any} */
    let v = null;
    try { v = JSON.parse(txt); } catch { v = null; }
    const id = v && typeof v === 'object' && !Array.isArray(v) ? v.id : undefined;
    if (typeof id !== 'string' || !UUID_RE.test(id) || typeof v.message !== 'string' || !v.message.trim()) return unsure(RECEIPT_BAD);
    return { ok: true, consult_id: id };
  } catch (e) {
    // 시간 초과는 서버가 이미 받았을 수 있어 접수 확인 불가로 본다.
    if (e && /** @type {any} */ (e).name === 'AbortError') return { ok: false, status: 'receipt_unconfirmed', reason: `상담 접수 서버가 15초 안에 응답하지 않았습니다. 접수됐는지 확인할 수 없습니다. ${UNCONFIRMED_NOTICE}` };
    // 서버에 닿지 않은 것이 분명할 때만 다시 시도할 수 있는 실패로 본다.
    if (notReached(e)) return { ok: false, reason: '상담 접수 서버에 연결하지 못했습니다.' };
    return { ok: false, status: 'receipt_unconfirmed', reason: `상담 접수 서버와 연결이 중간에 끊겼습니다. 접수됐는지 확인할 수 없습니다. ${UNCONFIRMED_NOTICE}` };
  } finally {
    clearTimeout(t);
  }
}

/**
 * 동의 수집. elicit이 있으면 폼으로 이용자가 직접 입력·체크하고, 없으면 도구 인자를 검사한다.
 * @param {any} args 도구 인자
 * @param {{elicit?:(p:any)=>Promise<any>, protocolVersion?:string}} ctx
 * @param {string} purpose 폼 메시지 머리말
 * @returns {Promise<{ok:true, contact:string, name?:string, message?:string, via:string} | {ok:false, status:string, message:string, notice?:string, instruction?:string}>}
 */
/** 상담 안내(대표 승인 3줄)는 트리 JSON 데이터에서 읽는다. 고지문 앞에 붙인다. */
export const consultAbout = () => /** @type {string[]} */ (loadTree().report.consult_about || []);
const noticeWithAbout = () => [...consultAbout(), ...(loadTree().report.consult_first ? [loadTree().report.consult_first] : []), '', CONSENT_NOTICE].join('\n');

export async function collectConsent(args, ctx, purpose) {
  if (ctx.elicit) {
    const props = {
      contact: { type: 'string', title: '연락처(이메일 또는 전화번호)', maxLength: 200 },
      name: { type: 'string', title: '이름(선택)', maxLength: 50 },
      message: { type: 'string', title: '추가로 묻고 싶은 내용(선택)', maxLength: 1000 },
      consent: { type: 'boolean', title: '개인정보 수집·이용에 동의합니다', default: false },
      consentTransfer: { type: 'boolean', title: '개인정보 국외 이전에 동의합니다', default: false }
    };
    let note = '';
    for (let i = 0; i < 2; i++) {
      /** @type {any} */
      const params = { message: [purpose, '', noticeWithAbout(), ...(note ? ['', note] : [])].join('\n'), requestedSchema: { type: 'object', properties: props, required: ['contact', 'consent', 'consentTransfer'] } };
      if (String(ctx.protocolVersion) >= '2025-11-25') params.mode = 'form';
      /** @type {any} */
      let res;
      try { res = await ctx.elicit(params); } catch { return { ok: false, status: 'form_unavailable', message: '폼 입력을 받지 못해 전송하지 않았습니다.', notice: noticeWithAbout(), instruction: CONSENT_INSTRUCTION }; }
      if (!res || res.action !== 'accept') return { ok: false, status: res && res.action === 'decline' ? 'declined' : 'cancelled', message: '상담 신청을 멈추셨습니다. 전송하지 않았습니다. 진단 기능은 계속 이용하실 수 있습니다.' };
      const c = res.content || {};
      if (c.consent !== true || c.consentTransfer !== true) return { ok: false, status: 'consent_refused', message: '두 동의(수집·이용, 국외 이전)를 모두 하지 않으셔서 전송하지 않았습니다. 진단 기능은 계속 이용하실 수 있습니다.' };
      const contact = typeof c.contact === 'string' ? c.contact.trim() : '';
      if (!CONTACT_PATTERN.test(contact)) { note = '연락처는 이메일 또는 전화번호 형식으로 적어 주세요.'; continue; }
      return { ok: true, contact, name: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : undefined, message: typeof c.message === 'string' && c.message.trim() ? c.message.trim() : undefined, via: '폼에서 이용자가 직접 입력·체크' };
    }
    return { ok: false, status: 'invalid_contact', message: '연락처 형식이 맞지 않아 전송하지 않았습니다.' };
  }
  if (args.consent === undefined && args.consentTransfer === undefined) return { ok: false, status: 'consent_required', message: '두 동의를 받기 전이라 전송하지 않았습니다.', notice: noticeWithAbout(), instruction: CONSENT_INSTRUCTION };
  if (args.consent !== true || args.consentTransfer !== true) return { ok: false, status: 'consent_refused', message: '두 동의(수집·이용, 국외 이전)가 모두 있어야 접수할 수 있습니다. 전송하지 않았습니다. 진단 기능은 계속 이용하실 수 있습니다.' };
  if (typeof args.consent_quote !== 'string' || !args.consent_quote.trim()) return { ok: false, status: 'quote_required', message: '이용자가 동의한 원문 문장(consent_quote)이 없어 전송하지 않았습니다. 이용자에게 직접 동의를 받고 그 문장을 넣어 주세요.', notice: noticeWithAbout(), instruction: CONSENT_INSTRUCTION };
  const contact = typeof args.contact === 'string' ? args.contact.trim() : '';
  if (!CONTACT_PATTERN.test(contact)) return { ok: false, status: 'invalid_contact', message: '연락처는 이메일 또는 전화번호 형식이어야 합니다. 이용자에게 직접 받은 연락처를 넣어 주세요.' };
  return { ok: true, contact, name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined, message: typeof args.message === 'string' && args.message.trim() ? args.message.trim() : undefined, via: '대화에서 이용자가 직접 동의' };
}

/** 계산기 상담의 중복 전송 장부(요청 내용+연락처 해시 키) */
const CALC_SENT = newLedger();
export const _resetCalcSubmitted = () => CALC_SENT.clear();
export const _calcLedgerForTest = () => CALC_SENT;

/**
 * 계산기용 상담 전송(send_consult_request).
 * @param {any} args
 * @param {{env:Record<string,string|undefined>, fetchImpl?:typeof fetch, asOf:string, elicit?:(p:any)=>Promise<any>, protocolVersion?:string, timeoutMs?:number, clock?:()=>number}} ctx
 */
export async function sendConsult(args, ctx) {
  const fail = (/** @type {string[]} */ fixes, /** @type {any} */ extra = {}) => ({ error: { message: '상담 전송을 하지 않았습니다.', fixes }, sent: false, ...extra, disclaimer: disclaimer(ctx.asOf) });
  if (!consultEnabled(ctx.env)) return fail(['상담 전송 기능이 꺼져 있습니다.']);
  const errors = validate(args, consultSchema);
  if (errors.length) return fail(errors);
  const cc = await collectConsent(args, ctx, '아래 내용을 확인하시고 상담 신청 정보를 입력해 주세요.');
  if (!cc.ok) {
    if (cc.status === 'consent_required') return { status: cc.status, message: cc.message, notice: cc.notice, instruction: cc.instruction, disclaimer: disclaimer(ctx.asOf) };
    return fail([cc.message], { status: cc.status, ...(cc.notice ? { notice: cc.notice } : {}) });
  }
  const source = args.trigger_id || 'DEV-MCP-DEVTAX';
  const topic = { 'DEV-MCP-REDUCTION': 'reduction', 'DEV-MCP-CONVERSION': 'conversion', 'DEV-MCP-DEVTAX': 'devtax' }[source];
  const trigger_id = consultTitle(topic);
  // 폼에서 추가로 적은 질문(cc.message)도 본문에 넣는다.
  const question = consultQuestion(args.content) + (cc.message ? `\n- 폼에 적은 추가 질문: ${cc.message}` : '');
  const content = clip(operatorContent(OPERATOR_HEADER + '\n\n[이용자 요청]\n', question, '',
    `\n\n[기준] 규칙 기준일 ${ctx.asOf}, ${pkg.name} ${pkg.version}, 계산기 상담(인터뷰 문항 없음), 출처 코드 ${source}`));
  // 같은 송신본(가림·절단 뒤)·연락처·출처로는 한 번만 보낸다.
  const clock = () => (typeof ctx.clock === 'function' ? ctx.clock() : Date.now());
  const key = hashKey({ content, contact: normalizeContact(cc.contact), source });
  const prev = CALC_SENT.get(key, clock());
  if (prev?.status === 'sending') return fail([ALREADY_SENDING], { status: 'already_sending' });
  if (prev?.status === 'unconfirmed') return fail([UNCONFIRMED_REPEAT], { status: 'receipt_unconfirmed', guide: FAIL_GUIDE });
  if (prev?.status === 'submitted') return { sent: true, status: 'already_submitted', consult_id: prev.consult_id, message: '같은 내용의 상담 요청이 이미 접수되어 다시 보내지 않았습니다. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.', disclaimer: disclaimer(ctx.asOf) };
  if (!CALC_SENT.set(key, { status: 'sending' }, clock())) return fail([LEDGER_FULL], { status: 'busy' });
  /** @type {Awaited<ReturnType<typeof postConsult>>} */
  let r;
  try {
    r = await postConsult({ content, contact: cc.contact, name: cc.name, trigger_id }, ctx);
  } finally {
    if (CALC_SENT.get(key, clock())?.status === 'sending') CALC_SENT.delete(key);
  }
  if (!r.ok) {
    if (r.status === 'receipt_unconfirmed') CALC_SENT.set(key, { status: 'unconfirmed' }, clock());
    return fail([r.reason], { status: r.status || 'send_failed', guide: FAIL_GUIDE });
  }
  CALC_SENT.set(key, { status: 'submitted', consult_id: r.consult_id }, clock());
  return { sent: true, status: 'submitted', consult_id: r.consult_id, message: '상담 요청을 접수했습니다. 공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다.', disclaimer: disclaimer(ctx.asOf) };
}
