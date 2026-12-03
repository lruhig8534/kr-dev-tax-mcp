import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandler } from '../src/rpc.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const server = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));

test('Registry: npm 이름·mcpName·모든 버전 일치', () => {
  assert.equal(pkg.version, '0.1.1');
  assert.equal(pkg.mcpName, 'io.github.lruhig8534/kr-dev-tax-mcp');
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.equal(server.packages.length, 1);
  assert.equal(server.packages[0].identifier, pkg.name);
  assert.equal(server.packages[0].version, pkg.version);
  assert.equal(server.packages[0].registryType, 'npm');
  assert.deepEqual(server.packages[0].transport, { type: 'stdio' });
});

test('Registry: 스키마·GitHub 저장소·영문 설명 100자 이하', () => {
  assert.equal(server.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(server.title, 'Korean Developer Tax Diagnosis');
  assert.deepEqual(server.repository, { url: 'https://github.com/lruhig8534/kr-dev-tax-mcp', source: 'github' });
  assert.ok(server.description.length > 0 && [...server.description].length <= 100);
  assert.match(server.description, /^[\x20-\x7e]+$/);
});

test('Registry: 선택 환경변수 3개만 공개하고 server.json은 npm files에서 제외', () => {
  const vars = server.packages[0].environmentVariables;
  assert.deepEqual(vars.map(v => v.name), ['KR_DEV_TAX_CONSULT', 'KR_DEV_TAX_ELICITATION', 'KR_DEV_TAX_IMAGES']);
  for (const v of vars) {
    assert.equal(v.isRequired, false);
    assert.equal(v.isSecret, false);
    assert.match(v.description, /^[\x20-\x7e]+$/);
    assert.ok(v.description.includes('off'));
  }
  assert.ok(!pkg.files.includes('server.json'));
});

test('서버 initialize의 serverInfo 버전은 package.json과 일치', async () => {
  const handle = createHandler({ env: { KR_DEV_TAX_CONSULT: 'off' } });
  const response = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } });
  assert.deepEqual(response.result.serverInfo, { name: pkg.name, version: pkg.version });
});
