import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHandler, PROMPTS } from '../src/rpc.js';
import { rules } from './helpers.mjs';
import { PATHS } from './interview-helpers.mjs';
import { TREE } from '../src/interview/index.js';

const SERVER = new URL('../bin/server.js', import.meta.url).pathname;

/** 필드 이름 집합 → 질문 번호(모의 클라이언트가 폼만 보고 질문을 알아내는 데 쓴다) */
const FIELD_TO_Q = {};
for (const [id, q] of Object.entries(TREE.questions)) {
  const sets = q.variants ? q.variants.map(v => v.fields) : [q.fields];
  for (const fs of sets) FIELD_TO_Q[fs.map(f => f.name).sort().join(',')] = id;
}

/**
 * 서버를 stdio로 띄우는 모의 클라이언트. 서버가 보낸 elicitation/create 요청에는 onElicit 결과로 자동 응답한다.
 */
const CHILDREN = [];
after(() => { for (const c of CHILDREN) if (c.exitCode === null) c.kill(); });

function mockClient(env = {}, onElicit = () => ({ action: 'cancel' })) {
  const p = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  CHILDREN.push(p);
  let buf = '', nextId = 1, stderr = '';
  const waiting = new Map();
  const elicitations = [];
  p.stderr.on('data', d => (stderr += d));
  p.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      if (m.method === 'elicitation/create') {
        elicitations.push(m);
        Promise.resolve(onElicit(m.params, elicitations.length)).then(r => {
          const reply = r && r.__error ? { jsonrpc: '2.0', id: m.id, error: r.__error } : { jsonrpc: '2.0', id: m.id, result: r };
          p.stdin.write(JSON.stringify(reply) + '\n');
        });
      } else if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    }
  });
  const call = (method, params) => new Promise(resolve => {
    const id = nextId++;
    waiting.set(id, resolve);
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) + '\n');
  });
  const close = () => new Promise(res => { p.on('close', res); p.stdin.end(); });
  return { call, close, elicitations, get stderr() { return stderr; } };
}

/** 경로 답으로 폼에 자동 응답 */
const answerFrom = path => params => {
  const id = FIELD_TO_Q[Object.keys(params.requestedSchema.properties).sort().join(',')];
  const a = path[id];
  if (!a) return { action: 'cancel' };
  const content = {};
  for (const [k, v] of Object.entries(a)) if (v !== null && v !== undefined) content[k] = v; // 비운 칸은 보내지 않음
  return { action: 'accept', content };
};

const init = (c, protocolVersion, capabilities) => c.call('initialize', { protocolVersion, capabilities, clientInfo: { name: 'mock', version: '0' } });

test('elicitation: 통합 인터뷰를 폼으로 완주(2025-06-18, enum+enumNames)', async () => {
  const c = mockClient({}, answerFrom(PATHS.p1));
  const i = await init(c, '2025-06-18', { elicitation: {} });
  assert.ok(i.result.capabilities.prompts);
  const r = await c.call('tools/call', { name: 'start_interview', arguments: {} });
  const out = r.result.structuredContent;
  assert.equal(out.type, 'report');
  assert.equal(out.elicitation.status, 'completed');
  assert.equal(out.asked_count, 11); // G0 추가
  assert.equal(c.elicitations.length, 11);
  assert.ok(out.report_markdown.includes('## ⑦ 면책'));
  assert.equal(out.report.conclusion, '선택하신 업종이 감면 대상이고 다른 창업감면 요건도 충족한다면, 창업중소기업 세액감면 50% 비율로 계산되며, 감면기간은 2027~2031 과세연도입니다. 확인되지 않은 항목이 있어 ⑤를 먼저 확인해 주세요.'); // R2: 수입금액을 묻지 않았으므로 「입력한 연도별 수입금액」 조건구 없음(2026-12-02 2차 시험 반영)
  const first = c.elicitations[0].params;
  assert.ok(first.message.includes('[1/12]') && first.message.includes(TREE.intro));
  assert.equal(first.mode, undefined);
  assert.ok(Array.isArray(first.requestedSchema.properties.focus.enumNames));
  assert.equal(first.requestedSchema.properties.focus.oneOf, undefined);
  // 7번째 폼에 중간 요약(G0 추가로 통합 모드는 6문항 뒤)
  assert.ok(c.elicitations[6].params.message.includes('지금까지의 답변을 정리했습니다.'));
  // 평평한 필드만
  for (const e of c.elicitations) for (const s of Object.values(e.params.requestedSchema.properties)) assert.ok(['string', 'number', 'integer', 'boolean'].includes(s.type));
  // 서버 요청 id는 클라이언트 요청 id와 겹치지 않는 문자열
  assert.ok(c.elicitations.every(e => typeof e.id === 'string'));
  assert.equal(new Set(c.elicitations.map(e => e.id)).size, 11);
  await c.close();
  assert.equal(c.stderr, '');
});

test('elicitation: 2025-11-25면 mode form과 oneOf[{const,title}], 경로 4 완주', async () => {
  const c = mockClient({}, answerFrom(PATHS.p4));
  await init(c, '2025-11-25', { elicitation: { form: {} } });
  const r = await c.call('tools/call', { name: 'start_interview', arguments: {} });
  const out = r.result.structuredContent;
  assert.equal(out.type, 'report');
  assert.equal(out.asked_count, 12);
  const p = c.elicitations[0].params;
  assert.equal(p.mode, 'form');
  assert.deepEqual(p.requestedSchema.properties.focus.oneOf.at(-1), { const: 'unknown', title: '잘 모르겠어요' });
  assert.equal(p.requestedSchema.properties.focus.enumNames, undefined);
  // 서버 프로세스는 실제 날짜로 돌기 때문에 연도별 값 대신 구조만 확인한다(연도별 값은 interview.test.mjs에서 고정 날짜로 확인).
  assert.equal(out.engine_outputs.reduction.find(x => x.main).output.result.years.length, 5);
  assert.equal(out.engine_outputs.conversion.filter(x => x.retained_mode === 'dividend_all').length, 6);
  await c.close();
});

test('elicitation: 세 번째 폼에서 decline하면 그 시점 state를 돌려주고 도구 방식으로 이어진다', async () => {
  const path = PATHS.p1;
  const c = mockClient({}, (params, n) => (n === 3 ? { action: 'decline' } : answerFrom(path)(params)));
  await init(c, '2025-06-18', { elicitation: {} });
  const r = await c.call('tools/call', { name: 'start_interview', arguments: {} });
  const out = r.result.structuredContent;
  assert.equal(out.type, 'question');
  assert.equal(out.elicitation.status, 'declined');
  assert.equal(out.question_id, 'G2'); // G0 추가로 세 번째 폼은 G2
  assert.equal(out.progress, '3/12');
  assert.ok(out.state);
  assert.equal(r.result.isError, undefined);
  // 같은 연결에서 answer_interview로 이어 가기
  let cur = out;
  while (cur.type === 'question') {
    const rr = await c.call('tools/call', { name: 'answer_interview', arguments: { state: cur.state, question_id: cur.question_id, answer: path[cur.question_id] } });
    cur = rr.result.structuredContent;
  }
  assert.equal(cur.type, 'report');
  assert.equal(cur.asked_count, 11);
  assert.equal(c.elicitations.length, 3);
  await c.close();
});

test('elicitation: cancel·클라이언트 오류도 state를 돌려준다', async () => {
  const c = mockClient({}, (params, n) => (n === 2 ? { __error: { code: -32601, message: 'no' } } : answerFrom(PATHS.p2)(params)));
  await init(c, '2025-06-18', { elicitation: {} });
  const out = (await c.call('tools/call', { name: 'start_interview', arguments: {} })).result.structuredContent;
  assert.equal(out.elicitation.status, 'unavailable');
  assert.equal(out.question_id, 'G1'); // G0 추가로 두 번째 폼은 G1
  await c.close();
  const c2 = mockClient({}, () => ({ action: 'cancel' }));
  await init(c2, '2025-06-18', { elicitation: {} });
  const o2 = (await c2.call('tools/call', { name: 'start_interview', arguments: { topic: 'devtax' } })).result.structuredContent;
  assert.equal(o2.elicitation.status, 'cancelled');
  assert.equal(o2.question_id, 'G1');
  assert.equal(o2.progress, '1/10'); // F1
  await c2.close();
});

test('elicitation: 폼 답 형식이 틀리면 같은 폼을 재질문 문구와 함께 다시 띄운다', async () => {
  let g3 = 0;
  const c = mockClient({}, (params) => {
    if ('start_date' in params.requestedSchema.properties && g3++ === 0) return { action: 'accept', content: { start_date: '2027-99-99' } };
    return answerFrom(PATHS.p1)(params);
  });
  await init(c, '2025-06-18', { elicitation: {} });
  const out = (await c.call('tools/call', { name: 'start_interview', arguments: {} })).result.structuredContent;
  assert.equal(out.type, 'report');
  assert.equal(out.asked_count, 11);
  const again = c.elicitations.filter(e => 'start_date' in e.params.requestedSchema.properties);
  assert.equal(again.length, 2);
  assert.ok(again[1].params.message.includes('답의 형식이 맞지 않습니다'));
  await c.close();
});

test('elicitation 미지원 클라이언트·url만 지원·환경변수 off·2025-03-26 협상이면 도구 방식(폼 요청 없음)', async () => {
  for (const [caps, env, pv] of [[{}, {}, '2025-11-25'], [{ elicitation: { url: {} } }, {}, '2025-11-25'], [{ elicitation: {} }, { KR_DEV_TAX_ELICITATION: 'off' }, '2025-11-25'], [{ elicitation: {} }, {}, '2025-03-26']]) {
    const c = mockClient(env, () => { throw new Error('폼 요청이 오면 안 됨'); });
    await init(c, pv, caps);
    const out = (await c.call('tools/call', { name: 'start_interview', arguments: {} })).result.structuredContent;
    assert.equal(out.type, 'question');
    assert.equal(out.question_id, 'G0');
    assert.equal(out.elicitation, undefined);
    assert.equal(c.elicitations.length, 0);
    await c.close();
  }
});

test('prompts/list·prompts/get: interview 프롬프트가 start_interview 호출을 지시', async () => {
  const h = createHandler({ env: {}, rules });
  const l = await h({ jsonrpc: '2.0', id: 1, method: 'prompts/list' });
  assert.deepEqual(l.result.prompts.map(p => p.name), ['interview']);
  assert.equal(l.result.prompts[0].arguments[0].name, 'topic');
  assert.equal(l.result.prompts[0].arguments[0].required, false);
  const g = await h({ jsonrpc: '2.0', id: 2, method: 'prompts/get', params: { name: 'interview', arguments: { topic: 'conversion' } } });
  const m = g.result.messages[0];
  assert.equal(m.role, 'user');
  assert.ok(m.content.text.includes('start_interview') && m.content.text.includes('topic="conversion"') && m.content.text.includes('한 번에 하나씩'));
  const d = await h({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'interview' } });
  assert.ok(d.result.messages[0].content.text.includes('topic="all"'));
  assert.equal((await h({ jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'interview', arguments: { topic: 'x' } } })).error.code, -32602);
  assert.equal((await h({ jsonrpc: '2.0', id: 5, method: 'prompts/get', params: { name: 'nope' } })).error.code, -32602);
  assert.equal(PROMPTS.length, 1);
  // 서버 요청에 대한 응답처럼 보이는 메시지는 무시(응답 없음)
  assert.equal(await h({ jsonrpc: '2.0', id: 'kdt-99', result: {} }), null);
});

test('send 없이 만든 핸들러(전송 없음)는 elicitation capability가 있어도 도구 방식', async () => {
  const h = createHandler({ env: {}, rules, now: new Date('2026-12-02T00:00:00Z') });
  await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { elicitation: {} } } });
  const r = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'start_interview', arguments: {} } });
  assert.equal(r.result.structuredContent.type, 'question');
});
