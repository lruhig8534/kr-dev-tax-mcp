import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadRules, validateRules, basisRef } from '../src/rules.js';
import { validate, schema } from '../src/schema.js';
import { mask } from '../src/mask.js';
import { parseDate, ageAt, addMonths } from '../src/dates.js';
import { classifyRegion } from '../src/calc/region.js';
import { rules, FORBIDDEN, stripAllowed } from './helpers.mjs';

test('rules JSON 검증: 모든 항목에 basis_ids, 존재하는 id, verified basis만 계산에 사용', () => {
  assert.deepEqual(validateRules(rules), []);
});

test('rules 검증기는 오류를 잡아낸다(basis_ids 없음, 없는 id, unverified 참조, 내부 필드)', () => {
  const bad = structuredClone(rules);
  delete bad.tables.pit_brackets.basis_ids;
  bad.tables.corp_brackets.basis_ids = ['B-NOPE'];
  bad.values.health_rate.basis_ids = ['B-NHI76'];
  bad.basis[0].excerpt_internal = 'x';
  const errs = validateRules(bad).join('\n');
  assert.match(errs, /pit_brackets: basis_ids 없음/);
  assert.match(errs, /B-NOPE 없음/);
  assert.match(errs, /unverified basis B-NHI76/);
  assert.match(errs, /excerpt_internal/);
});

test('basis 항목은 id·law·article·mst/날짜·checked·status를 갖고 기본 규칙 기준일은 2026-12-02', () => {
  assert.equal(rules.rules_version, '2026-12-02');
  assert.equal(rules.as_of, '2026-12-02');
  for (const b of rules.basis) { assert.ok(b.id && b.law && b.article && (b.id === 'B-TLCA-D5' ? b.checked === '2026-12-03' : ['B-VATA48','B-VATA49','B-VATA67','B-VATD90'].includes(b.id) ? b.checked === '2026-12-05' : ['2026-12-01','2026-12-02'].includes(b.checked)) && b.status, b.id); if (b.status === 'verified') assert.ok(b.effective, b.id); }
  const t = basisRef(rules, 'B-TLCA6');
  assert.deepEqual(t, { id: 'B-TLCA6', law: '조세특례제한법', article: '제6조', effective: '2026-09-18', checked: '2026-12-01' });
  assert.equal(rules.basis.find(b => b.id === 'B-TLCA6').mst, '284389');
});

test('assumption 값은 status와 note를 갖는다', () => {
  for (const [k, v] of Object.entries(rules.assumptions)) { assert.equal(v.status, 'assumption', k); assert.ok(v.note, k); }
});

test('스키마 검증: 필수·알 수 없는 필드·타입·enum·범위', () => {
  const s = schema({ a: { type: 'integer', minimum: 0 }, b: { type: 'string', enum: ['x', 'y'] }, c: { type: 'array', items: { type: 'string' }, maxItems: 2 } }, ['a']);
  assert.deepEqual(validate({ a: 1, b: 'x' }, s), []);
  assert.ok(validate({}, s).some(e => e.includes('필수')));
  assert.ok(validate({ a: 1.5 }, s).length);
  assert.ok(validate({ a: -1 }, s).length);
  assert.ok(validate({ a: 1, b: 'z' }, s).length);
  assert.ok(validate({ a: 1, zz: 1 }, s).some(e => e.includes('알 수 없는')));
  assert.ok(validate({ a: 1, c: ['a', 'b', 'c'] }, s).length);
  assert.ok(validate({ a: NaN }, s).length);
});

test('날짜 도우미', () => {
  assert.equal(parseDate('2026-02-30'), null);
  assert.ok(parseDate('2028-02-29'));
  assert.equal(ageAt(parseDate('1990-03-02'), parseDate('2026-03-01')), 35);
  assert.equal(ageAt(parseDate('1990-03-02'), parseDate('2026-03-02')), 36);
  assert.equal(addMonths(parseDate('2026-01-31'), 1).toISOString().slice(0, 10), '2026-02-28');
});

test('지역 판정 표(별표1 대조): 인천 서구 동 목록, 경기 12개 시, 서울 전역', () => {
  const c = (sido, sigungu, dong, decline = 'no') => classifyRegion(rules, { sido, sigungu, dong, decline });
  for (const dong of ['대곡동', '불로동', '마전동', '금곡동', '오류동', '왕길동', '당하동', '원당동']) assert.deepEqual(c('인천', '서구', dong).classes, ['METRO_OTHER'], dong);
  assert.equal(c('인천', '서구', '청라동').status, 'review');
  assert.deepEqual(c('인천', '강화군').classes, ['METRO_OTHER']);
  assert.deepEqual(c('인천', '옹진군').classes, ['METRO_OTHER']);
  assert.deepEqual(c('인천', '부평구').classes, ['OVERCROWDED']);
  assert.ok(c('인천', '부평구').assumptions.length > 0);
  for (const city of ['의정부시', '구리시', '하남시', '고양시', '수원시', '성남시', '안양시', '부천시', '광명시', '과천시', '의왕시', '군포시']) assert.deepEqual(c('경기도', city).classes, ['OVERCROWDED'], city);
  assert.deepEqual(c('경기도', '용인시 기흥구').classes, ['METRO_OTHER']);
  assert.deepEqual(c('경기도', '수원').classes, ['OVERCROWDED']);
  for (const dong of ['호평동', '평내동', '금곡동', '일패동', '이패동', '삼패동', '가운동', '수석동', '지금동', '도농동']) assert.deepEqual(c('경기도', '남양주시', dong).classes, ['OVERCROWDED'], dong);
  assert.deepEqual(c('대전', '서구').classes, ['NON_METRO']);
});

test('mask: 주민등록번호·사업자등록번호·전화번호', () => {
  const m = mask('주민 900101-1234567 사업자 123-45-67890 전화 010-1234-5678 02-123-4567 일반 숫자 2026');
  assert.ok(m.includes('[주민등록번호 가림]') && m.includes('[사업자등록번호 가림]'));
  assert.equal((m.match(/\[전화번호 가림\]/g) || []).length, 2);
  assert.ok(m.includes('2026'));
  assert.ok(!/\d{6}-1234567|010-1234/.test(m));
});

// ---- 금지어 검사: 공개 문구(README, 규칙 JSON, 소스, 도구 설명·출력)에 쓰지 않는 말. 금지어는 이스케이프나 문자열 결합으로 적어 이 파일이 걸리지 않게 한다. ----

/** 저장소 안 텍스트 파일 목록(.git 제외) */
function files(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === '.git' || n === 'node_modules') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out); else out.push(p);
  }
  return out;
}
const root = new URL('..', import.meta.url).pathname;

test('금지어 검사: 저장소 전체 파일(README·규칙·소스·테스트)에 금지어가 없다(예외: 상담 접수·처리방침 URL 상수)', async () => {
  // 사용자 결정(2026-12-02): 상담 접수 주소와 처리방침 주소 두 URL 문자열만 예외로 하고, 그 밖의 문구에는 금지어가 없어야 한다.
  // 2026-12-02 추가 예외: 요금 페이지·대시보드 데모 주소(트리 데이터)
  const hits = [];
  for (const f of files(root)) {
    if (f.endsWith('.tgz')) continue;
    const t = stripAllowed(readFileSync(f, 'utf8'));
    FORBIDDEN.forEach((w, i) => { if (t.toLowerCase().includes(w.toLowerCase())) hits.push(`${relative(root, f)}: 금지어 #${i}`); });
  }
  assert.deepEqual(hits, []);
});
