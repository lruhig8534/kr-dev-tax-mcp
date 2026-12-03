import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHandler } from '../src/rpc.js';
import { listTools } from '../src/tools.js';
import { disclaimer } from '../src/output.js';
import { rules, red, conv, dev, NO, text, FORBIDDEN } from './helpers.mjs';

const SERVER = new URL('../bin/server.js', import.meta.url).pathname;

/** 서버 프로세스를 띄워 요청을 보내고 응답 줄을 모두 모은다. */
function runServer(lines, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    // 한글 UTF-8 문자가 청크 경계에서 나뉘어도 손상되지 않게 스트림으로 디코딩한다.
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => out += d);
    p.stderr.on('data', d => err += d);
    p.on('error', reject);
    p.on('close', code => resolve({ code, stdout: out, stderr: err, messages: out.split('\n').filter(Boolean).map(l => JSON.parse(l)) }));
    p.stdin.end(lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  });
}

test('stdio 통합: initialize → notifications/initialized → tools/list(기본 8개: 계산 3·인터뷰 3·상담 2) → tools/call 각 1회', async () => {
  const { messages, stdout, stderr, code } = await runServer([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'ping' },
    { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'check_startup_tax_reduction', arguments: { entity_type: 'individual', startup_date: '2026-03-02', age_at_startup: 29, sido: '부산광역시', sigungu: '해운대구', industry: 'software_dev_supply', is_sme: 'yes', exclusion_answers: NO } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'simulate_corp_conversion', arguments: { annual_profit: 60000000, ceo_salary: 40000000 } } },
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'check_dev_tax_issues', arguments: { entity_type: 'individual', revenue_types: ['domestic_b2c_appstore'] } } }
  ]);
  assert.equal(code, 0);
  assert.equal(stderr, ''); // 진단 출력 없음(입력값 미기록)
  // 표준출력의 모든 줄이 JSON-RPC 메시지, 알림에는 응답 없음
  assert.equal(messages.length, 6);
  assert.ok(messages.every(m => m.jsonrpc === '2.0'));
  assert.deepEqual(messages.map(m => m.id), [1, 2, 3, 4, 5, 6]);
  const byId = Object.fromEntries(messages.map(m => [m.id, m]));
  assert.equal(byId[1].result.protocolVersion, '2025-06-18');
  assert.equal(byId[1].result.serverInfo.name, 'kr-dev-tax-mcp');
  assert.ok(byId[1].result.capabilities.tools);
  assert.ok(byId[1].result.instructions.length > 0);
  assert.deepEqual(byId[2].result, {});
  const names = byId[3].result.tools.map(t => t.name);
  // 상담 전송 기본값이 켬으로 바뀌어(2026-12-02 사용자 결정) 상담 도구 2개가 기본으로 보인다.
  assert.deepEqual(names, ['check_startup_tax_reduction', 'simulate_corp_conversion', 'check_dev_tax_issues', 'start_interview', 'answer_interview', 'get_interview_report', 'send_consult_request', 'request_interview_consult']);
  for (const t of byId[3].result.tools.filter(x => x.annotations.readOnlyHint)) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.deepEqual(t.annotations, { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  }
  const r4 = byId[4].result, r5 = byId[5].result, r6 = byId[6].result;
  for (const r of [r4, r5, r6]) {
    assert.equal(r.content[0].type, 'text');
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
    assert.ok(r.structuredContent.disclaimer.includes('규칙 기준일(2026-12-02)'));
    assert.equal(r.isError, undefined);
  }
  assert.equal(r4.structuredContent.result.rate, 1);
  assert.equal(r5.structuredContent.result.individual.total, 16377690);
  assert.equal(r6.structuredContent.result.items[0].id, 'V-1');
  // 상담 도구는 쓰기 도구(readOnlyHint false, openWorldHint true)
  for (const t of byId[3].result.tools.filter(x => x.name.includes('consult'))) assert.deepEqual(t.annotations, { title: t.title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
  void stdout;
});

test('stdio: 잘못된 JSON은 -32700, 알 수 없는 메서드는 -32601, 알 수 없는 도구는 -32602, 빈 줄 무시', async () => {
  const { messages, stderr } = await runServer([
    '{not json', '', { jsonrpc: '2.0', id: 1, method: 'nope' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'zzz' } },
    { jsonrpc: '2.0', id: 3, method: 'initialize', params: { protocolVersion: '1999-01-01' } }
  ]);
  assert.equal(messages[0].error.code, -32700);
  assert.equal(messages[1].error.code, -32601);
  assert.equal(messages[2].error.code, -32602);
  assert.equal(messages[3].result.protocolVersion, '2025-03-26'); // 모르는 값이면 기본값
  assert.equal(stderr, '');
});

test('stdio: 입력 오류는 JSON-RPC 오류가 아니라 도구 결과의 error 필드(isError)', async () => {
  const { messages } = await runServer([{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_dev_tax_issues', arguments: { entity_type: 'individual', revenue_types: [] } } }]);
  const r = messages[0].result;
  assert.equal(r.isError, true);
  assert.ok(r.structuredContent.error.fixes.length > 0);
  assert.ok(r.structuredContent.disclaimer);
});

test('stdio: 상담 환경변수 on이면 tools/list가 8개, off면 6개(실제 전송은 하지 않음)', async () => {
  const { messages } = await runServer([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }], { KR_DEV_TAX_CONSULT: 'on' });
  assert.equal(messages[0].result.tools.length, 8);
  const off = await runServer([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }], { KR_DEV_TAX_CONSULT: 'off' });
  assert.equal(off.messages[0].result.tools.length, 6);
});

test('모든 응답에 고정 면책 문구와 rules_version이 들어간다(오류 응답 포함)', () => {
  const samples = [
    red({ sido: '부산광역시', sigungu: '해운대구' }), red({ industry: 'crypto_trading_brokerage' }), red({ startup_date: '2030-01-01' }), red({ foo: 1 }),
    conv({ annual_profit: 1, ceo_salary: 0 }), conv({}), dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'] }), dev({})
  ];
  for (const o of samples) {
    assert.equal(o.disclaimer, disclaimer('2026-12-02'));
    assert.equal(o.rules_version, '2026-12-02');
  }
  assert.equal(disclaimer('2026-12-02'),
    '이 결과는 입력하신 값과 규칙 기준일(2026-12-02) 당시 법령 본문으로 계산한 참고용 추정입니다. 실제 세액과 감면 여부는 사업 내용, 계약, 증빙, 이후 법령 개정에 따라 달라질 수 있습니다. 신고나 사업 형태 결정 전에는 공인회계사 또는 세무사의 검토를 받으시기 바랍니다. 이 도구는 입력값을 외부로 보내지 않으며, 상담 신청을 직접 요청하고 동의하신 경우에만 연락처와 상담 내용을 전송합니다.');
});

test('규칙 기준일 이후(2027-01-01~) 실행하면 개정 가능성 경고가 자동으로 붙는다', async () => {
  const { checkDevTaxIssues } = await import('../src/tools/devtax.js');
  const a = { entity_type: 'individual', revenue_types: ['domestic_b2b'] };
  const before = checkDevTaxIssues(a, { rules, now: new Date('2026-12-31T00:00:00Z') });
  const after = checkDevTaxIssues(a, { rules, now: new Date('2027-01-01T00:00:00Z') });
  assert.ok(!before.warnings.some(w => w.includes('이후 시행된 개정')));
  assert.ok(after.warnings.some(w => w.includes('규칙 기준일(2026-12-02) 이후 시행된 개정이 있을 수 있습니다')));
});

test('공개 문구 금지어 검사: 도구 설명·스키마·서버 지침·여러 입력의 전체 출력 JSON', () => {
  const h = createHandler({ env: { KR_DEV_TAX_CONSULT: 'on' }, rules });
  const corpus = [JSON.stringify(listTools({ KR_DEV_TAX_CONSULT: 'on' }))];
  const inputs = [
    () => red({}), () => red({ sido: '경기도', sigungu: '화성시' }), () => red({ entity_type: 'corporation', is_largest_shareholder: 'unknown', estimated_tax: { year: 2027, tax_base: 1e8, computed_tax: 1e7 } }),
    () => red({ sido: '인천', sigungu: '연수구' }), () => red({ industry: 'crypto_trading_brokerage' }), () => red({ exclusion_answers: { ...NO, succession: 'yes' } }), () => red({ startup_date: '2030-01-01' }), () => red({ age_at_startup: 45, sigungu: '마포구', revenue_by_year: { 2026: 9e7 } }),
    () => conv({ annual_profit: 60000000, ceo_salary: 40000000, corp_extra_cost: 6000000 }), () => conv({ annual_profit: 60000000, ceo_salary: 40000000, reduction: { individual_rate: 0.5, corp_rate: 0.5 }, retained_mode: 'dividend_all' }), () => conv({ annual_profit: 3e10, ceo_salary: 0 }), () => conv({ annual_profit: -1, ceo_salary: 0 }),
    () => dev({ entity_type: 'not_yet', revenue_types: ['domestic_b2c_appstore', 'overseas_b2c_appstore', 'overseas_b2b_direct', 'overseas_b2c_web_stripe', 'domestic_b2b', 'domestic_b2c_direct'], collection_methods: ['overseas_pg_settlement'], outsourcing_types: ['kr_individual_freelancer', 'overseas_individual', 'kr_corporation'], has_rnd_team: 'yes', stock_option_plan: 'yes' }),
    () => dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'], stock_option_plan: 'planning' }), () => dev({})
  ];
  for (const f of inputs) corpus.push(JSON.stringify(f()));
  void h;
  const all = corpus.join('\n').toLowerCase();
  FORBIDDEN.forEach((w, i) => assert.ok(!all.includes(w.toLowerCase()), `금지어 #${i}`));
  assert.ok(text(red({})).length > 100);
});

test('inputs_echo에 생년월일이 들어가지 않는다', () => {
  const o = red({ age_at_startup: undefined, birth_date: '1995-05-05', sido: '부산광역시', sigungu: '해운대구' });
  assert.equal(o.inputs_echo.birth_date, undefined);
  assert.ok(!text(o).includes('1995-05-05'));
});
