// @ts-check
// 문장 조립 도우미. 완결된 문장 뒤에 다른 문장을 붙일 때 띄어쓰기가 빠지지 않게 한다.

/**
 * 문장들을 한 칸 띄어 잇는다. 빈 값은 건너뛰고, 각 조각의 앞뒤 공백은 정리한다.
 * @param {...(string|null|undefined|false)} parts
 */
export function joinSentences(...parts) {
  return parts.filter(p => typeof p === 'string' && p.trim()).map(p => /** @type {string} */ (p).trim()).join(' ');
}

/**
 * 마침표·물음표·느낌표·닫는 괄호 뒤에 글자가 바로 붙은 곳(「…합니다.벤처…」)을 찾는다. 회귀 검사용.
 * 숫자 사이 마침표(1.5, 2025.1.1.)는 문장 경계가 아니므로 대상에서 뺀다.
 * @param {string} s @returns {string[]} 붙은 부분 앞뒤 일부
 */
export function missingSpaces(s) {
  /** @type {string[]} */
  const hits = [];
  const re = /([가-힣)][.!?])([가-힣A-Za-z(「])/g;
  let m;
  while ((m = re.exec(s))) hits.push(s.slice(Math.max(0, m.index - 12), m.index + 14));
  return hits;
}
