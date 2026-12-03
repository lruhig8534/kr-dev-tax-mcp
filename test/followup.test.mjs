// 대표 결정(2026-12-02) 「1~4번 진행, 5번 경력 추가, 6번 등기는 추천안」 회귀 테스트.
// 1 오류 수정(문장 띄어쓰기·벤처 확인 방법·G5 선택지), 2 옮기는 절차, 3 기장 범위·다음 해 구간·전환 자문료, 4 대시보드 이미지, 5 경력, 6 등기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { rules, NOW, FORBIDDEN, stripAllowed, dev } from './helpers.mjs';
import { PATHS, NEW_ANSWERS, ictx, startInterview, answerInterview, Q, Q4_PREFILL } from './interview-helpers.mjs';
import { CASES, caseReport } from './next3-cases.mjs';
import { TREE } from '../src/interview/index.js';
import { joinSentences, missingSpaces } from '../src/text.js';
import { createHandler } from '../src/rpc.js';
import { reportImageBlocks, imagesEnabled } from '../src/image.js';
import { buildConsultContent } from '../src/interview/consult.js';

const ON = { ...ictx, consultEnabled: true };
const OFF = { ...ictx, env: { KR_DEV_TAX_CONSULT: 'off' }, consultEnabled: false };
const C = TREE.report;
const sentences = s => s.split(/(?<=다\.|\)\.)\s+/).filter(Boolean);
const six = r => r.report_markdown.split('## ⑥')[1].split('## ⑦')[0];

function run(answers, ctx = ON, start = {}) {
  let r = startInterview(start, ctx);
  for (let i = 0; i < 40 && r.type === 'question'; i++) {
    const a = answers[r.question_id] ?? NEW_ANSWERS[r.question_id] ?? (r.question_id === 'G0' ? { focus: 'all' } : undefined);
    if (a === undefined) throw new Error(`답 없음: ${r.question_id}`);
    r = answerInterview({ state: r.state, question_id: r.question_id, answer: a }, ctx);
    if (r.error) throw new Error(JSON.stringify(r.error));
  }
  return r;
}
const ALL = () => [...Object.entries(PATHS), ...Object.entries(Q)];

// ---------- 1(a) 문장 사이 띄어쓰기 ----------
test('1(a) joinSentences: 문장 사이에 한 칸, 빈 조각은 건너뛴다', () => {
  assert.equal(joinSentences('A를 적용합니다.', '벤처확인 감면은 다릅니다.'), 'A를 적용합니다. 벤처확인 감면은 다릅니다.');
  assert.equal(joinSentences('끝입니다. ', '', null, ' 다음입니다.'), '끝입니다. 다음입니다.');
  assert.deepEqual(missingSpaces('적용합니다.벤처확인'), ['적용합니다.벤처확인']);
  assert.deepEqual(missingSpaces('비율은 1.5%이고 2025.1.1. 이후입니다. 다음'), []);
});

test('1(a) 전수 검사: 진단서·JSON·체크리스트 어디에도 마침표 뒤에 한글이 바로 붙지 않는다', () => {
  const texts = [];
  for (const [k, a] of ALL()) for (const ctx of [ON, OFF]) { const r = run(a, ctx); texts.push([k, r.report_markdown + JSON.stringify(r.report) + JSON.stringify(r.engine_outputs)]); }
  for (const id of Object.keys(CASES)) { const r = caseReport(id); texts.push([id, (r.report_markdown || r.markdown) + JSON.stringify(r.report)]); }
  // 체크리스트 단독 도구: 문장을 덧붙이는 갈래 전부
  for (const c of ['unknown', 'krw', 'fx_account', 'fx_sold', 'held_abroad']) for (const p of ['unknown', 'foreign_consumer', 'mixed', 'foreign_business'])
    texts.push([`pg-${c}-${p}`, JSON.stringify(dev({ entity_type: 'individual', revenue_types: ['overseas_b2c_web_stripe'], collection_methods: ['overseas_pg_settlement'], pg_currency: c, pg_payer: p }))]);
  for (const place of ['unknown', 'abroad_only', 'in_korea']) for (const nature of ['unknown', 'custom_work', 'mixed', 'existing_ip'])
    texts.push([`ovs-${place}-${nature}`, JSON.stringify(dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'], outsourcing_types: ['overseas_individual'], overseas_outsource_place: place, overseas_outsource_nature: nature, overseas_outsource_country: '미국' }))]);
  texts.push(['tree', JSON.stringify(TREE)]);
  for (const [k, t] of texts) assert.deepEqual(missingSpaces(t), [], k);
  // 원래 사례: T-03 뒤에 벤처확인 대안 문장, T-01 뒤에 법인전환 회신 문장
  const p2 = run(PATHS.p2).report_markdown;
  assert.ok(p2.includes('적용합니다. 벤처확인 감면(제6조②)'), '「…적용합니다. 벤처확인…」');
  assert.ok(run(PATHS.p5).report_markdown.includes('않았습니다. 다만 국세청은'));
});

// ---------- 1(b) 벤처기업 확인 행의 확인 방법 ----------
test('1(b) 벤처기업 확인 여부 행의 확인 방법은 벤처기업확인서와 확인일이다(계약서·입금 내역 아님)', () => {
  assert.equal(TREE.check_methods.venture, '벤처기업확인서와 확인일 대조');
  const r = run(Q.Q5); // A6 「잘 모르겠어요」
  const row = r.report.assumptions.find(a => a.item.startsWith(TREE.question_titles.A6));
  assert.ok(row, '벤처기업 확인 행');
  assert.equal(row.how, TREE.check_methods.venture);
  assert.ok(!r.report.assumptions.some(a => a.item.startsWith(TREE.question_titles.A6) && a.how === TREE.check_methods.contract));
});

// ---------- 1(c) G5 선택지 ----------
test('1(c) G5: 컨설팅·교육 용역 선택지가 있고, 앱·게임 판매 선택지에 스팀 등 게임 플랫폼이 들어간다', () => {
  const G5 = TREE.questions.G5;
  const ce = G5.selection.options.find(o => o.value === 'consulting_education');
  assert.ok(ce && /컨설팅·교육 판매/.test(ce.label));
  assert.ok(G5.fields.some(f => f.name === 'revenue_consulting_education' && f.title === ce.label));
  for (const [v, direction] of [['domestic_b2c_appstore', '국내'], ['overseas_b2c_appstore', '해외']]) {
    const label = `게임 플랫폼 ${direction} 판매(앱스토어·구글플레이·스팀 등)`;
    assert.equal(G5.selection.options.find(o => o.value === v).label, label);
    assert.equal(G5.fields.find(f => f.name === `revenue_${v}`).title, label);
  }
  // 질문 화면의 선택지에도 보인다
  let r = startInterview({ topic: 'devtax' }, ictx);
  for (let i = 0; i < 10 && r.question_id !== 'G5'; i++) r = answerInterview({ state: r.state, question_id: r.question_id, answer: { ...PATHS.p1, G0: { focus: 'devtax' } }[r.question_id] ?? NEW_ANSWERS[r.question_id] }, ictx);
  assert.equal(r.question_id, 'G5');
  assert.ok(JSON.stringify(r.fields).includes('컨설팅·교육 판매') && JSON.stringify(r.fields).includes('게임 플랫폼') && JSON.stringify(r.fields).includes('스팀 등'));
});

test('1(c) 컨설팅·교육 용역 매출은 체크리스트에 「확인 필요」로 들어간다(단독 도구와 인터뷰 모두)', () => {
  const item = TREE.devtax_items.consulting_education;
  const o = dev({ entity_type: 'individual', revenue_types: ['consulting_education'] });
  assert.ok(!o.error, JSON.stringify(o.error));
  const it = o.result.items.find(i => i.id === item.id);
  assert.equal(it.status, '확인 필요');
  assert.equal(it.todo, item.todo);
  const r = run({ ...PATHS.p2, G5: { revenue_consulting_education: true } });
  assert.ok(r.engine_outputs.devtax.result.items.some(i => i.id === item.id && i.status === '확인 필요'));
  assert.ok(r.report_markdown.includes(item.title));
  // 상담 본문 매출 형태에 라벨이 들어간다
  const body = buildConsultContent(r, { ...r.answers_echo.G1, revenue_list: ['consulting_education'] }, undefined, rules);
  assert.ok(body.includes(TREE.questions.G5.selection.options.find(x => x.value === 'consulting_education').label));
});

// ---------- 2 옮기는 절차 ----------
test('2 옮기는 절차: 운영 중 개인·법인(전환 포함)일 때만, 문구와 주소는 트리 데이터', () => {
  const T = C.consult_transfer;
  assert.equal(T.url, 'https://insight.by' + 'ndtax.com/start');
  const line = '지금 세무대리인이 있으면 자료 이관과 이월 정리를 맡습니다(보통 1~2주). 옮기는 절차: https://insight.by' + 'ndtax.com/start';
  const has = r => r.report.consult.transfer === line && six(r).includes(line);
  for (const k of ['Q2', 'Q3', 'Q4']) assert.ok(has(run(Q[k])), k); // 법인 운영, 개인 운영(전환 고민), 개인 운영(법인 계획 없음)
  assert.ok(has(run(PATHS.p5)), 'ind_to_corp');
  assert.ok(!has(run(Q.Q5)), 'pre_corp');
  assert.ok(!has(run(PATHS.p1)), 'pre_ind');
});

// ---------- 3 기장 범위·다음 해 구간·전환 자문료 ----------
test('3(a) 기장 범위 문장은 요금 구간 블록에 그대로 들어간다', () => {
  assert.equal(C.consult_fees.scope, '기장료에는 연중 장부 관리와 부가가치세 신고 관리가 포함되고, 법인은 결산 관리도 포함됩니다. 직원 5인까지 원천세·4대보험·급여 업무를 맡습니다.');
  for (const [k, a] of ALL()) { const f = run(a).report.consult.fees; assert.ok(f.lines.includes(C.consult_fees.scope), k); assert.ok(six(run(a)).includes(`- ${C.consult_fees.scope}`), k); }
});

test('3(b) 내년 1월 월 기장료는 올해 매출로 재산정하며 내년 매출을 사용하지 않는다', () => {
  const q5 = run(Q.Q5).report.consult.fees;
  assert.equal(q5.next_year.line, '올해 매출 0원이 확정되면 내년 1월부터 월 기장료는 150,000원 구간입니다(결산 전 잠정)');
  assert.equal(q5.next_year.band, '1억원 이하');
  assert.ok(q5.lines.includes(q5.next_year.line));
  const p2 = run(PATHS.p2).report.consult.fees;
  assert.equal(p2.next_year.line, '올해 매출 160,000,000원이 확정되면 내년 1월부터 월 기장료는 120,000원 구간입니다(결산 전 잠정)');
  assert.equal(run(Q.Q4, ON, Q4_PREFILL).report.consult.fees.next_year.amount, 80000);
  assert.equal(run(Q.Q2).report.consult.fees.next_year.amount, 200000);
  assert.equal(run(Q.Q3).report.consult.fees.next_year.amount, 140000);
  const later = run({ ...Q.Q5, G3: { start_date: '2027-03-02' } }).report.consult.fees;
  assert.equal(later.next_year, null);
});

test('3(c) 법인전환 고민(개인 운영 중 전환 고민·전환)일 때만 전환 자문료 사전 협의 한 줄', () => {
  const line = '법인전환 자문료는 사안별로 사전 협의합니다.';
  assert.equal(C.consult_fees.conversion_fee, line);
  const has = r => r.report.consult.fees.lines.includes(line) && six(r).includes(`- ${line}`);
  assert.ok(has(run(Q.Q3)), 'Q3');
  assert.ok(has(run(PATHS.p5)), 'p5 ind_to_corp');
  for (const k of ['Q2', 'Q4', 'Q5']) assert.ok(!has(run(Q[k])), k);
});

// ---------- 5 경력 ----------
test('5 경력 한 줄은 상담 안내 3줄 바로 아래', () => {
  const line = '삼일PwC 외부감사, 삼정KPMG M&A 자문을 거친 13년차 공인회계사입니다.';
  assert.equal(C.consult_career, line);
  for (const [k, a] of ALL()) {
    const r = run(a);
    assert.equal(r.report.consult.career, line);
    assert.ok(six(r).includes(`- ${C.consult_about[2]}\n\n${line}\n${C.consult_first}\n\n`), k); // 첫 상담 한 줄은 경력 줄 바로 아래(대표 결정 2026-12-02)
  }
});

// ---------- 6 등기 ----------
test('6 등기: 법인 설립 예정·개인에서 법인 설립일 때만', () => {
  const line = '법인 설립 등기 신청은 법무사 업무라 직접 대행하지 않습니다. 등기 전에는 정관·자본금·임원 보수 등 세금과 관련된 설립 준비를 함께 검토합니다.';
  const has = r => r.report.consult.registration === line && six(r).includes(line);
  assert.ok(has(run(Q.Q5)), 'pre_corp');
  assert.ok(has(run(PATHS.p5)), 'ind_to_corp');
  for (const k of ['Q2', 'Q3', 'Q4']) assert.ok(!has(run(Q[k])), k);
  assert.ok(!has(run(PATHS.p1)), 'pre_ind');
});

// ---------- 배치·꺼짐·금지어 ----------
test('⑥ 배치: 안내 3줄 → 경력 → 법인 연결 → 옮기는 절차 → 등기 → 첫 달 → 요금 → 대시보드 → 상담 신청 문장', () => {
  const md = six(run(PATHS.p5));
  const order = [C.consult_about[2], C.consult_career, C.consult_continuity.line, '옮기는 절차:', '법인 설립 등기 신청은', '요금 구간(요금표 기준일', C.consult_fees.scope, C.consult_fees.conversion_fee, '재무 대시보드 화면 예시', C.consult_line.split('\n\n').pop()];
  const idx = order.map(x => md.indexOf(x));
  assert.ok(idx.every(i => i >= 0), JSON.stringify(idx));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
});

test('상담 전송이 꺼져 있으면 새 문구가 ⑥·JSON 어디에도 없다', () => {
  const news = [C.consult_career, C.consult_fees.scope, C.consult_fees.conversion_fee, '내년 예상 매출', '옮기는 절차', C.consult_transfer.url, C.consult_registration.line, C.consult_demo.image_caption.slice(0, 20)];
  for (const k of ['Q3', 'Q5']) {
    const r = run(Q[k], OFF);
    const all = r.report_markdown + JSON.stringify(r.report);
    for (const s of news) assert.ok(!all.includes(s), `${k}: ${s}`);
    for (const key of ['career', 'transfer', 'registration', 'fees']) assert.ok(!(key in r.report.consult), key);
  }
});

test('① 3문장 규칙 유지, 새 문구 금지어(가격 표현 포함)·비용 없음·성과 숫자·비교 표현·엠대시 없음(새 URL 예외는 …/start만)', () => {
  for (const [k, a] of ALL()) {
    const r = run(a);
    assert.ok(sentences(r.report.conclusion).length <= 3, `${k}: ${r.report.conclusion}`);
    const md = stripAllowed(six(r));
    assert.ok(FORBIDDEN.every(w => !md.toLowerCase().includes(w.toLowerCase())), md);
    assert.ok(!md.includes('http'), '허용 주소 밖 URL');
  }
  const news = stripAllowed(JSON.stringify([C.consult_career, C.consult_transfer, C.consult_registration, C.consult_fees.scope, C.consult_fees.next_year, C.consult_fees.conversion_fee, C.consult_demo.image_caption, TREE.devtax_items, TREE.check_methods.venture]));
  for (const w of [...FORBIDDEN, '\uBB34\uB8CC', '비용 없음', '비용이 없', '추가 비용 없이', '다른 세무사', '타 세무', '보다 저렴', '최저', '고객 수', '건 이상', '절세액', '\u2014', '%']) assert.ok(!news.toLowerCase().includes(w.toLowerCase()), w);
});

// ---------- 4 대시보드 이미지 ----------
const IMG = new URL('../' + C.consult_demo.image_file, import.meta.url);

test('4 이미지 파일: assets에 있고 package.json files에 assets가 들어 있다', () => {
  const size = statSync(IMG).size;
  assert.ok(size > 10000 && size < 1024 * 1024, String(size));
  const buf = readFileSync(IMG);
  assert.deepEqual([...buf.subarray(0, 3)], [0xff, 0xd8, 0xff]); // JPEG
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('assets'));
  assert.ok(C.consult_demo.image_caption.includes('가상 데모 회사의 재무 대시보드 화면입니다(실제 고객 데이터 아님)'));
});

/** createHandler로 끝까지 답하고 마지막(진단서) 응답을 돌려준다 */
async function rpcReport(env, answers = PATHS.p2) {
  const h = createHandler({ env, rules, now: NOW });
  await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  let res = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'start_interview', arguments: {} } });
  const first = res;
  for (let i = 0; i < 40 && res.result.structuredContent.type === 'question'; i++) {
    const out = res.result.structuredContent;
    const a = answers[out.question_id] ?? NEW_ANSWERS[out.question_id] ?? (out.question_id === 'G0' ? { focus: 'all' } : undefined);
    res = await h({ jsonrpc: '2.0', id: 10 + i, method: 'tools/call', params: { name: 'answer_interview', arguments: { session_id: out.session_id, question_id: out.question_id, answer: a } } });
  }
  return { first, last: res };
}

test('4 진단서 결과 content: 진단서 텍스트 뒤에 설명 텍스트와 이미지 1장(base64·mimeType)', async () => {
  const { first, last } = await rpcReport({});
  assert.equal(first.result.content.length, 1, '질문 응답에는 이미지 없음');
  const c = last.result.content;
  assert.equal(last.result.structuredContent.type, 'report');
  assert.equal(c.length, 3);
  assert.equal(c[0].type, 'text');
  assert.ok(JSON.parse(c[0].text).report_markdown.includes('## ① 한 줄 결론'));
  assert.equal(c[1].type, 'text');
  assert.ok(c[1].text.includes('가상 데모 회사의 재무 대시보드 화면입니다(실제 고객 데이터 아님)') && c[1].text.includes(C.consult_demo.url));
  assert.equal(c.filter(x => x.type === 'image').length, 1);
  assert.equal(c[2].type, 'image');
  assert.equal(c[2].mimeType, 'image/jpeg');
  assert.deepEqual(Buffer.from(c[2].data, 'base64'), readFileSync(IMG));
  // 이미지를 못 받는 클라이언트를 위해 데모 링크 텍스트는 진단서에 그대로 있다
  assert.ok(last.result.structuredContent.report_markdown.includes(C.consult_demo.url));
  assert.ok(!('data' in (last.result.structuredContent.report.consult.demo || {})), 'structuredContent에는 이미지 데이터를 넣지 않는다');
});

test('4 끄기: KR_DEV_TAX_IMAGES=off면 이미지 없음, 상담 전송이 꺼져 있어도 없음', async () => {
  assert.equal(imagesEnabled({ KR_DEV_TAX_IMAGES: 'OFF' }), false);
  assert.equal(imagesEnabled({}), true);
  const off = await rpcReport({ KR_DEV_TAX_IMAGES: 'off' });
  assert.deepEqual(off.last.result.content.map(x => x.type), ['text']);
  assert.ok(off.last.result.structuredContent.report_markdown.includes(C.consult_demo.url), '링크 텍스트는 유지');
  const noConsult = await rpcReport({ KR_DEV_TAX_CONSULT: 'off' });
  assert.deepEqual(noConsult.last.result.content.map(x => x.type), ['text']);
  assert.deepEqual(reportImageBlocks({ type: 'question' }, {}), []);
  assert.deepEqual(reportImageBlocks(undefined, {}), []);
});

test('4 elicitation 폼 경로: 폼으로 끝낸 최종 결과에도 이미지가 붙는다', async () => {
  const sent = [];
  let h;
  const FIELD_TO_Q = {};
  for (const [id, q] of Object.entries(TREE.questions)) { const sets = q.variants ? q.variants.map(v => v.fields) : [q.fields]; for (const fs of sets) FIELD_TO_Q[fs.map(f => f.name).sort().join(',')] = id; }
  const answers = { ...PATHS.p1 };
  h = createHandler({
    env: {}, rules, now: NOW,
    send: m => {
      sent.push(m);
      const id = FIELD_TO_Q[Object.keys(m.params.requestedSchema.properties).sort().join(',')];
      const a = answers[id] ?? NEW_ANSWERS[id];
      const content = {};
      for (const [k, v] of Object.entries(a || {})) if (v !== null && v !== undefined) content[k] = v;
      setImmediate(() => h({ jsonrpc: '2.0', id: m.id, result: a ? { action: 'accept', content } : { action: 'cancel' } }));
    }
  });
  await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { elicitation: {} }, clientInfo: { name: 't', version: '0' } } });
  const res = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'start_interview', arguments: {} } });
  assert.ok(sent.length > 5, '폼 요청이 나갔다');
  assert.equal(res.result.structuredContent.elicitation.status, 'completed');
  assert.deepEqual(res.result.content.map(x => x.type), ['text', 'text', 'image']);
});
