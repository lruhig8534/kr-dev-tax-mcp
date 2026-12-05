// 페르소나 5명 시험(2026-12-02) P0 반영 회귀 테스트. 번호는 지시 항목 번호(1~7)를 따른다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, NOW } from './helpers.mjs';
import { PATHS, NEW_ANSWERS, runPath, ictx, startInterview, answerInterview, getInterviewReport } from './interview-helpers.mjs';
import { TREE } from '../src/interview/index.js';
import { saveSession, loadSession, _resetSessions, _sessionCount, SESSION_TTL_MS, SESSION_MAX } from '../src/interview/session.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { listTools, SERVER_INSTRUCTIONS } from '../src/tools.js';

const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);
const mainR = (rep, e) => rep.engine_outputs.reduction.find(x => x.entity === e && x.main).output;

/** session_id만으로 끝까지 진행 */
function runBySession(answers, topic = 'all') {
  let r = startInterview({ topic }, ictx);
  const seq = [], rs = [r];
  for (let i = 0; i < 40 && r.type === 'question'; i++) {
    const a = answers[r.question_id] ?? NEW_ANSWERS[r.question_id] ?? (r.question_id === 'G0' ? { focus: 'all' } : undefined);
    if (a === undefined) throw new Error(`답 없음 ${r.question_id}`);
    seq.push(r.question_id);
    r = answerInterview({ session_id: r.session_id, question_id: r.question_id, answer: a }, ictx);
    rs.push(r);
    if (r.error) throw new Error(JSON.stringify(r.error));
  }
  return { report: r, seq, rs };
}

/** P4 최민호: 부산 1인 앱 개발자, 법인 생각 없음, 앱스토어 해외·국내 매출, 필리핀 개인 외주 */
export const P4 = { G0: { focus: 'devtax' }, G1: { situation: 'run_ind_stay' }, G2: { origin: 'new' }, G3: { start_date: '2026-03-02' }, G4: { sido: '부산광역시', sigungu: '해운대구' }, G5: { revenue_main: 'overseas_b2c_appstore', revenue_second: 'domestic_b2c_appstore' }, A1: { age: 45 }, A2: { industry: 'software_dev_supply' }, A5: { revenue_y1: 90000000, revenue_y2: 130000000 }, C2: { outsource_main: 'overseas_individual', outsource_second: 'none' }, C3: { rnd: 'no' } };

test('1. 세션: 응답마다 8자 session_id를 주고, session_id만으로 끝까지 진행·진단서·상담 신청이 된다', async () => {
  const s = startInterview({}, ictx);
  assert.match(s.session_id, /^[a-z2-9]{8}$/);
  const { report, rs } = runBySession(PATHS.p1);
  assert.equal(report.type, 'report');
  assert.ok(rs.every(r => r.session_id === rs[0].session_id));
  const again = getInterviewReport({ session_id: report.session_id }, ictx);
  assert.equal(again.report_markdown, report.report_markdown);
  _resetSubmitted();
  const calls = [];
  const c = await requestInterviewConsult({ session_id: report.session_id, contact: 'a@b.co', consent: true, consentTransfer: true, consent_quote: '네 둘 다 동의합니다' }, { rules, now: NOW, env: {}, fetchImpl: async (u, i) => { calls.push(i); return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"id":"0b1c2d3e-0007-4a5b-8c6d-7e8f90a1b2c3","message":"상담 신청을 접수했습니다."}' }] } }) }; } });
  assert.equal(c.sent, true);
  assert.equal(calls.length, 1);
  assert.ok(rs[1].agent_note.includes('session_id') && rs[1].agent_note.includes('예비'));
  const desc = listTools({}).find(t => t.name === 'answer_interview').description;
  assert.ok(desc.includes('session_id') && desc.includes('예비'));
  assert.ok(SERVER_INSTRUCTIONS.includes('session_id'));
});

test('1. 세션: session_id가 우선이고, 서버가 다시 시작되면 state로 복구, 둘 다 없거나 실패면 안내', () => {
  let r = startInterview({}, ictx);
  r = answerInterview({ session_id: r.session_id, question_id: 'G0', answer: { focus: 'all' } }, ictx);
  // 손상된 state를 함께 보내도 session_id가 우선
  const ok = answerInterview({ session_id: r.session_id, state: r.state.slice(0, -3) + 'xyz', question_id: 'G1', answer: { situation: 'pre_ind' } }, ictx);
  assert.equal(ok.question_id, 'G2');
  // 재시작(세션 사라짐)
  _resetSessions();
  const lost = answerInterview({ session_id: ok.session_id, question_id: 'G2', answer: { origin: 'new' } }, ictx);
  assert.equal(lost.error.code, 'session_not_found');
  assert.ok(lost.error.fixes[0].includes('state'));
  const rec = answerInterview({ session_id: ok.session_id, state: ok.state, question_id: 'G2', answer: { origin: 'new' } }, ictx);
  assert.equal(rec.question_id, 'G3');
  assert.equal(rec.session_id, ok.session_id); // 같은 세션 id로 복구
  const next = answerInterview({ session_id: rec.session_id, question_id: 'G3', answer: { start_date: '2027-03-02' } }, ictx);
  assert.equal(next.question_id, 'G4');
  assert.equal(answerInterview({ question_id: 'G3', answer: {} }, ictx).error.code, 'missing');
  assert.equal(getInterviewReport({ session_id: 'nope1234' }, ictx).error.code, 'session_not_found');
});

test('1. 세션 정리: 2시간이 지나면 사라지고 최대 200개를 넘지 않는다', () => {
  _resetSessions();
  const t0 = 1_000_000;
  saveSession('oldone11', { a: 1 }, t0);
  assert.deepEqual(loadSession('oldone11', t0 + 1000), { a: 1 });
  assert.equal(loadSession('oldone11', t0 + SESSION_TTL_MS + 1), null);
  for (let i = 0; i < SESSION_MAX + 15; i++) saveSession(`s${String(i).padStart(7, '0')}`, { i }, t0 + i);
  assert.equal(_sessionCount(), SESSION_MAX);
  assert.equal(loadSession('s0000000', t0 + 300), null); // 가장 오래된 것부터 정리
  assert.ok(loadSession(`s${String(SESSION_MAX + 14).padStart(7, '0')}`, t0 + 300));
});

test('1. answers를 answer의 별칭으로 받고, 모든 필드가 선택인 질문은 {}를 「잘 모르겠어요」로 받는다', () => {
  let r = startInterview({ topic: 'conversion' }, ictx);
  r = answerInterview({ session_id: r.session_id, question_id: 'G1', answers: { situation: 'pre_undecided' } }, ictx);
  assert.equal(r.question_id, 'B1');
  r = answerInterview({ session_id: r.session_id, question_id: 'B1', answers: { annual_profit: 80000000 } }, ictx);
  const b2 = answerInterview({ session_id: r.session_id, question_id: 'B2', answer: {} }, ictx);
  assert.equal(b2.question_id, 'B3');
  assert.equal(b2.reask, undefined);
  // enum 필드가 있는 질문은 빈 답이면 다시 묻는다
  const e = answerInterview({ session_id: b2.session_id, question_id: 'B3', answer: {} }, ictx);
  assert.equal(e.question_id, 'B3');
  assert.ok(e.reask);
  const fin = answerInterview({ session_id: b2.session_id, question_id: 'B3', answer: { retained_plan: 'retain' } }, ictx);
  assert.equal(fin.type, 'report');
  assert.ok(fin.report.assumptions.some(a => a.item === '대표 급여(잘 모르겠어요)'));
});

// 2026-12-02 4차 개선(A): ⑤ 본문 상위 5개 → 3개, 부록은 행 나열 대신 주제별 묶음(페르소나 시험 「확인 필요 항목이 너무 많다」).
test('2. ①은 2~3문장, ⑤ 본문은 상위 3개, 나머지는 주제별로 묶은 부록, ①의 문장을 ②·④에 반복하지 않음', () => {
  for (const k of ['p1', 'p2', 'p3', 'p4', 'p5']) {
    const { report } = runPath(PATHS[k]);
    const c = report.report.conclusion;
    const n = sentences(c).length;
    assert.ok(n >= 1 && n <= 3, `${k}: ${n}문장 ${c}`);
    assert.ok(report.report.assumptions_top.length <= 3);
    const md = report.report_markdown;
    const sec5 = md.slice(md.indexOf('## ⑤'), md.indexOf('## ⑥'));
    assert.ok(sec5.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| 항목')).length <= 3, k);
    if (report.report.assumptions_expert.length) {
      assert.ok(sec5.includes(`나머지 확인 항목 ${report.report.assumptions_expert.length}개는 아래에 주제별로 모았습니다.`));
      assert.ok(md.includes(`## 부록: 나머지 확인 항목 ${report.report.assumptions_expert.length}개(주제별)`));
      assert.ok(md.indexOf('## 부록') > md.indexOf('## ⑦'));
    }
    for (const sen of sentences(c)) {
      if (sen.startsWith('확인되지 않은 항목이 있어')) continue;
      assert.ok(!report.report.basis.some(b => b.result.includes(sen.replace(/\.$/, ''))), `${k} ② 반복: ${sen}`);
      assert.ok(!report.report.traps.some(t => t.text.includes(sen.replace(/\.$/, ''))), `${k} ④ 반복: ${sen}`);
    }
  }
});

test('3. G0 「가장 궁금한 것」: 통합 첫 질문·상한 포함·보호, 주제별로 ①·③ 순서가 바뀐다', () => {
  assert.equal(startInterview({}, ictx).question_id, 'G0');
  assert.equal(startInterview({ topic: 'reduction' }, ictx).question_id, 'G1');
  assert.ok(TREE.limits.protected.includes('G0'));
  const conv = runPath({ ...PATHS.p2, G0: { focus: 'conversion' } }).report;
  assert.ok(conv.report.conclusion.startsWith('지금 가정'));
  const red = runPath({ ...PATHS.p2, G0: { focus: 'reduction' } }).report;
  assert.ok(red.report.conclusion.includes('같다면, 청년 요건에 해당하지 않아'));
  const dev = runPath({ ...PATHS.p3, G0: { focus: 'devtax' } });
  assert.ok(dev.report.report.conclusion.startsWith('매출·외주 세금 점검 결과'));
  assert.ok(dev.seq.includes('C1c')); // 명세 4절: 결론을 바꾸는 정산 통화를 C2a보다 먼저 지킴
  assert.ok(dev.report.dropped_questions.includes('C2a'));
  assert.ok(dev.report.asked_count <= 12);
  const acts = dev.report.report.actions;
  assert.equal(acts[0].id, 'ACT-WITHHOLDING-CHECK'); // C2a를 묻지 못했으므로 「정리」가 아니라 「확인」(2차 시험 반영)
  const firstNonDev = acts.findIndex(a => a.topic !== 'devtax');
  assert.ok(firstNonDev === -1 || acts.slice(firstNonDev).every(a => a.topic !== 'devtax'), JSON.stringify(acts.map(a => a.topic)));
  const convActs = runPath({ ...PATHS.p2, G0: { focus: 'conversion' } }).report.report.actions;
  assert.equal(convActs[0].topic, 'conversion');
});

test('3. 「개인사업자로 운영 중이고 법인 생각은 없어요」면 개인·법인 비교(B)를 묻지 않는다', () => {
  const { report, seq } = runPath(P4);
  assert.ok(!seq.some(q => q.startsWith('B')));
  assert.ok(seq.includes('C3')); // B를 빼서 생긴 자리로 연구 조직 질문까지 묻는다
  assert.equal(report.engine_outputs.conversion.length, 0);
  assert.ok(!report.report.conclusion.includes('손익분기'));
  assert.ok(report.report.conclusion.startsWith('앱스토어 국내·해외 매출 세금 점검 결과'));
  assert.equal(mainR(report, 'individual').inputs_echo.entity_type, 'individual');
  assert.ok(!report.report.actions.some(a => a.id === 'ACT-CONVERSION'));
});

test('4. 법인 감면 결론에 최저한세(중소기업 7%, 2억원 이하 구간 실제 감면 산출세액의 30%까지)를 함께 쓴다(rules 값 기준)', () => {
  const { report } = runPath(PATHS.p3);
  const c = report.report.conclusion;
  assert.ok(c.includes('최저한세(중소기업 7%)') && c.includes('과세표준 2억원 이하 구간') && c.includes('산출세액의 30%까지'), c);
  assert.equal(rules.values.corp_min_tax_rate_sme.value, 0.07);
  assert.equal(rules.tables.corp_brackets.rows[0].rate, 0.1);
  const ind = runPath(PATHS.p1).report.report.conclusion;
  assert.ok(!ind.includes('최저한세'));
});

test('5. ③·⑤ 원천징수 일치, 할 일 번호 연속, T-17 제목, 중간 요약·진행 수 일관, 고소득 경고는 법인 유리일 때만', () => {
  // P3 이하은: 프리랜서 원천징수 미이행인데 C2a가 예산으로 빠져도 ③과 ⑤가 일치
  const P3 = { G0: { focus: 'conversion' }, G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2023-05-08' }, G4: { sido: '경기도', sigungu: '화성시' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 31 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, B1: { annual_profit: 140000000 }, B2: { ceo_salary: 60000000, dependents: 2 }, B3: { corp_extra_cost: null, retained_plan: 'retain' }, C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'no' }, C3: { rnd: 'no' } };
  const p3 = runPath(P3);
  const rep = p3.report.report;
  const wRow = rep.assumptions.find(a => a.item.startsWith('원천징수 신고·납부'));
  const hasAct = rep.actions.some(a => a.id === 'ACT-WITHHOLDING-FIX');
  if (wRow) assert.ok(hasAct, '⑤에 할 일에 넣는다고 했으면 ③에도 있어야 함');
  if (p3.seq.includes('C2a')) assert.ok(hasAct);
  rep.actions.forEach((a, i) => assert.equal(a.no, i + 1));
  assert.ok(!rep.actions.some(a => 'rank' in a));
  // 개인 유리 결과에서는 고소득(법인 유리 폭) 경고를 내지 않는다
  const prim = p3.report.engine_outputs.conversion.find(x => x.primary);
  assert.ok(prim.output.result.difference < 0);
  assert.ok(!rep.review_points.includes(TREE.report.high_income_note));
  // T-17 제목: 해외 개인만이면 해당 외주 제목을 표시한다.
  const p4 = runPath(P4).report;
  const t17 = p4.report.traps.find(t => t.id === 'T-17');
  if (t17) assert.equal(t17.title, '해외 개인에게 외주를 맡겼다면 일한 장소와 결과물 권리를 누가 갖는지부터 정리하세요');
  // 진행 수: remaining_estimate는 답할 때마다 1씩 줄고, 중간 요약의 「최대 n개」와 같다
  const { responses } = runPath(PATHS.p2);
  const qs = responses.filter(r => r.type === 'question');
  qs.forEach((r, i) => { if (i) assert.equal(r.progress_detail.remaining_estimate, qs[i - 1].progress_detail.remaining_estimate - 1); });
  const mid = qs.find(r => r.midpoint_summary);
  assert.ok(mid.midpoint_summary.includes(`남은 질문은 최대 ${mid.progress_detail.remaining_estimate}개`), mid.midpoint_summary);
});

test('6. ② 연도별 표에 연환산 금액·사유, 급여가 같은 값으로 줄면 한 줄로 합치고 안내 1회', () => {
  const corp = runPath({ G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2026-07-01' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A1: { age: 45 }, A2: { industry: 'programming' }, A5: { revenue_y1: 60000000, revenue_y2: null } }, 'reduction').report;
  assert.ok(corp.report_markdown.includes('| 2026 | 0% | 입력 60,000,000원 → 1년 미만이라 연환산 119,021,739원(일수 기준)·120,000,000원(월수 기준), 기준 104,000,000원 초과 |'), corp.report_markdown);
  const low = runPath({ ...PATHS.p2, G0: { focus: 'conversion' }, B1: { annual_profit: 30000000 }, B2: { ceo_salary: null, dependents: 1 } }).report;
  const md = low.report_markdown;
  assert.ok(md.includes('| 30,000,000·40,000,000·60,000,000원(실제 반영'), md);
  const salRows = low.report.assumptions.filter(a => a.item.startsWith('대표 급여(법인 운영비'));
  assert.ok(salRows.length >= 1 && salRows.length <= 2);
  assert.equal(salRows.filter(a => a.why.includes('급여 입력은 이익 범위로 제한')).length, 1);
});

test('7. 선택지: C1 「둘 다」, G5 구글플레이·Stripe 기업 정산 문구, 혼자 창업이면 A3 법인형 문구·A3a 생략', () => {
  const both = runPath({ ...PATHS.p3, G0: { focus: 'devtax' }, C1: { b2b_collection: 'both', customer_kr_pe: 'no' } }).report;
  const col = both.engine_outputs.devtax.inputs_echo.collection_methods;
  assert.ok(col.includes('fx_bank_krw') && col.includes('overseas_pg_settlement'));
  assert.ok(both.report.actions.some(a => a.id === 'ACT-FX-EVIDENCE') || both.report.actions.length === 5);
  assert.ok(both.engine_outputs.devtax.result.items.some(i => i.id === 'V-4'));
  const g5 = TREE.questions.G5.selection.options;
  assert.ok(g5.find(o => o.value === 'domestic_b2c_appstore').label.includes('구글플레이'));
  assert.ok(g5.find(o => o.value === 'overseas_b2c_appstore').label.includes('구글플레이'));
  assert.ok(g5.find(o => o.value === 'overseas_b2c_web_stripe').label.includes('기업'));
  // 개인·법인 미정이면 법인 지분 계획을 묻는다.
  let r = startInterview({ topic: 'reduction' }, ictx);
  const ans = { G1: { situation: 'pre_undecided' }, G2: { origin: 'new' }, G3: { start_date: '2027-01-04' }, G4: { sido: '서울특별시', sigungu: '마포구' }, A1: { age: 29 }, A2: { industry: 'software_dev_supply' } };
  while (r.type === 'question' && r.question_id !== 'A3') r = answerInterview({ session_id: r.session_id, question_id: r.question_id, answer: ans[r.question_id] }, ictx);
  assert.ok(r.ask === '법인을 세우면 지분을 어떻게 나눌 계획인가요?');
  assert.equal(r.choices[0].value, 'yes_solo');
  const solo = answerInterview({ session_id: r.session_id, question_id: 'A3', answer: { largest_shareholder: 'yes_solo' } }, ictx);
  assert.notEqual(solo.question_id, 'A3a');
  const fin = solo.type === 'report' ? solo : runPath({ ...ans, A3: { largest_shareholder: 'yes_solo' }, A4: { decline_area: 'no' } }, 'reduction').report;
  assert.equal(mainR(fin, 'corporation').inputs_echo.is_largest_shareholder, 'yes');
  assert.ok(!fin.report.assumptions.some(a => a.item.includes('지분이 줄어들 가능성')));
  const co = runPath({ ...ans, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'yes' } }, 'reduction');
  assert.ok(co.seq.includes('A3a'));
});
