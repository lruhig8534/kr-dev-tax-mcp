// 2차 페르소나 시험(2026-12-02) 진단 쪽 P0 2~5번 회귀 테스트. 번호는 보고서의 P0 번호를 따른다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, NOW, FORBIDDEN } from './helpers.mjs';
import { PATHS, NEW_ANSWERS, runPath, ictx, startInterview, answerInterview } from './interview-helpers.mjs';
import { TREE } from '../src/interview/index.js';
import { requestInterviewConsult, _resetSubmitted } from '../src/interview/consult.js';
import { checkStartupTaxReduction } from '../src/tools/reduction.js';
import { rateFactsOf } from '../src/interview/report.js';
import { listTools, SERVER_INSTRUCTIONS } from '../src/tools.js';

const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);
/** 질문 번호·필드명·내부 항목 번호(C1c, A6, venture_status, T-24 등) 노출 검사 */
const CODE = /\b[A-Z]\d{1,2}[a-z]?\b|\bT-\d|[a-z]{2,}_[a-z_]+/g;

/** 모르는 질문은 「잘 모르겠어요」로 답하는 시나리오(내부 코드가 가장 많이 드러나는 경로) */
const BASE = { G0: { focus: 'all' }, G1: { situation: 'run_corp' }, G2: { origin: 'new' }, G3: { start_date: '2025-09-01' }, G4: { sido: '대전광역시', sigungu: '유성구' }, G5: { revenue_main: 'overseas_b2c_appstore', revenue_second: 'domestic_b2c_appstore' }, A1: { age: 30 }, A2: { industry: 'software_dev_supply' }, A3: { largest_shareholder: 'yes' }, A3a: { dilution_risk: 'no' }, C1: { b2b_collection: 'unknown', customer_kr_pe: 'unknown' }, C2: { outsource_main: 'overseas_individual', outsource_second: 'none' }, C2a: { withholding_done: 'unknown' }, C3: { rnd: 'no', stock_option: 'no' }, A4: { decline_area: 'no' }, A5: { revenue_y1: null, revenue_y2: null } };
const runUnknown = (over = {}, topic = 'all') => runPath(r => {
  const a = { ...BASE, ...over, ...NEW_ANSWERS }[r.question_id];
  if (a !== undefined) return a;
  return Object.fromEntries(r.fields.map(f => [f.name, f.enum ? 'unknown' : f.type === 'boolean' ? false : null]));
}, topic);

const jsonRes = body => ({ ok: true, status: 200, json: async () => body });
const consultBody = async state => {
  _resetSubmitted();
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(JSON.parse(init.body)); return jsonRes({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id: '0b1c2d3e-0006-4a5b-8c6d-7e8f90a1b2c3', message: '상담 신청을 접수했습니다.' }) }] } }); };
  await requestInterviewConsult({ state, contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: '네, 개인정보 수집·이용에 동의하고 국외 이전에도 동의합니다.' }, { rules, now: NOW, env: {}, fetchImpl });
  return calls[0].params.arguments.content;
};

const SCENARIOS = () => [
  ['p1', runPath(PATHS.p1).report], ['p2', runPath(PATHS.p2).report], ['p3', runPath(PATHS.p3).report], ['p4', runPath(PATHS.p4).report], ['p5', runPath(PATHS.p5).report],
  ['모름 다수', runUnknown().report], ['devtax 1순위', runPath({ ...PATHS.p3, G0: { focus: 'devtax' } }).report]
];

test('P0-2. ⑤·부록·상담 본문에 질문 번호·필드명(C1c, A6, venture_status 등)이 보이지 않는다', async () => {
  for (const [name, rep] of SCENARIOS()) {
    const md = rep.report_markdown;
    assert.deepEqual([...new Set(md.match(CODE) || [])], [], `${name} 진단서`);
    const c = await consultBody(rep.state);
    assert.deepEqual([...new Set(c.match(CODE) || [])], [], `${name} 상담 본문`);
  }
  // 묻지 못했거나 모른다고 한 항목은 이용자 언어 이름으로 나온다.
  const md = runUnknown().report.report_markdown;
  assert.ok(md.includes('해외 결제대행사 정산 방식(') || md.includes('해외 개인 외주의 작업 장소·결과물 권리('), md);
  assert.ok(!md.includes('・'));
});

test('P0-2. 대화 중 말씀하신 값 행도 질문 이름으로 표시한다', () => {
  const r = startInterview({}, ictx);
  assert.equal(r.question_id, 'G0');
  const { report } = runPath({ ...PATHS.p1, G0: { focus: 'all' } }, 'all', { prefill: [{ question_id: 'A1', answer: { age: 29 }, user_quote: '저는 29살입니다.' }] });
  const row = report.report.assumptions.find(a => a.kind === '대화 중 말씀하신 값');
  assert.ok(row && row.item === '대표 나이 답(대화 중 말씀하신 값)', JSON.stringify(row));
  assert.deepEqual([...new Set(report.report_markdown.match(CODE) || [])], []);
});

test('P0-2. 부록 중복 제거와 개수 기준 일치: ⑤ 표 + 부록 = 전체, ①·⑤·부록 제목·상담 본문이 같은 수', async () => {
  for (const [name, rep] of SCENARIOS()) {
    const R = rep.report;
    const items = R.assumptions.map(a => a.item.replace(/[\s.,;:·・()「」~-]/g, ''));
    assert.equal(new Set(items).size, items.length, `${name} 중복 항목`);
    const c = R.confirm_counts;
    assert.equal(c.total, R.assumptions.length);
    assert.equal(c.top + c.rest, c.total, name);
    assert.equal(R.assumptions_top.length, c.top);
    assert.equal(R.assumptions_expert.length, c.rest);
    const md = rep.report_markdown;
    // 2026-12-02 4차 개선(A): 「모두 n개(위 표, 부록)」 줄 대신 「나머지 확인 항목 n개는 아래에 주제별로 모았습니다.」, 부록은 주제별 묶음
    if (c.total && !c.rest) assert.ok(md.includes(`확인이 필요한 ${c.total}개 항목을 위 표에 모두 적었습니다.`), name);
    if (c.rest) assert.ok(md.includes(`## 부록: 나머지 확인 항목 ${c.rest}개(주제별)`) && md.includes(`나머지 확인 항목 ${c.rest}개는 아래에 주제별로 모았습니다.`), name);
    if (c.rest) assert.equal(R.assumption_groups.reduce((s, g) => s + g.count, 0), c.rest, `${name} 묶음 합계`);
    const m = R.conclusion.match(/확인 필요 (\d+)개/);
    if (m) assert.equal(Number(m[1]), c.total, `${name} ①`);
    const body = await consultBody(rep.state);
    assert.ok(body.includes('[먼저 확인할 것]'), `${name} 상담 본문`);
    for (const a of R.assumptions_top) assert.ok(body.includes(a.item), `${name} 확인 항목`);
    assert.ok(!body.includes('⑤'));
    // ①은 3문장 이내
    assert.ok(sentences(R.conclusion).length <= 3, R.conclusion);
  }
  // ①의 「확인 필요」 개수가 실제로 나오는 경로가 있다.
  assert.ok(runPath({ ...PATHS.p3, G0: { focus: 'devtax' } }).report.report.conclusion.match(/해당 \d+개, 확인 필요 \d+개/));
});

test('P0-2. 앱마켓 국내·해외 항목이 같은 말을 부록에 두 번 쓰지 않는다', () => {
  const { report } = runUnknown();
  const texts = report.report.assumptions.map(a => a.item);
  assert.equal(texts.filter(t => t.startsWith('앱마켓 수수료')).length, 1, texts.join('\n'));
  assert.equal(texts.filter(t => t.startsWith('388의')).length, 1);
  // 해외 개인 외주의 장소·결과물 권리는 하나의 질문 이름 행으로만 나온다.
  assert.ok(!texts.includes('해외 개인의 작업 장소') && !texts.includes('결과물 권리 귀속'));
});

test('P0-3. 원천징수 처리 여부를 묻지 못했거나 모른다고 하면 「정리」가 아니라 「확인」 할 일', () => {
  const dropped = runPath(PATHS.p3).report;
  assert.ok(dropped.dropped_questions.includes('C2a'));
  const a = dropped.report.actions.find(x => x.id.startsWith('ACT-WITHHOLDING'));
  assert.equal(a.id, 'ACT-WITHHOLDING-CHECK');
  assert.ok(a.text.includes('살펴보세요') && !a.text.includes('정리'), a.text);
  const row = dropped.report.assumptions.find(x => x.item.startsWith('원천징수 신고·납부'));
  assert.ok(row.value.includes('확인할 일') && !row.value.includes('정리'), row.value);
  const unk = runUnknown({ C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: 'unknown' } }, 'devtax').report;
  assert.ok(!unk.dropped_questions.includes('C2a'));
  assert.ok(unk.report.actions.some(x => x.id === 'ACT-WITHHOLDING-CHECK') && !unk.report.actions.some(x => x.id === 'ACT-WITHHOLDING-FIX'));
  assert.ok(!unk.report.review_points.includes('지급한 외주비의 원천징수 정리'));
  // 안 했다고 답한 경우에만 「정리」
  for (const w of ['no', 'partly']) {
    const r = runUnknown({ C2: { outsource_main: 'kr_individual_freelancer', outsource_second: 'none' }, C2a: { withholding_done: w } }, 'devtax').report;
    assert.ok(r.report.actions.some(x => x.id === 'ACT-WITHHOLDING-FIX'), w);
    assert.ok(!r.report.actions.some(x => x.id === 'ACT-WITHHOLDING-CHECK'), w);
  }
});

test('P0-3. 감면율이 모든 해 0%면 감면신청서 할 일을 빼고, 조건부 해가 있으면 조건과 함께 쓴다', () => {
  const y = (year, rate, conditional, over = {}) => ({ year, rate, conditional, ...(conditional ? { rate_if_revenue_at_most: 0.5 } : {}), ...over });
  const out = years => ({ verdict: 'eligible', result: { years, rate: null, youth: { is_youth: false }, region: { label: '과밀억제권역', class: 'OVERCROWDED' }, small_revenue: { rate: 0.5 }, period: { start: '2025', end: '2029' } } });
  assert.deepEqual(rateFactsOf([out([y('2025', 0, false), y('2026', 0, false)])]), { any: false, sure: false });
  assert.deepEqual(rateFactsOf([out([y('2025', 0, false), y('2026', 0, true)])]), { any: true, sure: false });
  assert.deepEqual(rateFactsOf([out([y('2025', 0.5, false)])]), { any: true, sure: true });
  // 통합 경로: 조건부 해만 있는 비청년은 조건을 단 문구
  const p2 = runPath(PATHS.p2).report.report.actions.find(a => a.id === 'ACT-REDUCTION-FILE');
  assert.ok(p2.text.includes('104,000,000원 이하인 해에만'), p2.text);
  // 확정 비율이 있으면 기존 문구 그대로
  const p1 = runPath(PATHS.p1).report.report.actions.find(a => a.id === 'ACT-REDUCTION-FILE');
  assert.equal(p1.text, '창업감면을 받으려면 세액감면신청서를 제출하세요.');
});

test('P0-3. 매출을 묻지 않았으면 ①에 「입력한 연도별 수입금액」 조건구를 쓰지 않는다', () => {
  const noRev = runPath(PATHS.p1).report.report.conclusion;
  assert.ok(!noRev.includes('입력한 연도별 수입금액') && noRev.includes('충족한다면, 창업중소기업 세액감면'), noRev);
  const rev = runPath(PATHS.p2).report.report.conclusion;
  assert.ok(rev.includes('입력한 연도별 수입금액이 실제와 같다면'), rev);
  const q4 = runUnknown().report.report.conclusion;
  assert.ok(!q4.includes('입력한 연도별 수입금액'), q4);
});

test('P0-4. 업종 선택지에 게임 개발·공급, 경영 컨설팅, 교육 서비스가 있다', () => {
  const opts = TREE.questions.A2.fields[0].options.map(o => o.value);
  for (const v of ['game_dev_supply', 'management_consulting', 'education_service']) assert.ok(opts.includes(v), v);
  assert.ok(opts.includes('other') && opts.includes('unknown'));
  const r = startInterview({ topic: 'reduction' }, ictx);
  assert.equal(r.type, 'question');
});

test('P0-4. 엔진 판정은 제6조제3항 원문으로만: 게임·컨설팅은 열거 업종, 교육은 확인 필요', () => {
  const base = { entity_type: 'individual', startup_date: '2026-03-02', age_at_startup: 31, sido: '부산광역시', sigungu: '해운대구', is_sme: 'yes', exclusion_answers: { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' } };
  const c = { rules, now: NOW };
  const game = checkStartupTaxReduction({ ...base, industry: 'game_dev_supply' }, c);
  assert.notEqual(game.verdict, 'needs_review');
  assert.ok(game.assumptions.some(x => x.includes('정보통신업(제6조제3항제8호)')));
  const con = checkStartupTaxReduction({ ...base, industry: 'management_consulting' }, c);
  assert.notEqual(con.verdict, 'needs_review');
  assert.ok(con.assumptions.some(x => x.includes('제6조제3항제10호') && x.includes('공인회계사업·세무사업')));
  const edu = checkStartupTaxReduction({ ...base, industry: 'education_service' }, c);
  assert.equal(edu.verdict, 'needs_review');
  assert.ok(edu.warnings.some(x => x.includes('제6조제3항제15호') && x.includes('판정하지 않았습니다')));
  assert.equal(game.result.rate, edu.result.rate); // 비율표 계산은 같고 업종 판정만 다르다
});

test('P0-4. 「해당 업종 없음」·확인 필요 업종이면 ①이 조건부 감면 문장이 아니라 업종 확인부터 쓴다', () => {
  const first = TREE.report.industry_first;
  for (const industry of ['other', 'education_service', 'other_info_comm', 'unknown']) {
    const c = runUnknown({ A2: { industry } }).report.report.conclusion;
    assert.ok(c.startsWith(first), `${industry}: ${c}`);
    assert.ok(!c.includes('감면 대상이고') && !/50%|100%|75%/.test(c.split('확인되지 않은 항목')[0]), c);
    assert.ok(sentences(c).length <= 3);
  }
  for (const industry of ['game_dev_supply', 'management_consulting', 'software_dev_supply']) {
    const c = runUnknown({ A2: { industry } }).report.report.conclusion;
    assert.ok(c.includes('감면 대상이고'), `${industry}: ${c}`);
  }
  // 경영 컨설팅의 제외 업종 전제는 확인 항목 전체 목록(JSON)에 남는다. 2026-12-02 4차 개선(A)으로 부록은 주제별 개수만 보여 준다.
  const con = runUnknown({ A2: { industry: 'management_consulting' } }).report;
  assert.ok(con.report.assumptions.some(a => a.item.includes('경영 컨설팅을 전문, 과학 및 기술 서비스업(제6조제3항제10호)')));
});

test('P0-5. 여섯 번째 답 뒤 중간 요약이 도구 방식 응답에서 질문보다 먼저 오고, 보여 주라는 지시가 붙는다', () => {
  let r = startInterview({}, ictx);
  const answers = { ...PATHS.p2 };
  const rs = [r];
  while (r.type === 'question') {
    r = answerInterview({ session_id: r.session_id, question_id: r.question_id, answer: answers[r.question_id] ?? NEW_ANSWERS[r.question_id] }, ictx);
    rs.push(r);
  }
  const mids = rs.filter(x => x.midpoint_summary);
  assert.equal(mids.length, 1);
  const i = rs.indexOf(mids[0]);
  assert.equal(i, 6, '여섯 번째 답을 보낸 응답');
  const keys = Object.keys(mids[0]);
  assert.ok(keys.indexOf('midpoint_summary') < keys.indexOf('question_id'), keys.join());
  assert.ok(mids[0].agent_note.includes('midpoint_summary') && mids[0].agent_note.indexOf('midpoint_summary') < mids[0].agent_note.indexOf('이 질문만'));
  assert.ok(!rs[i + 1].agent_note.includes('midpoint_summary') && !rs[i + 1].midpoint_summary);
  assert.ok(TREE.guide.all.includes('여섯 번째 답변 뒤'));
  assert.ok(SERVER_INSTRUCTIONS.includes('midpoint_summary'));
  for (const name of ['answer_interview']) assert.ok(listTools({}).find(t => t.name === name).description.includes('midpoint_summary'));
});

test('P0-5. 폼 방식에서는 요약이 일곱 번째 질문 폼 메시지 맨 위에 한 번 붙는다', async () => {
  const { startInterviewWithElicitation } = await import('../src/interview/index.js');
  const flat = Object.assign({}, ...Object.values(PATHS.p2), { revenue_domestic_b2b: true });
  const msgs = [];
  const elicit = async params => {
    msgs.push(params.message);
    const content = {};
    for (const [name, def] of Object.entries(params.requestedSchema.properties)) {
      if (name in flat) content[name] = flat[name];
      else if (def.type === 'boolean') content[name] = false;
      else if (def.oneOf) content[name] = def.oneOf[0].const;
      else if (def.enum) content[name] = def.enum[0];
    }
    return { action: 'accept', content };
  };
  const out = await startInterviewWithElicitation({}, { rules, now: NOW, env: {} }, elicit, '2025-11-25');
  assert.equal(out.type, 'report');
  const withMid = msgs.map((m, i) => [m, i]).filter(([m]) => m.includes(TREE.midpoint.head));
  assert.equal(withMid.length, 1);
  assert.equal(withMid[0][1], 6);
});

test('P0-4. 교육 서비스를 고르면 ④에 업종 확인 항목(T-13)이 나온다', () => {
  const rep = runUnknown({ A2: { industry: 'education_service' } }).report;
  const t13 = rep.report.traps.find(t => t.id === 'T-13');
  assert.ok(t13 && t13.text.includes('제6조제3항제15호'), JSON.stringify(rep.report.traps.map(t => t.id)));
});

// ---- 상담 안내 3줄(대표 승인 2026-12-02, 문구 수정 금지) ----
// 대표 결정 2026-12-02: 3번째 줄 교체(서울·수도권 방문, 그 밖은 화상 뒤 조율), 첫 상담 한 줄(FIRST)은 안내 블록 끝에 붙는다.
const FIRST = '첫 상담(30분)은 비용이 들지 않습니다. 검토가 필요하면 범위를 정한 뒤 견적을 먼저 드립니다. 기장 계약 없이도 맡기실 수 있습니다.';
const ABOUT = ['공인회계사 임지훈이 상담과 장부 검토를 직접 맡습니다. 담당자는 바뀌지 않습니다.', '맡는 일: 창업·법인설립·법인전환 자문, 기장(장부 작성과 세금 신고), 기업가치평가·재무실사·M&A(인수·합병) 세무자문', '전국 어디서나 화상·전화로 상담할 수 있습니다. 서울·수도권은 찾아가거나 사무실에서 만나 상담합니다. 그 밖의 지역은 화상 상담 뒤 필요하면 방문을 조율합니다.'];
const OFF = { KR_DEV_TAX_CONSULT: 'off' };

test('상담 안내: 트리 JSON 데이터가 승인 문구와 글자까지 같다', () => {
  assert.deepEqual(TREE.report.consult_about, ABOUT);
  const all = ABOUT.join('\n');
  assert.ok(FORBIDDEN.every(w => !all.toLowerCase().includes(w.toLowerCase())));
  for (const w of ['회신', '요금', '비용', '소속']) assert.ok(!all.includes(w), w); // 대표가 넣지 않기로 한 정보
});

test('상담 안내: ⑥에서 상담 신청 안내 문장 바로 위, JSON consult.about', () => {
  const on = { ...ictx, consultEnabled: true };
  let rep = startInterview({}, on);
  while (rep.type === 'question') rep = answerInterview({ session_id: rep.session_id, question_id: rep.question_id, answer: PATHS.p1[rep.question_id] ?? NEW_ANSWERS[rep.question_id] ?? { focus: 'all' } }, on);
  const md = rep.report_markdown.split('## ⑥')[1].split('## ⑦')[0];
  const line = TREE.report.consult_line.split('\n\n').pop();
  const iAbout = md.indexOf(ABOUT[0]), iLine = md.indexOf(line);
  assert.ok(iAbout >= 0 && iLine > iAbout, md);
  // 2026-12-02: 안내 3줄과 상담 신청 문장 사이에 첫 달 확인·요금 구간·대시보드 예시가 들어간다(마지막은 대시보드 예시).
  const between = md.slice(md.indexOf(ABOUT[2]), iLine);
  assert.ok(between.includes('요금 구간') && between.includes(TREE.report.consult_demo.url), between);
  assert.ok(md.slice(0, iLine).trimEnd().split('\n').pop().startsWith('재무 대시보드 화면 예시'));
  for (const a of ABOUT) assert.ok(md.includes(a));
  assert.deepEqual(rep.report.consult.about, ABOUT);
});

test('상담 안내: 전송이 꺼져 있으면 ⑥·JSON 어디에도 넣지 않는다(꺼짐 안내만)', () => {
  const ctx = { ...ictx, env: OFF, consultEnabled: false };
  let r = startInterview({}, ctx);
  while (r.type === 'question') r = answerInterview({ session_id: r.session_id, question_id: r.question_id, answer: PATHS.p1[r.question_id] ?? NEW_ANSWERS[r.question_id] ?? { focus: 'all' } }, ctx);
  assert.equal(r.type, 'report');
  assert.ok(!r.report_markdown.includes(ABOUT[0]) && !r.report_markdown.includes('화상·전화'));
  assert.equal(r.report.consult.available, false);
  assert.ok(!('about' in r.report.consult));
  assert.ok(r.report_markdown.includes('상담 전송 기능이 꺼져 있습니다'));
});

test('상담 안내: request_interview_consult·send_consult_request의 고지문 앞(도구 결과와 폼 메시지)', async () => {
  const { sendConsult } = await import('../src/consult.js');
  _resetSubmitted();
  const state = runPath(PATHS.p1).report.state;
  const r1 = await requestInterviewConsult({ state }, { rules, now: NOW, env: {}, fetchImpl: async () => { throw new Error('전송 금지'); } });
  assert.equal(r1.status, 'consent_required');
  assert.ok(r1.notice.startsWith(ABOUT.join('\n')) && r1.notice.indexOf(ABOUT[2]) < r1.notice.indexOf('수집'));
  const r2 = await sendConsult({ content: '상담 문의' }, { env: {}, asOf: rules.as_of });
  assert.ok(r2.notice.startsWith(ABOUT.join('\n')));
  const forms = [];
  const elicit = async p => { forms.push(p.message); return { action: 'cancel' }; };
  await requestInterviewConsult({ state }, { rules, now: NOW, env: {}, elicit, protocolVersion: '2025-11-25', fetchImpl: async () => { throw new Error('전송 금지'); } });
  await sendConsult({ content: '상담 문의' }, { env: {}, asOf: rules.as_of, elicit, protocolVersion: '2025-11-25' });
  assert.equal(forms.length, 2);
  for (const m of forms) assert.ok(m.includes(ABOUT.join('\n')) && m.indexOf(ABOUT[0]) < m.indexOf('수집'), m);
  // 꺼져 있으면 도구가 아예 없고 전송도 안 한다.
  const off = await requestInterviewConsult({ state }, { rules, now: NOW, env: OFF, fetchImpl: async () => { throw new Error('전송 금지'); } });
  assert.equal(off.sent, false);
  assert.ok(!JSON.stringify(off).includes(ABOUT[0]));
});
