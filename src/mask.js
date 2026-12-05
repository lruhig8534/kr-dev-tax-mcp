// @ts-check
// 상담 전송 전에만 쓴다. 자유 입력 글 속 주민등록번호·사업자등록번호·이메일·생년월일·전화번호를 가린다.
// 연락처 칸(contact)은 회신용이라 가리지 않는다. 번호 패턴에는 앞뒤 숫자 경계를 두어 금액·계좌번호 같은 긴 숫자열의 일부를 가리지 않는다.
// 한계: 숫자만 이어진 값이 한국 전화번호 모양(예: 03112345678)이면 계좌번호라도 전화번호로 가린다. 하이픈 없는 사업자등록번호와 국제화 도메인 이메일은 가리지 않는다.

const MASK_CH = '*xX●○•';
const MASKED = `[${MASK_CH}]`;
// 주민등록번호: 13자리(가운데 하이픈과 그 앞뒤 공백, 또는 공백 한 칸 허용), 뒤를 가린 형태(900102-1******, 900102-*******, 9001021******, 가림 문자 * x X ● ○ •)
const RRN = /(?<!\d)\d{6}(?:\s*-\s*|\s?)[1-8]\d{6}(?!\d)/g;
const RRN_HIDDEN = new RegExp(`(?<![\\d-])\\d{6}\\s*-?\\s*[1-8${MASK_CH}]${MASKED}{6}(?![\\d${MASK_CH}])`, 'g');
const BRN = /(?<![\d-])\d{3}-\d{2}-\d{5}(?![\d-])/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// 날짜(4자리 연도, 숫자 구분자 또는 「년 월 일」)
const DATE = String.raw`\d{4}\s*(?:[-./]|년)\s*\d{1,2}\s*(?:[-./]|월)\s*\d{1,2}\s*일?`;
const BIRTH_VALUE = String.raw`(?:${DATE}|\d{6}|\d{8})(?!\d)`;
// 생년월일: 「생년월일·생일·출생」 문맥 뒤의 날짜(괄호 [ ] ( ) 「 」로 감싼 경우 포함), 「주민번호 앞자리」 문맥 뒤의 6자리, 「…생」으로 끝나는 날짜, YYMMDD-성별 한 자리
const BIRTH_CONTEXT = new RegExp(String.raw`(생년월일|생일|출생일?|태어난\s*날|birth\s*date|birthday|DOB)(\s*(?:은|는|이|:|：|=)?\s*)(?:\[\s*${BIRTH_VALUE}\s*\]|\(\s*${BIRTH_VALUE}\s*\)|「\s*${BIRTH_VALUE}\s*」|${BIRTH_VALUE})`, 'gi');
const RRN_FRONT = /(주민(?:등록)?\s*번호\s*앞\s*(?:자리|6\s*자리)?\s*(?:은|는|:)?\s*)\d{6}(?!\d)/g;
const BIRTH_SUFFIX = new RegExp(String.raw`(?<!\d)${DATE}(?=\s*생(?:입니다|이에요|이고|이며|이라|[,.\s)]|$)|\s*출생)`, 'g');
const YYMMDD_GENDER = /(?<![\d-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-[1-8](?![\d-])/g;
// 전화번호: 휴대전화(010 등), 지역번호(02, 031~064, 괄호 표기 포함), 인터넷전화(070), 080·050X, 국가번호 +82·(+82)(뒤 (0) 표기 허용), 대표번호(15XX·16XX·18XX-XXXX). 구분자 위치의 연속 공백 허용
const SEP = String.raw`(?:\s*[.-]\s*|\s+)?`;
const PHONE = new RegExp(String.raw`(?<![\d.+-])(?:(?:\(\+82\)\s*(?:\(0\)\s*)?|\+82[\s-]*(?:\(0\)\s*)?|\(0|0)(?:1[016789]|2|[3-6][1-5]|70|80|50[2-8])(?:\)\s*|\s*[.-]\s*|\s+)?\d{3,4}${SEP}\d{4}|1[5-9]\d{2}-\d{4})(?![\d-])`, 'g');

/** @param {string} s */
export const mask = s => s
  .replace(RRN, '[주민등록번호 가림]')
  .replace(RRN_HIDDEN, '[주민등록번호 가림]')
  .replace(BRN, '[사업자등록번호 가림]')
  .replace(EMAIL, '[이메일 가림]')
  .replace(BIRTH_CONTEXT, '$1$2[생년월일 가림]')
  .replace(RRN_FRONT, '$1[생년월일 가림]')
  .replace(BIRTH_SUFFIX, '[생년월일 가림]')
  .replace(YYMMDD_GENDER, '[생년월일 가림]')
  .replace(PHONE, '[전화번호 가림]');
