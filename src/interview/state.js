// @ts-check
// 무상태 인터뷰 토큰(설계 D-01). 답변·질문 이력·규칙 버전·모드를 base64url JSON에 담고 체크섬을 붙인다.
// 체크섬은 HMAC-SHA256(node:crypto 내장)이다. 키는 KR_DEV_TAX_STATE_KEY가 있으면 그 값을, 없으면 내장 상수를 쓴다.
// 내장 키는 공개 코드에 있으므로 손상·우발적 수정·대화 모델의 임의 편집을 막는 용도이며, 키를 아는 사람의 위조까지 막지는 못한다.
import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'kdt1';
const BUILTIN_KEY = 'kr-dev-tax-mcp/interview-state/v1';

/** @param {Record<string,string|undefined>} [env] */
const keyOf = env => (env && env.KR_DEV_TAX_STATE_KEY) || BUILTIN_KEY;

/** @param {string} body @param {Record<string,string|undefined>} [env] */
const mac = (body, env) => createHmac('sha256', keyOf(env)).update(`${PREFIX}.${body}`).digest('base64url').slice(0, 32);

/**
 * @typedef {{v:1, tv:string, rv:string, m:string, a:Record<string,any>, k:string[], p:Record<string,string>, r:Record<string,number>, ms:0|1, st?:string}} InterviewState
 */

/** @param {InterviewState} s @param {Record<string,string|undefined>} [env] */
export function encodeState(s, env) {
  const body = Buffer.from(JSON.stringify(s), 'utf8').toString('base64url');
  return `${PREFIX}.${body}.${mac(body, env)}`;
}

/**
 * 토큰을 풀어 검사한다. 실패하면 { error: 사유 }.
 * @param {any} token @param {{tree_version:string, rules_version:string}} expect @param {Record<string,string|undefined>} [env]
 * @returns {{state: InterviewState} | {error: string, code: 'missing'|'corrupt'|'tampered'|'version'}}
 */
export function decodeState(token, expect, env) {
  if (typeof token !== 'string' || !token) return { error: '인터뷰 상태(state)가 없습니다.', code: 'missing' };
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX || !parts[1] || !parts[2]) return { error: '인터뷰 상태(state)가 손상되었습니다.', code: 'corrupt' };
  const want = Buffer.from(mac(parts[1], env));
  const got = Buffer.from(parts[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { error: '인터뷰 상태(state)가 바뀌었거나 손상되었습니다.', code: 'tampered' };
  /** @type {any} */
  let s;
  try { s = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return { error: '인터뷰 상태(state)를 읽을 수 없습니다.', code: 'corrupt' }; }
  if (!s || typeof s !== 'object' || s.v !== 1 || typeof s.m !== 'string' || !s.a || typeof s.a !== 'object' || !Array.isArray(s.k)) return { error: '인터뷰 상태(state)의 형식이 맞지 않습니다.', code: 'corrupt' };
  if (s.tv !== expect.tree_version || s.rv !== expect.rules_version) return { error: `인터뷰 상태가 다른 버전(질문 ${s.tv}, 규칙 ${s.rv})으로 만들어졌습니다.`, code: 'version' };
  s.p = s.p || {}; s.r = s.r || {}; s.ms = s.ms ? 1 : 0;
  return { state: s };
}
