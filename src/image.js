// @ts-check
// 진단서 응답 뒤에 붙이는 대시보드 예시 이미지(가상 데모 회사 화면). 파일·설명 문구는 트리 데이터 report.consult_demo.
// 상담 전송이 켜져 있어 진단서에 대시보드 예시(consult.demo)가 있을 때만 붙이고, KR_DEV_TAX_IMAGES=off면 붙이지 않는다.
import { readFileSync } from 'node:fs';
import { TREE } from './interview/index.js';

/** @type {string|null} */
let cached = null;

/** @param {Record<string,string|undefined>} [env] */
export const imagesEnabled = (env = {}) => String(env.KR_DEV_TAX_IMAGES || 'on').toLowerCase() !== 'off';

/**
 * 도구 결과 content에 덧붙일 블록(설명 텍스트 1개 + 이미지 1개). 붙일 수 없으면 빈 배열.
 * @param {any} out 도구 결과 @param {Record<string,string|undefined>} [env]
 * @returns {Array<{type:'text', text:string} | {type:'image', data:string, mimeType:string}>}
 */
export function reportImageBlocks(out, env = {}) {
  if (!imagesEnabled(env) || !out || out.type !== 'report' || !out.report?.consult?.demo) return [];
  const D = TREE.report.consult_demo;
  try {
    if (cached === null) cached = readFileSync(new URL(`../${D.image_file}`, import.meta.url)).toString('base64');
  } catch {
    return []; // 파일이 없으면 이미지 없이 링크 텍스트(진단서 ⑥)만 남긴다.
  }
  return [
    { type: 'text', text: D.image_caption.replace('{url}', D.url) },
    { type: 'image', data: cached, mimeType: D.image_mime }
  ];
}
