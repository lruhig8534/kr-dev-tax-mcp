import test from 'node:test';
import assert from 'node:assert/strict';
import { dev } from './helpers.mjs';

const item = (o, id) => o.result.items.find(i => i.id === id);

test('D1 해외 B2B 직접, 국내사업장 없음, 소프트웨어 개발, 외국환은행 원화 입금: V-3 해당', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['overseas_b2b_direct'], customer_has_kr_pe: 'no', service_category: 'software_dev', collection_methods: ['fx_bank_krw'] });
  assert.equal(item(o, 'V-3').status, '해당');
  assert.ok(item(o, 'V-3').basis.some(b => b.includes('제33조제2항제1호바목')));
});

test('D2 D1과 같으나 수금 Stripe 정산: V-3 확인 필요, V-4 확인 필요', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['overseas_b2b_direct'], customer_has_kr_pe: 'no', service_category: 'software_dev', collection_methods: ['overseas_pg_settlement'] });
  assert.equal(item(o, 'V-3').status, '확인 필요');
  assert.equal(item(o, 'V-4').status, '확인 필요');
  assert.equal(o.verdict, 'needs_review');
});

test('D3 국내 B2C 앱스토어: 국내 개발자 본인 신고 대상', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['domestic_b2c_appstore'] });
  assert.equal(item(o, 'V-1').status, '해당');
  assert.ok(item(o, 'V-1').basis[0].includes('부가가치세제과-388'));
});

test('D4 국내 개인 프리랜서 외주: W-1 해당, 3%, 지방소득세 근거 확인 필요', () => {
  const o = dev({ entity_type: 'corporation', revenue_types: ['domestic_b2b'], outsourcing_types: ['kr_individual_freelancer'] });
  const w = item(o, 'W-1');
  assert.equal(w.status, '해당');
  assert.ok(w.todo.includes('3%'));
  assert.ok(w.unverified.some(u => u.includes('지방소득세') && u.includes('근거 확인 필요')));
});

test('D5 해외 개인 외주: W-2 확인 필요, 상담 권장', () => {
  const o = dev({ entity_type: 'corporation', revenue_types: ['domestic_b2b'], outsourcing_types: ['overseas_individual'] });
  assert.equal(item(o, 'W-2').status, '확인 필요');
  assert.ok(item(o, 'W-2').todo.includes('상담'));
  assert.ok(o.result.consult_block.text.length > 0);
});

test('D6 R&D 조직 있음, 중소기업: R-1 확인 필요, 25%·50% 선택 안내', () => {
  const o = dev({ entity_type: 'corporation', revenue_types: ['domestic_b2b'], has_rnd_team: 'yes', is_sme: 'yes' });
  const r = item(o, 'R-1');
  assert.equal(r.status, '확인 필요');
  assert.ok(r.todo.includes('25%') && r.todo.includes('50%'));
  assert.equal(item(o, 'R-2').status, '확인 필요');
});

test('D7 개인사업자 + 스톡옵션 계획: S-1 해당 없음 가능성, 법인 설립 상담 안내', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'], stock_option_plan: 'planning' });
  const s = item(o, 'S-1');
  assert.equal(s.status, '해당 없음');
  assert.ok(s.title.includes('해당 없음 가능성'));
  assert.ok(s.todo.includes('법인 설립') && s.todo.includes('상담'));
});

test('S-1 법인: 확인 필요, 연 2억원·누적 5억원 안내', () => {
  const o = dev({ entity_type: 'corporation', revenue_types: ['domestic_b2b'], stock_option_plan: 'yes', is_venture: 'yes' });
  const s = item(o, 'S-1');
  assert.equal(s.status, '확인 필요');
  assert.ok(s.todo.includes('200,000,000원') && s.todo.includes('500,000,000원'));
});

test('D8 매출 유형 빈 배열: 입력 오류', () => {
  const o = dev({ entity_type: 'individual', revenue_types: [] });
  assert.ok(o.error);
  assert.ok(o.error.fixes.some(f => f.includes('revenue_types')));
  assert.ok(o.disclaimer);
  assert.ok(dev({ entity_type: 'individual', revenue_types: ['nope'] }).error);
});

test('D9 모든 항목 해당 없음: C-1만 남고 확인 필요 0개', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['domestic_b2c_direct'] });
  assert.deepEqual(o.result.items.map(i => i.id), ['C-1']);
  assert.ok(o.summary.includes('확인 필요 0개'));
  assert.equal(o.verdict, 'no_review_items');
  assert.equal(o.result.consult_block.trigger_id, 'DEV-MCP-DEVTAX');
});

test('V-3 낮춤 규칙: service_category other·수금 방식 없음이면 확인 필요, 질문 생성', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['overseas_b2b_direct'], customer_has_kr_pe: 'no', service_category: 'other' });
  assert.equal(item(o, 'V-3').status, '확인 필요');
  assert.ok(o.next_questions.length >= 2);
});

test('V-3a 해외 고객에게 국내사업장 있음', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['overseas_b2b_direct'], customer_has_kr_pe: 'yes' });
  assert.equal(item(o, 'V-3a').status, '확인 필요');
  assert.equal(item(o, 'V-3'), undefined);
});

test('외주 none과 다른 값이 함께 있으면 none 무시, not_yet이면 사업자등록 뒤에 적용', () => {
  const o = dev({ entity_type: 'not_yet', revenue_types: ['domestic_b2b', 'domestic_b2b'], outsourcing_types: ['none', 'kr_corporation'] });
  assert.ok(o.warnings.some(w => w.includes('none을 무시')));
  assert.ok(item(o, 'V-5').todo.startsWith('사업자등록 뒤에 적용'));
  assert.equal(item(o, 'W-3').status, '해당 없음');
});

test('항목 형식 {id,title,status,basis,todo,unverified}와 summary 개수', () => {
  const o = dev({ entity_type: 'corporation', revenue_types: ['overseas_b2b_direct', 'overseas_b2c_web_stripe'], customer_has_kr_pe: 'no', service_category: 'programming', collection_methods: ['fx_bank_krw'], outsourcing_types: ['kr_individual_freelancer'] });
  for (const i of o.result.items) for (const k of ['id', 'title', 'status', 'basis', 'todo', 'unverified']) assert.ok(k in i, `${i.id}.${k}`);
  const nonC = o.result.items.filter(i => i.id !== 'C-1');
  const needs = nonC.filter(i => i.status === '확인 필요').length, ok = nonC.filter(i => i.status === '해당').length;
  assert.ok(o.summary.startsWith(`${nonC.length}개 항목 중 확인 필요 ${needs}개, 해당 ${ok}개`));
  assert.equal(o.consult.trigger_id, 'DEV-MCP-DEVTAX');
});

// ---- 2차 수정 회귀 테스트 ----
test('C1 R-2: 중소기업의 제10조 공제는 법인·개인 모두 최저한세 대상에서 빠진다(법인·개인 대비 문구 제거)', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'], has_rnd_team: 'yes', is_sme: 'yes' });
  const r2 = item(o, 'R-2');
  assert.ok(r2.todo.includes('법인과 개인 모두 최저한세 적용 대상에서 빠집니다'));
  assert.ok(r2.todo.includes('중소기업이 아닌 자만 해당한다'));
  assert.ok(!r2.todo.includes('반면 개인은'));
  assert.ok(!r2.todo.includes('법인 중소기업은 제10조 공제가 최저한세 대상에서 빠지는'));
});

test('C2 V-1: 국내 개발자 매출 예규를 근거로 과세 대상 안내', () => {
  const v = item(dev({ entity_type: 'individual', revenue_types: ['domestic_b2c_appstore'] }), 'V-1');
  assert.equal(v.status, '해당');
  assert.ok(v.todo.includes('개발자 본인에게 납세의무가 있다는 회신'));
  assert.ok(v.basis.includes('서면-2024-법규부가-3234'));
  assert.ok(!v.basis.some(b=>b.includes('제53조의2')));
});

test('C3 V-5: 조회하지 않은 제30조를 basis에서 빼고 unverified로', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['domestic_b2b'] });
  const v = item(o, 'V-5');
  assert.deepEqual(v.basis, []);
  assert.ok(v.unverified.includes('세금계산서·신고 근거 조문 확인 필요'));
  assert.ok(!JSON.stringify(o).includes('제30조'));
});

test('C4 R-1: 제10조제1항제3호 단서(소급 4년)와 제10조제3항 basis', () => {
  const r = item(dev({ entity_type: 'corporation', revenue_types: ['domestic_b2b'], has_rnd_team: 'yes', is_sme: 'yes' }), 'R-1');
  assert.ok(r.todo.includes('소급해 4년간') && r.todo.includes('연평균') && r.todo.includes('당기분 방식(나목)만 적용'));
  assert.ok(r.basis.includes('조세특례제한법 제10조제3항'));
});

test('C5 V-2: 재화 수출 조문 제21조를 basis에서 뺀다', () => {
  const o = dev({ entity_type: 'individual', revenue_types: ['overseas_b2c_appstore'] });
  const v = item(o, 'V-2');
  assert.ok(!v.basis.some(b => b.includes('제21조')));
  assert.ok(v.basis.some(b => b.includes('제22조')));
  assert.ok(!o.basis.some(b => b.id === 'B-VATA21'));
});
