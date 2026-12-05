// 상담 접수(2026-12-02 사용자 결정 「대화 안에서 상담 접수 전송」). 모든 전송은 모의 fetch만 쓴다(실제 원격 전송 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { rules, NOW, FORBIDDEN, stripAllowed, EXTRA_URLS } from './helpers.mjs';
import { PATHS, runPath, ictx, startInterview } from './interview-helpers.mjs';
import { createHandler } from '../src/rpc.js';
import { listTools, SERVER_INSTRUCTIONS } from '../src/tools.js';
import { CONSENT_NOTICE, CONSENT_INSTRUCTION, FAIL_GUIDE, DEFAULT_CONSULT_URL, PRIVACY_URL, clip, sendConsult, _resetCalcSubmitted } from '../src/consult.js';
import { requestInterviewConsult, buildConsultContent, _resetSubmitted, HEADER } from '../src/interview/consult.js';

test.beforeEach(() => _resetCalcSubmitted());

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const jsonRes = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const okFetch = (calls, id = '0b1c2d3e-0001-4a5b-8c6d-7e8f90a1b2c3') => async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return jsonRes({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ id, message: '상담 신청을 접수했습니다.' }) }] } }); };
const doneState = (path = PATHS.p1) => runPath(path).report.state;
const ctxWith = (fetchImpl, extra = {}) => ({ rules, now: NOW, env: {}, fetchImpl, ...extra });
const QUOTE = '네, 개인정보 수집·이용에 동의하고 국외 이전에도 동의합니다.';
const consentArgs = { contact: 'dev@example.com', consent: true, consentTransfer: true, consent_quote: QUOTE };
const stripUrls = stripAllowed;
// 대표 결정 2026-12-02: 3번째 줄 교체(서울·수도권 방문, 그 밖은 화상 뒤 조율), 첫 상담 한 줄(FIRST)은 안내 블록 끝에 붙는다.
const FIRST = '첫 상담(30분)은 비용이 들지 않습니다. 검토가 필요하면 범위를 정한 뒤 견적을 먼저 드립니다. 기장 계약 없이도 맡기실 수 있습니다.';
const ABOUT = ['공인회계사 임지훈이 상담과 장부 검토를 직접 맡습니다. 담당자는 바뀌지 않습니다.', '맡는 일: 창업·법인설립·법인전환 자문, 기장(장부 작성과 세금 신고), 기업가치평가·재무실사·M&A(인수·합병) 세무자문', '전국 어디서나 화상·전화로 상담할 수 있습니다. 서울·수도권은 찾아가거나 사무실에서 만나 상담합니다. 그 밖의 지역은 화상 상담 뒤 필요하면 방문을 조율합니다.'];
const clean = s => FORBIDDEN.every(w => !stripUrls(s).toLowerCase().includes(w.toLowerCase()));

/** 서버→클라이언트 요청에 자동 응답하는 in-process 모의 클라이언트 */
async function handlerWithForm(onElicit, fetchImpl, protocolVersion = '2025-06-18', env = {}) {
  const forms = [];
  let h;
  const send = m => { if (m.method === 'elicitation/create') { forms.push(m.params); Promise.resolve(onElicit(m.params)).then(r => h({ jsonrpc: '2.0', id: m.id, result: r })); } };
  h = createHandler({ env, rules, now: NOW, fetchImpl, send });
  await h({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: { elicitation: {} } } });
  return { h, forms };
}

test('고지문: 수집 항목·목적·보유기간·국외 이전(이전받는 자·국가·목적)·거부 권리와 불이익·처리방침 주소', () => {
  for (const s of ['연락처(이메일 또는 전화번호 중 하나, 필수)', '이름(선택)', '상담 일정을 잡고 상담 내용을 검토', '마지막 상담 연락일부터 1년', 'Cloudflare, Inc.(미국, 접수 정보 저장)', 'Google LLC(미국, 메일 전달과 시트 기록)', '따로 동의', '거부하시면 상담을 접수할 수 없습니다. 진단 기능은 계속 이용', '공인회계사 임지훈', PRIVACY_URL]) assert.ok(CONSENT_NOTICE.includes(s), s);
  assert.ok(CONSENT_INSTRUCTION.includes('각각 따로 직접') && CONSENT_INSTRUCTION.includes('consent_quote'));
});

test('elicitation 폼 경로: 이용자가 연락처 입력·두 동의 체크 → 모의 fetch로 1회 전송', async () => {
  _resetSubmitted();
  const calls = [];
  const { h, forms } = await handlerWithForm(() => ({ action: 'accept', content: { contact: '010-1234-5678', name: '김개발', message: '법인 전환 시기가 궁금합니다', consent: true, consentTransfer: true } }), okFetch(calls), '2025-11-25');
  const r = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'request_interview_consult', arguments: { state: doneState() } } });
  const out = r.result.structuredContent;
  assert.equal(out.sent, true);
  assert.equal(out.consult_id, '0b1c2d3e-0001-4a5b-8c6d-7e8f90a1b2c3');
  assert.ok(out.message.includes('공인회계사 임지훈이 남기신 연락처로 직접 연락드립니다'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, DEFAULT_CONSULT_URL);
  const a = calls[0].body.params.arguments;
  assert.equal(a.contact, '010-1234-5678');
  assert.equal(a.name, '김개발');
  assert.ok(a.content.includes('- 추가 질문: 법인 전환 시기가 궁금합니다'));
  assert.equal(forms.length, 1);
  assert.ok(forms[0].message.includes(CONSENT_NOTICE));
  assert.equal(forms[0].mode, 'form');
  const p = forms[0].requestedSchema.properties;
  assert.equal(p.consent.type, 'boolean');
  assert.equal(p.consentTransfer.type, 'boolean');
  assert.deepEqual(Object.keys(p), ['contact', 'name', 'message', 'consent', 'consentTransfer']);
});

test('elicitation 폼 경로: decline·cancel·동의 미체크면 전송하지 않음', async () => {
  for (const res of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: false } }, { action: 'accept', content: { contact: 'dev@example.com', consent: false, consentTransfer: true } }]) {
    _resetSubmitted();
    const calls = [];
    const { h } = await handlerWithForm(() => res, okFetch(calls));
    const r = await h({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'request_interview_consult', arguments: { state: doneState() } } });
    assert.equal(r.result.structuredContent.sent, false, JSON.stringify(res));
    assert.equal(calls.length, 0);
  }
});

test('도구 방식: 동의 값 없음 → 고지문과 지시만 돌려주고 전송하지 않음(오류 표시 아님)', async () => {
  _resetSubmitted();
  const calls = [];
  const h = createHandler({ env: {}, rules, now: NOW, fetchImpl: okFetch(calls) });
  const r = await h({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_interview_consult', arguments: { state: doneState(), contact: 'dev@example.com' } } });
  const out = r.result.structuredContent;
  assert.equal(out.status, 'consent_required');
  assert.equal(out.notice, `${ABOUT.join('\n')}\n${FIRST}\n\n${CONSENT_NOTICE}`); // 상담 안내 3줄이 고지문 앞에 붙는다
  assert.equal(out.instruction, CONSENT_INSTRUCTION);
  assert.equal(r.result.isError, undefined);
  assert.equal(calls.length, 0);
});

test('도구 방식: 동의+원문 → 1회 전송, 원문 없음·동의 거부·연락처 오류 → 거절', async () => {
  _resetSubmitted();
  const calls = [];
  const st = doneState();
  const noQuote = await requestInterviewConsult({ state: st, ...consentArgs, consent_quote: '  ' }, ctxWith(okFetch(calls)));
  assert.equal(noQuote.status, 'quote_required');
  assert.equal(noQuote.sent, false);
  const refused = await requestInterviewConsult({ state: st, ...consentArgs, consentTransfer: false }, ctxWith(okFetch(calls)));
  assert.equal(refused.status, 'consent_refused');
  const badContact = await requestInterviewConsult({ state: st, ...consentArgs, contact: 'abc' }, ctxWith(okFetch(calls)));
  assert.equal(badContact.status, 'invalid_contact');
  assert.equal(calls.length, 0);
  const ok = await requestInterviewConsult({ state: st, ...consentArgs }, ctxWith(okFetch(calls)));
  assert.equal(ok.sent, true);
  assert.equal(ok.consent_via, '대화에서 이용자가 직접 동의');
  assert.equal(calls.length, 1);
});

test('전송 본문: 운영자 요청·요약·진단·확인 항목·요금·기준과 사람용 제목', async () => {
  _resetSubmitted();
  const calls = [];
  const st = runPath(PATHS.p2).report.state;
  await requestInterviewConsult({ state: st, ...consentArgs, name: '김개발', message: '주민번호 900101-1234567, 사업자 123-45-67890, 전화 010-9876-5432로 연락 주세요' }, ctxWith(okFetch(calls)));
  const body = calls[0].body;
  assert.equal(body.method, 'tools/call');
  assert.equal(body.params.name, 'request_consult');
  const a = body.params.arguments;
  assert.deepEqual(Object.keys(a).sort(), ['consent', 'consentTransfer', 'contact', 'content', 'name', 'trigger_id']);
  assert.equal(a.trigger_id, '개발자 세무진단 · 전체 진단 · 개인 운영·법인전환 고민 · 서울특별시');
  assert.ok(!('track' in a) && !('step_id' in a));
  const c = a.content;
  assert.ok(c.startsWith(`${HEADER}\n\n[이용자 요청]`));
  assert.ok(!c.includes('⑤'));
  assert.ok(c.endsWith('출처 코드 DEV-MCP-INTERVIEW-all'));
  for (const s of ['[요약]', '- 상황: 개인사업 운영 중, 법인 전환도 고민', '- 창업일(예정일): 2025-03-03', '- 지역: 서울특별시 (과밀억제권역)', '- 청년 여부: 청년 아님', '- 업종: 소프트웨어 개발·공급', '- 연 순이익 답: 100,000,000원', '[진단 결과]', '[먼저 확인할 것]\n1. ', '[요금 안내 기준]', `[기준] 규칙 기준일 2026-12-02, ${pkg.name} ${pkg.version}, 인터뷰 12문항`]) assert.ok(c.includes(s), s);
  assert.ok(!c.includes('송파구') && !c.includes('만 38세') && !c.includes('김개발'));
  assert.ok(c.includes('[주민등록번호 가림]') && c.includes('[사업자등록번호 가림]') && c.includes('[전화번호 가림]'));
  assert.ok(!c.includes('900101-1234567') && !c.includes('123-45-67890') && !c.includes('010-9876-5432'));
  assert.ok(c.length <= 2000);
  for (const topic of ['reduction', 'conversion', 'devtax']) {
    let r = startInterview({ topic }, ictx);
    const ans = { G1: { situation: 'run_ind' }, G2: { origin: 'new' }, G3: { start_date: '2026-01-05' }, G4: { sido: '부산' }, G5: { revenue_main: 'domestic_b2b', revenue_second: 'none' }, A1: { age: 30 }, A2: { industry: 'programming' }, A3: { co_business: 'solo' }, B0: { current_reduction_rate: '0' }, B1: { annual_profit: 5e7 }, B2: { ceo_salary: 3e7, dependents: 1 }, B3: { corp_extra_cost: 0, retained_plan: 'retain' }, C2: { outsource_main: 'none', outsource_second: 'none' }, C3: { rnd: 'no' } };
    const { answerInterview } = await import('../src/interview/index.js');
    while (r.type === 'question') r = answerInterview({ state: r.state, question_id: r.question_id, answer: ans[r.question_id] }, ictx);
    const cs = [];
    await requestInterviewConsult({ state: r.state, ...consentArgs }, ctxWith(okFetch(cs)));
    assert.match(cs[0].body.params.arguments.trigger_id, /^개발자 세무진단 · .+ · .+ · (?:부산광역시|지역 확인 전)$/);
    assert.ok(cs[0].body.params.arguments.content.endsWith(`출처 코드 DEV-MCP-INTERVIEW-${topic}`));
  }
});

test('2,000자 제한: mask 뒤 길면 뒷부분을 자르고 「(이하 생략)」', () => {
  const long = '가'.repeat(2500) + ' 010-1234-5678';
  const c = clip(long);
  assert.equal(c.length, 2000);
  assert.ok(c.endsWith('\n(이하 생략)'));
  assert.equal(clip('짧은 글'), '짧은 글');
  const rep = runPath(PATHS.p4).report;
  const content = buildConsultContent(rep, { situation: 'run_ind' }, 'x'.repeat(1000) + '나'.repeat(1500), rules);
  assert.ok(content.length <= 2000 && content.includes('(이하 생략)') && content.endsWith('출처 코드 DEV-MCP-INTERVIEW-all'));
});

test('중복 방지: 같은 state로 성공 뒤 다시 요청하면 「이미 접수」, 전송 1회', async () => {
  _resetSubmitted();
  const calls = [];
  const st = doneState();
  const a = await requestInterviewConsult({ state: st, ...consentArgs }, ctxWith(okFetch(calls)));
  const b = await requestInterviewConsult({ state: st, ...consentArgs }, ctxWith(okFetch(calls)));
  assert.equal(a.status, 'submitted');
  assert.equal(b.status, 'already_submitted');
  assert.equal(b.consult_id, a.consult_id);
  assert.equal(calls.length, 1);
  // 실패한 요청은 접수로 기록하지 않는다
  _resetSubmitted();
  const st2 = runPath(PATHS.p3).report.state;
  const f = await requestInterviewConsult({ state: st2, ...consentArgs }, ctxWith(async () => jsonRes({}, 400))); // 3차: 5xx는 접수 확인 불가라 400으로 시험
  assert.equal(f.sent, false);
  const g = await requestInterviewConsult({ state: st2, ...consentArgs }, ctxWith(okFetch(calls)));
  assert.equal(g.status, 'submitted');
});

test('원격 오류: 429·5xx·JSON-RPC error·isError·네트워크·15초 시간 제한 → 전송 실패를 알리고 진단서·문의처·재시도 자제 안내', async () => {
  const cases = [
    [async () => jsonRes({}, 429), '429'],
    [async () => jsonRes({}, 503), '503', 'receipt_unconfirmed'], // 3차: 5xx는 저장 뒤 오류일 수 있어 접수 확인 불가
    // 4차: 서버 계약상 저장 전 실패가 확실한 응답(-32602 등 요청 오류, 호출 한도 isError)만 전송 실패, 그 밖의 오류는 접수 확인 불가
    [async () => jsonRes({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: '요청을 처리할 수 없습니다.' } }), '요청을 처리할 수 없습니다'],
    [async () => jsonRes({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: '하루 한도를 넘었습니다' } }), '접수 확인 불가', 'receipt_unconfirmed'],
    [async () => jsonRes({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'contact 형식 오류' }] } }), '접수 확인 불가', 'receipt_unconfirmed'],
    // 2차: 원인 코드가 「닿지 않음」인 오류만 전송 실패, 그 밖의 연결 오류는 접수 확인 불가
    [async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }); }, '연결하지 못했습니다'],
    [async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) }); }, '연결이 중간에 끊겼습니다', 'receipt_unconfirmed'],
    [(url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); })), '15초', 'receipt_unconfirmed']
  ];
  for (const [f, want, status = 'send_failed'] of cases) {
    _resetSubmitted();
    const out = await requestInterviewConsult({ state: doneState(), ...consentArgs }, ctxWith(f, { timeoutMs: 30 }));
    assert.equal(out.sent, false);
    assert.equal(out.status, status);
    assert.ok(out.error.fixes[0].includes(want), out.error.fixes[0]);
    assert.equal(out.guide, FAIL_GUIDE);
    assert.ok(out.report_markdown.includes('## ① 한 줄 결론'));
  }
  assert.ok(FAIL_GUIDE.includes('여러 번 다시 보내지 마세요') && FAIL_GUIDE.includes('02-2088-2270') && FAIL_GUIDE.includes(PRIVACY_URL));
});

test('KR_DEV_TAX_CONSULT=off: 상담 도구가 없고 직접 호출해도 전송하지 않으며 ⑥은 꺼짐 안내', async () => {
  const off = { KR_DEV_TAX_CONSULT: 'off' };
  assert.ok(!listTools(off).some(t => t.name.includes('consult')));
  const calls = [];
  const r = await requestInterviewConsult({ state: doneState(), ...consentArgs }, { rules, now: NOW, env: off, fetchImpl: okFetch(calls) });
  assert.equal(r.sent, false);
  assert.equal(calls.length, 0);
  const h = createHandler({ env: off, rules, now: NOW, fetchImpl: okFetch(calls) });
  assert.equal((await h({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_interview_consult', arguments: { state: doneState() } } })).error.code, -32602);
  const rep = runPath(PATHS.p1).report; // ictx는 consultEnabled 없음(꺼짐)
  assert.equal(rep.report.consult.available, false);
  assert.ok(!rep.report_markdown.includes('「상담 신청」이라고') && rep.report_markdown.includes('상담 전송 기능이 꺼져 있습니다'));
});

test('⑥ 켜짐: 안내 문구와 consult {available:true, tool:"request_interview_consult"}, 대화 모델 지시는 JSON에만', () => {
  let r = startInterview({}, { ...ictx, consultEnabled: true });
  return import('../src/interview/index.js').then(m => {
    while (r.type === 'question') r = m.answerInterview({ state: r.state, question_id: r.question_id, answer: PATHS.p1[r.question_id] }, { ...ictx, consultEnabled: true });
    assert.equal(r.report.consult.available, true);
    assert.equal(r.report.consult.tool, 'request_interview_consult');
    assert.equal(r.report.consult.trigger_id, 'DEV-MCP-INTERVIEW-all');
    assert.ok(r.report_markdown.includes('신청하려면 「상담 신청」이라고 말씀해 주세요.'));
    assert.ok(!r.report_markdown.includes('request_interview_consult'));
    assert.ok(r.report.consult.how.includes('대신 동의하거나 체크하지 마세요'));
  });
});

test('진단서 전이면 상담 신청을 거절하고, 다른 키의 state는 거절', async () => {
  const calls = [];
  const early = await requestInterviewConsult({ state: startInterview({}, ictx).state, ...consentArgs }, ctxWith(okFetch(calls)));
  assert.equal(early.sent, false);
  assert.ok(early.error.message.includes('아직 진단서가 없습니다'));
  const bad = await requestInterviewConsult({ state: doneState(), ...consentArgs }, { ...ctxWith(okFetch(calls)), env: { KR_DEV_TAX_STATE_KEY: 'other' } });
  assert.equal(bad.sent, false);
  assert.equal(calls.length, 0);
});

test('send_consult_request도 같은 고지·동의 처리(동의 없음 → 고지, 폼 경로 지원)', async () => {
  const calls = [];
  const base = { content: '법인 전환 상담을 원합니다.', trigger_id: 'DEV-MCP-CONVERSION' };
  const n = await sendConsult({ ...base, contact: 'dev@example.com' }, { env: {}, fetchImpl: okFetch(calls), asOf: '2026-12-01' });
  assert.equal(n.status, 'consent_required');
  assert.equal(n.notice, `${ABOUT.join('\n')}\n${FIRST}\n\n${CONSENT_NOTICE}`);
  assert.equal(n.sent, undefined);
  const q = await sendConsult({ ...base, ...consentArgs, consent_quote: '' }, { env: {}, fetchImpl: okFetch(calls), asOf: '2026-12-01' });
  assert.equal(q.sent, false);
  assert.equal(calls.length, 0);
  const { h, forms } = await handlerWithForm(() => ({ action: 'accept', content: { contact: 'dev@example.com', consent: true, consentTransfer: true } }), okFetch(calls));
  const r = await h({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_consult_request', arguments: base } });
  assert.equal(r.result.structuredContent.sent, true);
  assert.equal(r.result.structuredContent.consult_id, '0b1c2d3e-0001-4a5b-8c6d-7e8f90a1b2c3');
  assert.equal(forms.length, 1);
  assert.equal(calls.length, 1);
});

test('서버 지시문: 상담 접수는 명시적 요청 때만, 동의는 직접 받고 대신 체크하지 않음', () => {
  assert.ok(SERVER_INSTRUCTIONS.includes('상담 접수는 이용자가 명시적으로 요청할 때만'));
  assert.ok(SERVER_INSTRUCTIONS.includes('이용자 대신 동의하거나 체크하지 마세요'));
});

test('금지어 예외 범위: 두 URL 문자열만 예외, 접수 주소는 src/consult.js 한 곳, 처리방침 주소는 그 파일과 README 링크뿐', async () => {
  const root = new URL('..', import.meta.url).pathname;
  const walk = (d, out = []) => { for (const n of readdirSync(d)) { if (n === '.git' || n === 'node_modules') continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); } return out; };
  const where = u => walk(root).filter(f => readFileSync(f, 'utf8').includes(u)).map(f => relative(root, f)).sort();
  assert.deepEqual(where(DEFAULT_CONSULT_URL), ['src/consult.js']);
  assert.deepEqual(where(PRIVACY_URL), ['README.md', 'src/consult.js']);
  // 요금 페이지·대시보드 데모 주소는 트리 데이터 한 곳에만 둔다(코드에 하드코딩하지 않음)
  assert.deepEqual(EXTRA_URLS, ['https://insight.by' + 'ndtax.com/pricing', 'https://dashboard.by' + 'ndtax.com/?demo=1', 'https://insight.by' + 'ndtax.com/start']);
  // 옮기는 절차 주소(…/start)는 처리방침 주소(…/startup-guide/…)의 앞부분과 겹치므로 주소 끝 경계까지 맞춰 찾는다.
  const whereExact = u => { const re = new RegExp(u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w/?=&.-])'); return walk(root).filter(f => re.test(readFileSync(f, 'utf8'))).map(f => relative(root, f)).sort(); };
  for (const u of EXTRA_URLS) assert.deepEqual(whereExact(u), ['interview/tree-2026-12-02.json'], u);
  // 출력 문구: 고지문·지시·실패 안내·도구 목록·지시문·진단서·접수 결과에는 URL 밖에서 금지어가 없다
  _resetSubmitted();
  const calls = [];
  const ok = await requestInterviewConsult({ state: doneState(), ...consentArgs }, ctxWith(okFetch(calls)));
  const fail = await requestInterviewConsult({ state: runPath(PATHS.p4).report.state, ...consentArgs }, ctxWith(async () => jsonRes({}, 429)));
  const need = await requestInterviewConsult({ state: runPath(PATHS.p5).report.state }, ctxWith(okFetch(calls)));
  let r = startInterview({}, { ...ictx, consultEnabled: true });
  const m = await import('../src/interview/index.js');
  while (r.type === 'question') r = m.answerInterview({ state: r.state, question_id: r.question_id, answer: PATHS.p2[r.question_id] }, { ...ictx, consultEnabled: true });
  const corpus = [CONSENT_NOTICE, CONSENT_INSTRUCTION, FAIL_GUIDE, JSON.stringify(listTools({})), SERVER_INSTRUCTIONS, JSON.stringify(ok), JSON.stringify(fail), JSON.stringify(need), JSON.stringify(r), calls[0].body.params.arguments.content].join('\n');
  assert.ok(clean(corpus));
  // URL을 빼지 않으면 걸린다(예외가 URL에만 적용된다는 확인)
  assert.ok(!FORBIDDEN.every(w => !CONSENT_NOTICE.toLowerCase().includes(w.toLowerCase())));
  // README 본문(링크 주소 제외)에도 사무소명이 없다
  assert.ok(clean(readFileSync(join(root, 'README.md'), 'utf8')));
});
