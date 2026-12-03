// @ts-check
// 서버 프로세스 메모리 세션. 긴 state 문자열을 대화 모델이 옮기다 손상시키는 일을 막으려고 짧은 session_id로 이어 간다.
// 프로세스가 다시 시작되면 세션은 사라지며, 그때는 예비로 받은 state로 복구한다.
import { randomBytes } from 'node:crypto';

export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const SESSION_MAX = 200;
const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789'; // 헷갈리는 글자(l, o, 0, 1) 제외
/** @type {Map<string, {state:any, t:number}>} */
const SESSIONS = new Map();

/** 8자 세션 id */
export function newSessionId() {
  let id;
  do { id = [...randomBytes(8)].map(b => ALPHA[b % ALPHA.length]).join(''); } while (SESSIONS.has(id));
  return id;
}

/** @param {number} now */
function prune(now) {
  for (const [k, v] of SESSIONS) if (now - v.t > SESSION_TTL_MS) SESSIONS.delete(k);
  while (SESSIONS.size > SESSION_MAX) SESSIONS.delete(/** @type {string} */ (SESSIONS.keys().next().value)); // 가장 오래 쓰지 않은 것부터
}

/** @param {string} id @param {any} state @param {number} [now] */
export function saveSession(id, state, now = Date.now()) {
  SESSIONS.delete(id); // 최근 사용 순서 유지
  SESSIONS.set(id, { state: JSON.parse(JSON.stringify(state)), t: now });
  prune(now);
}

/** @param {any} id @param {number} [now] */
export function loadSession(id, now = Date.now()) {
  if (typeof id !== 'string') return null;
  const s = SESSIONS.get(id);
  if (!s) return null;
  if (now - s.t > SESSION_TTL_MS) { SESSIONS.delete(id); return null; }
  return JSON.parse(JSON.stringify(s.state));
}

export const _sessionCount = () => SESSIONS.size;
export const _resetSessions = () => SESSIONS.clear();
