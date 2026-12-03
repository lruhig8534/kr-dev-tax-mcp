// @ts-check
// 입력 스키마 도우미와 검증기. 기존 커넥터의 schema()·valid() 패턴을 가져와
// 숫자·정수·불리언·중첩 객체·배열 검사를 더했다.

/** @typedef {{type?:string, enum?:any[], minimum?:number, maximum?:number, maxLength?:number, minLength?:number, pattern?:string, description?:string, properties?:Record<string,any>, required?:string[], additionalProperties?:boolean|any, items?:any, maxItems?:number, minItems?:number}} JsonSchema */

/**
 * 최상위 객체 스키마. 알 수 없는 필드는 거부한다(additionalProperties:false).
 * @param {Record<string, JsonSchema>} properties
 * @param {string[]} [required]
 */
export const schema = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false
});

/**
 * 값을 스키마로 검사해 한국어 오류 문구 배열을 돌려준다. 빈 배열이면 통과.
 * @param {any} value
 * @param {JsonSchema} s
 * @param {string} [path]
 * @returns {string[]}
 */
export function validate(value, s, path = '입력') {
  /** @type {string[]} */
  const errors = [];
  const t = s.type;
  if (t === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path}: 객체여야 합니다.`];
    for (const k of s.required || []) {
      if (value[k] === undefined || value[k] === null) errors.push(`${path}.${k}: 필수 항목입니다.`);
    }
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const f = s.properties?.[k];
      if (!f) {
        if (s.additionalProperties === false) errors.push(`${path}.${k}: 알 수 없는 항목입니다.`);
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') errors.push(...validate(v, s.additionalProperties, `${path}.${k}`));
        continue;
      }
      errors.push(...validate(v, f, `${path}.${k}`));
    }
    return errors;
  }
  if (t === 'array') {
    if (!Array.isArray(value)) return [`${path}: 배열이어야 합니다.`];
    if (s.maxItems !== undefined && value.length > s.maxItems) errors.push(`${path}: 항목은 ${s.maxItems}개 이하여야 합니다.`);
    if (s.minItems !== undefined && value.length < s.minItems) errors.push(`${path}: 항목이 ${s.minItems}개 이상 필요합니다.`);
    if (s.items) value.forEach((x, i) => errors.push(...validate(x, s.items, `${path}[${i}]`)));
    return errors;
  }
  if (t === 'string') {
    if (typeof value !== 'string') return [`${path}: 문자열이어야 합니다.`];
    if (s.maxLength !== undefined && value.length > s.maxLength) errors.push(`${path}: ${s.maxLength}자 이하여야 합니다.`);
    if (s.minLength !== undefined && value.length < s.minLength) errors.push(`${path}: ${s.minLength}자 이상이어야 합니다.`);
    if (s.pattern && !new RegExp(s.pattern).test(value)) errors.push(`${path}: 형식이 맞지 않습니다.`);
  } else if (t === 'number' || t === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return [`${path}: 숫자여야 합니다.`];
    if (t === 'integer' && !Number.isInteger(value)) return [`${path}: 정수여야 합니다.`];
    if (s.minimum !== undefined && value < s.minimum) errors.push(`${path}: ${s.minimum} 이상이어야 합니다.`);
    if (s.maximum !== undefined && value > s.maximum) errors.push(`${path}: ${s.maximum} 이하여야 합니다.`);
  } else if (t === 'boolean') {
    if (typeof value !== 'boolean') return [`${path}: true 또는 false여야 합니다.`];
  }
  if (s.enum && !s.enum.includes(value)) errors.push(`${path}: 허용값은 ${s.enum.join(', ')} 입니다.`);
  return errors;
}
