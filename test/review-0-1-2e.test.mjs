// 0.1.2 5차 반영. 전송은 가짜 fetch만 쓴다(외부 전송 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rules, NOW } from './helpers.mjs';
import { Q, runPath } from './interview-helpers.mjs';
import { postConsult, CONSULT_OFF } from '../src/consult.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';

const UUID = '7d4f0a2b-3c1e-4f5a-9b8c-0d1e2f3a4b5c';
const ok = (v = { id: UUID, message: '상담 신청을 접수했습니다. 공인회계사 임지훈이 직접 답변합니다.' }) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(v) }] } });
const res = (b, status = 200) => new Response(JSON.stringify(b), { status });
const consent = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '두 동의에 각각 동의합니다.' };
const ictx = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, timeoutMs: 50, ...extra });

// ---------- R1 ----------
test('R1. 인터뷰: 세션 A가 접수한 송신본과 같은 내용을 세션 B에서 보내면 보내지 않는다', async () => {
  _resetSubmitted();
  const a = runPath(Q.Q2).report, b = runPath(Q.Q2).report;
  assert.notEqual(a.session_id, b.session_id);
  const sent = [];
  const f = async (u, init) => { sent.push(JSON.parse(init.body).params.arguments.content); return res(ok()); };
  assert.equal((await requestInterviewConsult({ session_id: a.session_id, ...consent }, ictx(f))).status, 'submitted');
  const second = await requestInterviewConsult({ session_id: b.session_id, ...consent, contact: ' DEV@Example.com ' }, ictx(f));
  assert.equal(second.status, 'already_submitted');
  assert.equal(second.consult_id, UUID);
  assert.equal(sent.length, 1);
  // 추가 질문이 다르면 송신본이 달라 새 요청
  assert.equal((await requestInterviewConsult({ session_id: b.session_id, ...consent, message: '기존 세무대리인이 있습니다.' }, ictx(f))).status, 'submitted');
  assert.equal(sent.length, 2);
});

test('R1. 인터뷰: 세션 A가 접수 확인 불가였으면 세션 B의 같은 송신본도 보내지 않는다', async () => {
  _resetSubmitted();
  const a = runPath(Q.Q2).report, b = runPath(Q.Q2).report;
  let calls = 0;
  assert.equal((await requestInterviewConsult({ session_id: a.session_id, ...consent }, ictx(async () => { calls++; return res({}, 502); }))).status, 'receipt_unconfirmed');
  const r = await requestInterviewConsult({ session_id: b.session_id, ...consent }, ictx(async () => { calls++; return res(ok()); }));
  assert.equal(r.status, 'receipt_unconfirmed'); assert.equal(r.sent, false);
  assert.equal(calls, 1);
});

test('R1. 인터뷰: 다른 세션의 같은 송신본 동시 요청은 한 번만 보낸다(폼 경로)', async () => {
  _resetSubmitted();
  const a = runPath(Q.Q2).report, b = runPath(Q.Q2).report;
  let calls = 0, release;
  const gate = new Promise(r => (release = r));
  const elicit = async () => ({ action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true } });
  const f = async () => { calls++; await gate; return res(ok()); };
  const p = Promise.all([requestInterviewConsult({ session_id: a.session_id }, ictx(f, { elicit, protocolVersion: '2025-06-18' })), requestInterviewConsult({ session_id: b.session_id }, ictx(f, { elicit, protocolVersion: '2025-06-18' }))]);
  await new Promise(r => setTimeout(r, 10));
  release();
  const out = await p;
  assert.equal(calls, 1);
  assert.deepEqual(out.map(x => x.status).sort(), ['already_sending', 'submitted']);
});

// ---------- R2 ----------
test('R2. 성공은 서버 반환 형식(id가 randomUUID 형식, message가 비어 있지 않은 문자열)일 때만', async () => {
  const post = b => postConsult({ content: '상담', contact: 'dev@example.com' }, { env: {}, fetchImpl: async () => res(b) });
  const good = await post(ok());
  assert.equal(good.ok, true); assert.equal(good.consult_id, UUID);
  assert.equal((await post(ok({ id: UUID.toUpperCase(), message: '접수' }))).ok, true);
  for (const v of [{ id: 'x' }, { id: 'x', message: '접수' }, { id: UUID }, { id: UUID, message: '' }, { id: UUID, message: '   ' }, { id: UUID, message: 3 }, { id: 'c-20261205-0001', message: '접수' }, { id: `${UUID}0`, message: '접수' }, { id: UUID.replaceAll('-', ''), message: '접수' }]) {
    const r = await post(ok(v));
    assert.equal(r.ok, false, JSON.stringify(v)); assert.equal(r.status, 'receipt_unconfirmed', JSON.stringify(v));
  }
});

// ---------- 문장 ----------
test('문장: V1·V2·W1·W2 반영', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes('- 이때 동의 여부와 동의 원문은 AI 클라이언트가 도구 인자로 넘깁니다. 이 도구는 그 원문이 실제 이용자가 한 말인지 확인할 수 없습니다. 따라서 두 동의를 이용자에게 직접 받는 일은 AI 클라이언트와 이용자의 몫입니다.'));
  assert.ok(readme.includes('다시 시도할 수 있는 경우는 다음 두 가지뿐입니다.'));
  assert.ok(!readme.includes('아래 두 가지뿐입니다'));
  assert.ok(readme.includes('24시간이 지나지 않은 기록은 어떤 상태든 지우지 않습니다. 한도가 차 있으면 새 요청을 보내지 않습니다. 이 경우 오류를 반환합니다.'));
  assert.ok(readme.includes('`request_interview_consult`는 같은 인터뷰 상태의 요청과 다른 세션이라도 송신 내용·연락처가 같은 요청을'));
  assert.equal(CONSULT_OFF, '상담 전송 기능이 꺼져 있어 상담 요청을 보내지 않았습니다.');
});
