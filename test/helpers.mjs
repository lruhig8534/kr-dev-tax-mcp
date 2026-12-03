import { loadRules } from '../src/rules.js';
import { checkStartupTaxReduction } from '../src/tools/reduction.js';
import { simulateCorpConversion } from '../src/tools/conversion.js';
import { checkDevTaxIssues } from '../src/tools/devtax.js';
import { loadTree } from '../src/interview/flow.js';
import { DEFAULT_CONSULT_URL, PRIVACY_URL } from '../src/consult.js';

export const rules = loadRules();
export const NOW = new Date('2026-12-02T00:00:00Z');
const ctx = { rules, now: NOW };

export const NO = { succession: 'no', converted_from_sole_prop: 'no', reopened_same: 'no', expansion: 'no' };
export const reductionBase = {
  entity_type: 'individual', startup_date: '2026-03-02', age_at_startup: 29,
  sido: '서울특별시', sigungu: '강남구', industry: 'software_dev_supply', is_sme: 'yes', exclusion_answers: NO
};
export const red = a => checkStartupTaxReduction({ ...reductionBase, ...a }, ctx);
export const conv = a => simulateCorpConversion(a, ctx);
export const dev = a => checkDevTaxIssues(a, ctx);
export const text = o => JSON.stringify(o);

// 공개 문구에 쓰지 않는 말. 이스케이프와 문자열 결합으로 적어 검사가 이 파일을 잡지 않게 한다.
export const FORBIDDEN = [
  '\uBBF8\uD655\uC778',
  '\u2014',
  '\uB9AC\uC548',
  'korean' + '-law',
  'tax' + 'doctor',
  '\uBB34\uB8CC',
  '\uBC14\uC778\uB4DC',
  'BY' + 'ND'
];

// 공개 문구 금지어 검사의 URL 예외: 상담 접수·처리방침 주소(src/consult.js 상수)와
// 요금 페이지·대시보드 데모 주소·옮기는 절차 주소(트리 데이터, 대표 결정 2026-12-02). 이 다섯 밖에서는 금지어가 없어야 한다.
const TREE_DATA = loadTree();
export const EXTRA_URLS = [TREE_DATA.report.consult_fees.pricing_url, TREE_DATA.report.consult_demo.url, TREE_DATA.report.consult_transfer.url];
export const ALLOWED_URLS = [DEFAULT_CONSULT_URL, PRIVACY_URL, ...EXTRA_URLS];
export const stripAllowed = s => ALLOWED_URLS.reduce((t, u) => t.split(u).join(''), s);
