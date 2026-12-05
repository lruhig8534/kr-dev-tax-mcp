// 4차 개선(2026-12-02, 페르소나 시험 보고서 26개의 「확인 필요 항목이 너무 많다」「진단서가 길다」「핵심이 묻힌다」) 회귀 테스트.
// A ⑤ 압축·부록 주제별 묶음, B ① 핵심 함정, C tools/call 텍스트 compact JSON, D 투자·매각 앞둔 법인 한 줄.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FORBIDDEN, stripAllowed } from './helpers.mjs';
import { PATHS, Q, ictx, runPath } from './interview-helpers.mjs';
import { R3P, runR } from './persona3-cases.mjs';
import { caseReport } from './next3-cases.mjs';
import { TREE } from '../src/interview/index.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { createHandler } from '../src/rpc.js';

const ON = { ...ictx, consultEnabled: true };
const OFF = { ...ictx, env: { KR_DEV_TAX_CONSULT: 'off' }, consultEnabled: false };
const C = TREE.report;
const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);
// 핵심 함정 문장 판단은 「~주세요.」도 한 문장으로 센다.
const strict = s => s.split(/(?<=[다요]\.|\)\.)\s+/).filter(Boolean);
const unk = over => r => over[r.question_id] ?? Object.fromEntries(r.fields.map(f => [f.name, f.enum ? (f.required === false ? f.enum[0] : 'unknown') : f.type === 'boolean' ? false : null]));
const sec = (md, a, b) => md.slice(md.indexOf(a), b ? md.indexOf(b) : undefined);
const ALL = () => [
  ...Object.entries(PATHS).map(([k, a]) => [k, runPath(a, 'all', {}, ON).report]),
  ...Object.entries(Q).map(([k, a]) => [k, runPath(a, 'all', {}, ON).report]),
  ...['R1', 'R2', 'R3', 'R4'].map(k => [k, runR(k, 'all', {}, ON).report]),
  ['R5', runR('R5', 'conversion', {}, ON).report]
];

// ---------- A ----------
test('A. ⑤ 본문은 최대 3행, 그 아래 「그 밖의 확인 항목 n개」 한 줄, 부록은 주제별 묶음 최대 5개(행 나열 없음)', () => {
  for (const [k, rep] of ALL()) {
    const R = rep.report, md = rep.report_markdown, c = R.confirm_counts;
    assert.ok(R.assumptions_top.length <= 3, k);
    const s5 = sec(md, '## ⑤', '## ⑥');
    assert.ok(s5.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| 항목')).length <= 3, k);
    assert.ok(!s5.includes('위 표') && !s5.includes('전문가 확인 항목'), k);
    if (!c.rest) { assert.ok(!md.includes('## 부록'), k); continue; }
    assert.ok(s5.includes(`나머지 확인 항목 ${c.rest}개는 아래에 주제별로 모았습니다.`), k);
    const app = sec(md, '## 부록');
    assert.ok(app.startsWith(`## 부록: 나머지 확인 항목 ${c.rest}개(주제별)`), k);
    const lines = app.split('\n').filter(l => l.startsWith('- '));
    assert.ok(lines.length >= 1 && lines.length <= 5, `${k} 묶음 ${lines.length}`);
    assert.equal(lines.length, R.assumption_groups.length, k);
    for (const l of lines) assert.match(l, /^- [^:]+: \d+개\(예: .+\)$/, `${k} ${l}`);
    assert.equal(R.assumption_groups.reduce((s, g) => s + g.count, 0), c.rest, k);
    // 전체 목록은 JSON에 그대로 남는다.
    assert.equal(R.assumptions_expert.length, c.rest, k);
    assert.ok(R.assumption_groups.every(g => C.confirm_groups.some(x => x.name === g.topic)), k);
  }
});

test('A. ⑤ 순서: 결론을 바꾸는 사실 > 기한이 걸린 일 > 나머지(Q2: 업종코드 → 원천징수 → 연구·스톡옵션)', () => {
  const R = runPath(Q.Q2, 'all', {}, ON).report.report;
  assert.deepEqual(R.assumptions_top.map(a => a.item), ['업종 선택과 사업자등록 업종코드', '원천징수 신고·납부(묻지 못한 항목)', '연구 조직·스톡옵션 계획(묻지 못한 항목)']);
  // R3: 「잘 모르겠어요」로 답한 결제대행사 정산이 맨 위
  assert.ok(runR('R3', 'all', {}, ON).report.report.assumptions_top[0].item.startsWith('해외 결제대행사 정산 방식'));
});

test('A. 부록 묶음: 엔진·낱말로 주제를 정한다(원천징수 근거는 외주·원천징수, 부가가치세 근거는 매출·부가가치세)', () => {
  const g = runR('R4', 'all', {}, ON).report.report.assumption_groups;
  const names = g.map(x => x.topic);
  assert.deepEqual(names, ['창업감면 요건', '매출·부가가치세', '외주·원천징수']);
  assert.ok(g[2].line.includes('원천징수대상 사업소득 범위'));
  assert.ok(g[1].line.includes('부가가치세'));
});

test('A. 상담 전송 본문에는 직접 확인할 상위 3개 이름을 쓴다', async () => {
  const r = runPath(Q.Q2, 'all', {}, ON).report;
  _resetSubmitted();
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0006-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } }) }; };
  await requestInterviewConsult({ state: r.state, contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '네, 개인정보 수집·이용에 동의하고 국외 이전에도 동의합니다.' }, { rules: ictx.rules, now: ictx.now, env: {}, fetchImpl });
  const body = calls[0].params.arguments.content;
  const c = r.report.confirm_counts;
  assert.ok(body.includes('[먼저 확인할 것]'));
  for (const a of r.report.assumptions_top) assert.ok(body.includes(a.item));
  assert.ok(!body.includes('⑤'));
  assert.equal(c.top, 3);
});

test('A. 진단서 응답의 대화 모델 안내에 「전체 목록은 report.assumptions_expert」가 있다', () => {
  const r = runPath(Q.Q2, 'all', {}, ON).report;
  assert.ok(r.agent_note.includes('report.assumptions_expert'));
});

// ---------- B ----------
test('B(1). 해외 결제대행사 원화 정산이면 ①의 마지막 문장이 영세율 함정(R3, P1)', () => {
  for (const c of [runR('R3', 'all', {}, ON).report.report.conclusion, caseReport('P1').report.conclusion]) {
    const ss = strict(c);
    assert.ok(ss.length <= 3, c);
    assert.equal(ss.at(-1), C.key_traps.pg_krw.sentence);
  }
});

test('B(2). 프리랜서 원천징수를 하지 않았거나 일부만 했으면 ①의 마지막 문장이 원천징수 함정, 매번 했으면 없음', () => {
  for (const wd of ['partly', 'no']) {
    const r = runPath(unk({ ...R3P.R4, C2a: { withholding_done: wd } })).report.report;
    const ss = strict(r.conclusion);
    assert.ok(ss.length <= 3, r.conclusion);
    assert.equal(ss.at(-1), C.key_traps.withholding.sentence[wd]);
    assert.ok(r.actions.some(a => a.id === 'ACT-WITHHOLDING-FIX'), '③에 원천징수 정리 할 일');
  }
  assert.ok(!runPath(unk({ ...R3P.R4, C2a: { withholding_done: 'yes' } })).report.report.conclusion.includes('원천징수'));
  // ①에 이미 「가장 먼저 볼 것: 프리랜서 외주비 원천징수 정리」가 있으면 다시 쓰지 않는다.
  const d = runPath(unk({ ...R3P.R4, G0: { focus: 'devtax' }, C2a: { withholding_done: 'no' } })).report.report.conclusion;
  assert.equal(d.split('원천징수').length - 1, 1, d);
});

test('B(3). 창업으로 보지 않는 사유가 있으면 ①에 그 문장(법인전환 주제는 마지막 문장), 이미 있으면 반복하지 않음', () => {
  const p5 = runPath(unk({ ...PATHS.p5, B0: { current_reduction_rate: 'unknown' } }), 'conversion').report.report.conclusion;
  assert.ok(strict(p5).length <= 3, p5);
  assert.equal(strict(p5).at(-1), `${TREE.traps['T-01'].title}.`);
  const v6 = caseReport('V6').report.conclusion;
  assert.equal(v6.split('창업으로 보지 않').length - 1, 1, v6);
  const p5all = runPath(unk({ ...PATHS.p5, B0: { current_reduction_rate: 'unknown' } })).report.report.conclusion;
  assert.ok(!p5all.includes(TREE.traps['T-01'].title), p5all);
});

test('B. 모든 대표 경로에서 ①은 3문장 이내', () => {
  for (const [k, rep] of ALL()) assert.ok(sentences(rep.report.conclusion).length <= 3, `${k}: ${rep.report.conclusion}`);
});

// ---------- C ----------
test('C. tools/call 결과의 content 텍스트는 들여쓰기 없는 compact JSON이며 structuredContent와 같다', async () => {
  const h = createHandler({ env: { KR_DEV_TAX_IMAGES: 'off' }, now: ictx.now });
  await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  let res = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'start_interview', arguments: {} } });
  for (let i = 0; i < 40 && res.result.structuredContent.type === 'question'; i++) {
    const out = res.result.structuredContent;
    const a = Q.Q2[out.question_id] ?? (out.question_id === 'G0' ? { focus: 'all' } : unk({})(out));
    res = await h({ jsonrpc: '2.0', id: 10 + i, method: 'tools/call', params: { name: 'answer_interview', arguments: { session_id: out.session_id, question_id: out.question_id, answer: a } } });
  }
  assert.equal(res.result.structuredContent.type, 'report');
  const t = res.result.content[0].text;
  assert.equal(t, JSON.stringify(res.result.structuredContent));
  assert.ok(!t.includes('\n  "'), '들여쓰기 없음');
  assert.deepEqual(JSON.parse(t), res.result.structuredContent);
});

// ---------- D ----------
test('D. 운영 중 법인 + 지분 희석 가능성 또는 스톡옵션 부여·계획이면 상담 안내에 투자·매각 검토 한 줄(상담 켜짐일 때만)', () => {
  const line = C.consult_exit.line;
  const six = r => sec(r.report_markdown, '## ⑥', '## ⑦');
  const r2 = runR('R2', 'all', {}, ON).report;
  assert.equal(r2.report.consult.exit_review, line);
  assert.ok(six(r2).includes(line));
  // 상담 꺼짐: 없음
  const off = runR('R2', 'all', {}, OFF).report;
  assert.ok(!off.report_markdown.includes(line));
  // 지분 희석만(스톡옵션 없음), 스톡옵션만(희석 없음)
  const base = { ...R3P.R2, C3: { rnd: 'no', stock_option: 'no' } };
  // 지분 희석 질문(A3a)은 통합 인터뷰 12문항 안에 들지 않아 감면 주제로 확인한다.
  assert.ok(runPath(unk({ ...base, A3a: { dilution_risk: 'yes' } }), 'reduction', {}, ON).report.report_markdown.includes(line));
  assert.ok(!runPath(unk({ ...base, A3a: { dilution_risk: 'no' } }), 'reduction', {}, ON).report.report_markdown.includes(line));
  for (const so of ['granted', 'yes', 'planning']) assert.ok(runPath(unk({ ...base, A3a: { dilution_risk: 'no' }, C3: { rnd: 'no', stock_option: so } }), 'all', {}, ON).report.report_markdown.includes(line), so);
  assert.ok(!runPath(unk({ ...base, A3a: { dilution_risk: 'no' } }), 'all', {}, ON).report.report_markdown.includes(line));
  // 운영 중 법인이 아니면(창업 예정 법인 Q5는 희석 가능성 있음이라도) 없음
  assert.ok(!runPath(Q.Q5, 'all', {}, ON).report.report_markdown.includes(line));
});

// ---------- 공통 ----------
test('새 문구(트리 데이터)에 금지어가 없고, 진단서 전체에도 없다', () => {
  const fresh = JSON.stringify([C.confirm_rest_line, C.confirm_appendix_title, C.confirm_group_line, C.confirm_groups.map(g => g.name), C.confirm_agent_note, C.key_traps, C.consult_exit.line]);
  for (const w of FORBIDDEN) assert.ok(!fresh.includes(w), w);
  for (const [k, rep] of ALL()) for (const w of FORBIDDEN) assert.ok(!stripAllowed(rep.report_markdown).includes(w), `${k} ${w}`);
});
