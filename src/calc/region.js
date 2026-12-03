// @ts-check
// 지역 판정: 조특법 제2조제1항제9호·제10호·제10호의2, 수도권정비계획법 시행령 제2조·별표1.
import { table } from '../rules.js';

export const REGION_LABELS = {
  NON_METRO: '수도권 외',
  OVERCROWDED: '과밀억제권역',
  METRO_DECLINE: '수도권 인구감소지역',
  METRO_OTHER: '수도권(과밀억제권역·인구감소지역 제외)'
};

/** 17개 광역 시·도 정식 이름과 약칭 */
const SIDO_NAMES = {
  '서울특별시': ['서울', '서울시'], '부산광역시': ['부산', '부산시'], '대구광역시': ['대구', '대구시'], '인천광역시': ['인천', '인천시'],
  '광주광역시': ['광주', '광주시'], '대전광역시': ['대전', '대전시'], '울산광역시': ['울산', '울산시'], '세종특별자치시': ['세종', '세종시'],
  '경기도': ['경기'], '강원특별자치도': ['강원', '강원도'], '충청북도': ['충북'], '충청남도': ['충남'],
  '전북특별자치도': ['전북', '전라북도'], '전라남도': ['전남'], '경상북도': ['경북'], '경상남도': ['경남'], '제주특별자치도': ['제주', '제주도']
};
const SIDO = /** @type {Record<string,string>} */ ({});
for (const [full, abbr] of Object.entries(SIDO_NAMES)) { SIDO[full] = full; for (const x of abbr) SIDO[x] = full; }

/** 시·도 이름을 정식 이름으로 바꾼다. 17개 광역 시·도가 아니면 null. @param {string} s */
export const normalizeSido = s => SIDO[String(s || '').trim().replace(/\s+/g, ' ')] || null;

/** @param {string} s */
const clean = s => String(s || '').trim().replace(/\s+/g, ' ');

/**
 * @typedef {{status:'ok'|'review'|'not_found', sido:string, sigungu:string, classes:string[], reason?:string, question?:string, assumptions:string[], unverified:string[]}} RegionResult
 */

/**
 * @param {any} rules
 * @param {{sido:string, sigungu:string, dong?:string, decline?:string}} a decline: yes|no|unknown
 * @returns {RegionResult}
 */
export function classifyRegion(rules, a) {
  const L = table(rules, 'region_lists');
  const sidoRaw = clean(a.sido);
  const sido = normalizeSido(sidoRaw) || sidoRaw;
  const sigungu = clean(a.sigungu).split(' ')[0];
  const dong = clean(a.dong || '');
  const decline = a.decline || 'unknown';
  /** @type {RegionResult} */
  const base = { status: 'ok', sido, sigungu, classes: [], assumptions: [], unverified: [] };
  const review = (/** @type {string} */ reason, /** @type {string} */ question) => ({ ...base, status: /** @type {'review'} */ ('review'), reason, question });

  if (!L.metro_sido.includes(sido)) return { ...base, classes: ['NON_METRO'] };

  /** 수도권 비과밀 확정 후 인구감소지역 응답으로 분기 */
  const metroNonCrowded = () => {
    if (decline === 'yes') return { ...base, classes: ['METRO_DECLINE'], unverified: ['수도권 인구감소지역 목록은 도구에 들어 있지 않아 이용자 응답을 따랐습니다.'] };
    if (decline === 'no') return { ...base, classes: ['METRO_OTHER'], unverified: ['수도권 인구감소지역 목록은 도구에 들어 있지 않아 이용자 응답을 따랐습니다.'] };
    return {
      ...base, classes: ['METRO_DECLINE', 'METRO_OTHER'],
      unverified: ['수도권 인구감소지역 목록은 도구에 들어 있지 않습니다.'],
      assumptions: ['사업장이 인구감소지역인지 응답이 없어 두 경우의 결과를 모두 돌려줍니다.']
    };
  };
  /** 과밀억제권역 확정. 인구감소지역이라는 응답과 충돌하면 판정을 멈춘다. */
  const crowded = () => decline === 'yes'
    ? review('과밀억제권역으로 판정됐으나 인구감소지역이라고 응답하셨습니다. 둘은 함께 성립하지 않으므로 소재지를 다시 확인해야 합니다.', '사업장 소재지(시·군·구, 동)를 다시 확인해 주세요.')
    : { ...base, classes: ['OVERCROWDED'] };

  if (sido === '서울특별시') {
    if (!/구$/.test(sigungu)) return { ...base, status: 'not_found', reason: '서울의 시·군·구(예: 강남구)를 찾지 못했습니다.' };
    return crowded();
  }
  if (sido === '경기도') {
    const city = /[시군]$/.test(sigungu) ? sigungu : `${sigungu}시`;
    if (!/[시군]$/.test(city) || sigungu.length < 2) return { ...base, status: 'not_found', reason: '경기도의 시·군(예: 수원시)을 찾지 못했습니다.' };
    if (city === '남양주시') {
      if (!dong) return review('남양주시는 일부 동만 과밀억제권역이라 동 정보가 필요합니다.', '사업장이 남양주시 어느 동에 있나요?');
      return L.namyangju_overcrowded_dongs.includes(dong) ? crowded() : metroNonCrowded();
    }
    if (city === '시흥시') {
      return review('시흥시는 반월특수지역(해제지역 포함)을 제외하고 과밀억제권역입니다. 반월특수지역 경계 데이터가 도구에 없습니다.', '사업장이 반월특수지역(해제지역 포함)에 있나요?');
    }
    if (L.gyeonggi_overcrowded_cities.includes(city)) return crowded();
    return metroNonCrowded();
  }
  // 인천광역시
  if (!/[구군]$/.test(sigungu)) return { ...base, status: 'not_found', reason: '인천의 구·군(예: 부평구)을 찾지 못했습니다.' };
  if (L.incheon_noncrowded_guns.includes(sigungu)) return metroNonCrowded();
  if (sigungu === '서구') {
    if (dong && L.incheon_seo_noncrowded_dongs.includes(dong)) return metroNonCrowded();
    return review('인천 서구는 일부 동이 과밀억제권역 밖이고, 그 밖의 동도 인천경제자유구역에 해당할 수 있습니다. 경제자유구역 경계 데이터가 도구에 없습니다.', '사업장 주소의 동과 인천경제자유구역(해제지역 포함)·남동 국가산업단지 해당 여부를 알려 주세요.');
  }
  if (L.incheon_review_gus.includes(sigungu)) {
    return review(`인천 ${sigungu}는 인천경제자유구역(송도 등, 해제지역 포함)이나 남동 국가산업단지에 해당할 수 있습니다. 경계 데이터가 도구에 없습니다.`, '사업장이 인천경제자유구역(해제지역 포함) 또는 남동 국가산업단지 안에 있나요?');
  }
  if (L.incheon_overcrowded_gus.includes(sigungu)) {
    const r = crowded();
    if (r.status === 'ok') r.assumptions = ['인천 동구·미추홀구·부평구·계양구는 경제자유구역 범위를 조회하지 않은 상태의 보수적 가정으로 과밀억제권역으로 판정했습니다.'];
    return r;
  }
  return { ...base, status: 'not_found', reason: `인천의 구·군 이름(${sigungu})을 목록에서 찾지 못했습니다.` };
}
