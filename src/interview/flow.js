// @ts-check
// 인터뷰 흐름: 질문 트리 로드, 표시 조건 평가, 파생 상태, 질문 예산, 답 정규화·검증, 중간 요약.
import { readFileSync } from 'node:fs';
import { classifyRegion, normalizeSido, REGION_LABELS } from '../calc/region.js';
import { parseDate, iso, addYears, seoulToday } from '../dates.js';

export const TREE_FILE = 'tree-2026-12-02.json';

/** @returns {any} */
export function loadTree(file = TREE_FILE) {
  return JSON.parse(readFileSync(new URL(`../../interview/${file}`, import.meta.url), 'utf8'));
}

/**
 * 간단한 JSON 조건식(eq, in, not, and, or, lte, gte, var).
 * @param {any} e @param {Record<string,any>} v @returns {boolean}
 */
export function cond(e, v) {
  if (e === true || e === undefined || e === null) return true;
  if (e === false) return false;
  if ('var' in e) return !!v[e.var];
  if ('eq' in e) return v[e.eq[0]] === e.eq[1];
  if ('in' in e) return Array.isArray(e.in[1]) && e.in[1].includes(v[e.in[0]]);
  if ('not' in e) return !cond(e.not, v);
  if ('and' in e) return e.and.every((/** @type {any} */ x) => cond(x, v));
  if ('or' in e) return e.or.some((/** @type {any} */ x) => cond(x, v));
  if ('gte' in e) { const x = v[e.gte[0]]; return typeof x === 'number' && x >= e.gte[1]; }
  if ('lte' in e) { const x = v[e.lte[0]]; return typeof x === 'number' && x <= e.lte[1]; }
  throw new Error('알 수 없는 조건식');
}

export const PRE = ['pre_ind', 'pre_corp', 'pre_undecided'];
export const RUN = ['run_ind', 'run_corp', 'ind_to_corp'];
export const CORP_SCENARIO = ['pre_corp', 'run_corp', 'pre_undecided', 'ind_to_corp', 'unknown'];
export const B_SITUATIONS = ['pre_undecided', 'run_ind', 'ind_to_corp', 'unknown'];
export const METRO_SIDO = ['서울특별시', '인천광역시', '경기도'];
export const REAL_SIDO = (/** @type {any} */ s) => typeof s === 'string' && s !== 'undecided' && s !== 'unknown' && !!normalizeSido(s);

/** YYYY-MM 또는 YYYY-MM-DD를 YYYY-MM-DD로. 모르면 null. @param {any} s */
export const startIso = s => (typeof s === 'string' ? (s.length === 7 ? `${s}-01` : s) : null);

/**
 * G4 답만으로 지역 분류(인구감소지역·동 응답 없이).
 * @param {any} rules @param {any} v
 */
export function regionOf(rules, v) {
  if (!REAL_SIDO(v.sido)) return null;
  const sido = /** @type {string} */ (normalizeSido(v.sido));
  const sigungu = sido === '세종특별자치시' ? (v.sigungu || '세종특별자치시') : v.sigungu;
  if (!sigungu) {
    // 서울은 모든 구가 과밀억제권역이고, 수도권 밖 시·도는 시·군·구와 관계없이 수도권 외다(엔진 classifyRegion과 같은 결과).
    if (sido === '서울특별시') return { status: 'ok', sido, sigungu: '', classes: ['OVERCROWDED'], assumptions: [], unverified: [] };
    if (!METRO_SIDO.includes(sido)) return classifyRegion(rules, { sido, sigungu: '', dong: undefined, decline: 'unknown' });
    return { status: 'not_found', sido, sigungu: '', classes: [] };
  }
  return classifyRegion(rules, { sido, sigungu, dong: v.dong || undefined, decline: 'unknown' });
}

/** 순위 없는 선택 집합: 새 배열·boolean과 구형 두 칸을 함께 받는다. */
const SELECTION_TREE = loadTree();
export function selectionValues(q, v) {
  const s = q.selection;
  const values = [...(Array.isArray(v[s.list]) ? v[s.list] : []), ...s.aliases.map(k => v[k]), ...s.options.filter(o => v[s.prefix + '_' + o.value] === true).map(o => o.value)].filter(Boolean);
  const known = [...new Set(values)].filter(x => x !== 'none' && x !== 'unknown');
  return known.length ? known : [...new Set(values)];
}

/**
 * 파생 상태 계산.
 * @param {Record<string,any>} v 지금까지 반영한 답(필드 이름 → 값)과 topic
 * @param {{rules:any}} ctx
 */
export function derive(v, ctx) {
  const d = { ...v };
  // 「개인 운영 중, 법인 생각 없음」은 개인 운영 중과 같게 다루되 개인·법인 비교(B)를 묻지 않는다.
  d.no_corp = v.situation === 'run_ind_stay';
  if (d.no_corp) d.situation = 'run_ind';
  const s = d.situation;
  d.stage = PRE.includes(s) ? 'pre' : RUN.includes(s) ? 'run' : 'unknown';
  d.has_corp_scenario = CORP_SCENARIO.includes(s);
  d.a3_corp_form = d.has_corp_scenario && s !== 'ind_to_corp';
  d.a_excluded = ['reopened', 'expansion', 'own_sole_prop'].includes(v.origin) || ['business', 'assets_gt30'].includes(v.takeover_type);
  const st = startIso(v.start_date);
  d.after_deadline = !!st && st > '2027-12-31';
  d.pre2026 = !!st && st < '2026-01-01';
  d.a_open = !d.a_excluded && !d.after_deadline && v.industry !== 'crypto_trading_brokerage';
  const reg = 'sido' in v ? regionOf(ctx.rules, { sido: v.sido, sigungu: v.sigungu }) : null;
  d.region_overcrowded = !!reg && reg.status === 'ok' && reg.classes.length === 1 && reg.classes[0] === 'OVERCROWDED';
  d.region_unset = v.sido === 'undecided' || v.sido === 'unknown';
  d.region_review = 'sido' in v && (!reg || reg.status !== 'ok');
  /** @type {string|null} */
  let a4 = null;
  if (reg) {
    const sg = String(reg.sigungu || '');
    if (reg.status === 'review' && ((reg.sido === '경기도' && /^남양주/.test(sg)) || (reg.sido === '인천광역시' && sg === '서구'))) a4 = 'dong';
    else if (reg.status === 'ok' && reg.classes.includes('METRO_DECLINE') && !d.pre2026) a4 = 'decline';
  }
  d.a4_type = a4;
  // 남양주시·인천 서구에서 과밀억제권역 밖 동이라고 답했는지(그러면 인구감소지역 여부가 남는다)
  d.dong_noncrowded = false;
  if (a4 === 'dong' && v.dong) {
    const rd = regionOf(ctx.rules, { sido: v.sido, sigungu: v.sigungu, dong: v.dong });
    d.dong_noncrowded = !!rd && rd.status === 'ok' && rd.classes.includes('METRO_DECLINE');
  }
  // 청년 후보 판정(경계는 엔진이 최종 판정)
  // 엔진 judgeYouth와 같은 기준: 15세 미만은 청년 아님, 병역은 72개월까지,
  // 병역 개월이 12의 배수가 아니라 생일에 따라 34세·35세가 갈리면 청년 후보로 본다(엔진이 두 결과를 돌려줌).
  if (!('age' in v)) d.youth_state = undefined;
  else if (v.age === null) d.youth_state = 'non';
  else if (v.age < 15) d.youth_state = 'non';
  else if (v.age <= 34) d.youth_state = 'youth';
  else if (v.age <= 40) {
    if (!('military_months' in v)) d.youth_state = 'pending';
    else {
      const m = Math.min(v.military_months || 0, 72);
      d.youth_state = v.age - Math.ceil(m / 12) <= 34 ? 'youth' : 'non';
    }
  } else d.youth_state = 'non';
  const rev = selectionValues(SELECTION_TREE.questions.G5, v).filter(x => x !== 'none' && x !== 'unknown');
  d.revenue_list = [...new Set(rev)];
  d.has_overseas_b2b = d.revenue_list.includes('overseas_b2b_direct');
  const outs = selectionValues(SELECTION_TREE.questions.C2, v);
  d.outsource_list = [...new Set(outs)];
  d.has_overseas_individual = d.outsource_list.includes('overseas_individual');
  d.has_pg_settlement = d.revenue_list.includes('overseas_b2c_web_stripe') || ['overseas_pg_settlement','both'].includes(v.b2b_collection);
  const now = seoulToday(ctx.now);
  if(st && parseDate(st)) { const dt = addYears(parseDate(st),3); d.venture_deadline = [iso(dt),'2027-12-31'].sort()[0]; d.venture_window_open = now <= d.venture_deadline || (v.venture_status==='confirmed' && startIso(v.venture_date) && startIso(v.venture_date)<=d.venture_deadline); }
  // 지난해 이전에 세운 운영 중 법인은 이미 벤처기업 확인을 받았을 수 있어 묻는다(3차 페르소나 R2: 2025 설립, 2025-09 확인).
  d.corp_prior_year = s === 'run_corp' && !!st && st < `${now.slice(0, 4)}-01-01`;
  const trigger = d.corp_prior_year || (d.youth_state==='non' && (d.region_overcrowded || reg?.classes.includes('METRO_OTHER') || (reg?.classes.includes('METRO_DECLINE') && v.decline_area==='no'))) || (d.has_corp_scenario && ['no','unknown'].includes(v.largest_shareholder)) || ['yes','planning','granted'].includes(v.stock_option) || ['yes','planning'].includes(v.rnd) || s==='ind_to_corp' || d.region_unset;
  d.show_venture = (!d.a_excluded || s==='ind_to_corp') && v.industry!=='crypto_trading_brokerage' && d.venture_window_open!==false && (v.topic==='devtax'?['yes','planning','granted'].includes(v.stock_option):trigger);
  d.has_freelancer = d.outsource_list.includes('kr_individual_freelancer');
  d.b_on = v.topic === 'conversion' || (v.topic === 'all' && B_SITUATIONS.includes(s) && !d.no_corp);
  d.focus = v.topic === 'all' ? (v.focus || 'all') : v.topic;
  return d;
}

/** @param {any} tree @param {string} topic @param {string} qid */
const inTopic = (tree, topic, qid) => {
  const inc = tree.topics[topic]?.include;
  return !inc || inc.includes(qid);
};

/** 질문의 실제 형태(변형 반영) @param {any} q @param {any} d */
export function variantOf(q, d) {
  if (q.variants) {
    const vr = q.variants.find((/** @type {any} */ x) => cond(x.when, d));
    return { priority: vr.priority ?? q.priority, ask: vr.ask, why: vr.why, fields: vr.fields };
  }
  const av = (q.ask_variants || []).find((/** @type {any} */ x) => cond(x.when, d));
  return { priority: q.priority, ask: av ? av.ask : q.ask, why: q.why, fields: q.fields };
}

/**
 * 순서대로 표시 조건을 평가하며 답을 반영한다(표시되지 않는 질문의 답은 쓰지 않는다).
 * @param {any} tree @param {any} state @param {{rules:any}} ctx
 */
export function evaluate(tree, state, ctx) {
  /** @type {Record<string,any>} */
  let v = { topic: state.m };
  /** @type {Array<{id:string, answered:boolean, priority:number, d:any}>} */
  const visible = [];
  for (const id of tree.order) {
    if (!inTopic(tree, state.m, id)) continue;
    const q = tree.questions[id];
    const d = derive(id==='A6' && state.a.A6?.venture_status==='confirmed' ? {...v,...state.a.A6} : v, ctx);
    if (!cond(q.show_if, d)) continue;
    const answered = Object.prototype.hasOwnProperty.call(state.a, id);
    visible.push({ id, answered, priority: variantOf(q, d).priority, d });
    if (answered) v = { ...v, ...state.a[id] };
  }
  return { vars: derive(v, ctx), visible };
}

/**
 * 질문 예산 적용(1.4절): 남은 질문 수가 상한을 넘으면 우선순위 숫자가 큰 것부터 뺀다.
 * @param {any} tree @param {any} state @param {{rules:any}} ctx
 */
export function plan(tree, state, ctx) {
  const ev = evaluate(tree, state, ctx);
  const max = state.m === 'all' ? tree.limits.integrated_max : tree.limits.topic_max;
  const asked = state.k.length;
  const remaining = ev.visible.filter(x => !x.answered);
  const dropped = [];
  // 결론을 바꾸는 질문(limits.protected)은 예산으로 빼지 않는다.
  const prot = new Set(tree.limits.protected || []);
  // 이용자가 G0에서 고른 주제의 모듈 질문은 예산에서 먼저 지킨다(우선순위 숫자를 10 낮춤).
  const FOCUS_MODULE = { reduction: 'A', conversion: 'B', devtax: 'C' };
  const fm = /** @type {any} */ (FOCUS_MODULE)[ev.vars.focus];
  if (fm && state.m === 'all') for (const x of remaining) if (tree.questions[x.id].module === fm) x.priority -= 100;
  while (asked + remaining.length > max) {
    let i = -1;
    remaining.forEach((x, j) => { if (!prot.has(x.id) && (i < 0 || x.priority >= remaining[i].priority)) i = j; });
    if (i < 0) break;
    dropped.push(remaining.splice(i, 1)[0]);
  }
  return { ...ev, max, asked, remaining, dropped, next: remaining[0] || null };
}

/** 필드를 응답용 형식으로 @param {any} f @param {any} d @param {any} tree */
export function presentField(f, d, tree) {
  /** @type {any} */
  const o = { name: f.name, title: f.title };
  if (f.type === 'boolean') {
    Object.assign(o, { type: 'boolean', required: false, description: '해당하면 선택하세요. 복수 선택 가능' });
  } else if (f.type === 'enum') {
    const opts = f.options.filter((/** @type {any} */ x) => cond(x.show_if, d));
    Object.assign(o, { type: 'string', required: !f.optional, enum: opts.map((/** @type {any} */ x) => x.value), labels: opts.map((/** @type {any} */ x) => x.label), unknown_value: f.optional ? opts[0].value : 'unknown' });
  } else if (f.type === 'number' || f.type === 'integer') {
    Object.assign(o, { type: f.type, required: false, description: tree.blank_note });
    if (f.minimum !== undefined) o.minimum = f.minimum;
    if (f.maximum !== undefined) o.maximum = f.maximum;
  } else if (f.type === 'date') {
    Object.assign(o, { type: 'string', format_hint: 'YYYY-MM-DD 또는 YYYY-MM', required: false, description: `YYYY-MM-DD 또는 YYYY-MM. ${tree.blank_note}` });
  } else {
    Object.assign(o, { type: 'string', required: false, maxLength: f.maxLength, description: tree.blank_note });
  }
  return o;
}

/** @param {any} tree @param {string} id @param {any} d */
export function presentQuestion(tree, id, d) {
  const q = tree.questions[id];
  const vr = variantOf(q, d);
  const fields = vr.fields.filter(f => !f.show_if || cond(f.show_if, d)).map((/** @type {any} */ f) => presentField(f, d, tree));
  const choices = fields.filter((/** @type {any} */ f) => f.enum).flatMap((/** @type {any} */ f) => f.enum.map((/** @type {string} */ val, /** @type {number} */ i) => ({ field: f.name, value: val, label: f.labels[i] })));
  return { question_id: id, ask: vr.ask, why: vr.why, fields, choices, raw_fields: vr.fields };
}

const UNKNOWN_WORDS = ['unknown', '잘 모르겠어요', '모름', '모르겠어요'];

/**
 * 답 정규화(형식 검사). 실패하면 { error }.
 * @param {any} tree @param {string} id @param {any} d @param {any} raw
 * @returns {{value: Record<string,any>} | {error: string}}
 */
export function normalizeAnswer(tree, id, d, raw, allowEmpty = false) {
  const { raw_fields } = presentQuestion(tree, id, d);
  const fields = [...raw_fields, ...(tree.questions[id].prefill_fields || [])];
  /** @type {any} */
  let a = raw;
  if (a === null || a === undefined || typeof a !== 'object' || Array.isArray(a)) {
    if (fields.length === 1) a = { [fields[0].name]: a };
    else return { error: `답은 ${fields.map((/** @type {any} */ f) => f.name).join(', ')} 항목을 가진 객체로 보내 주세요.` };
  }
  const selection = tree.questions[id].selection;
  if (selection && a && typeof a === 'object' && !Array.isArray(a)) {
    const allowed = new Set(selection.options.map(o => o.value));
    const aliases = selection.aliases;
    if (a[selection.list] !== undefined && (!Array.isArray(a[selection.list]) || a[selection.list].some(x => !allowed.has(x)))) return { error: '선택 목록의 허용값을 확인해 주세요.' };
    for (const key of aliases) if (a[key] !== undefined && !allowed.has(a[key])) return { error: '기존 선택 항목의 허용값을 확인해 주세요.' };
    const selected = selectionValues(tree.questions[id], a);
    a = { ...a };
    for (const key of [...aliases, selection.list]) delete a[key];
    for (const x of selected) a[selection.prefix + '_' + x] = true;
  }
  const names = fields.map((/** @type {any} */ f) => f.name);
  // 모든 필드가 선택 항목(숫자·날짜·문자열)인 질문은 빈 객체 {}를 「잘 모르겠어요」로 받는다.
  if (fields.every((/** @type {any} */ f) => f.type !== 'enum')) allowEmpty = true;
  const extra = Object.keys(a).filter(k => !names.includes(k));
  if (extra.length) return { error: `이 질문에 없는 항목입니다: ${extra.join(', ')}. 받을 항목: ${names.join(', ')}.` };
  if (!allowEmpty && names.every((/** @type {string} */ n) => a[n] === undefined)) return { error: `답이 비어 있습니다. 받을 항목: ${names.join(', ')}. 모르시면 enum 항목에는 unknown을 보내 주세요.` };
  /** @type {Record<string,any>} */
  const out = {};
  for (const f of fields) {
    let x = a[f.name];
    if (typeof x === 'string') x = x.trim();
    const blank = x === undefined || x === null || x === '' || (typeof x === 'string' && UNKNOWN_WORDS.includes(x.toLowerCase()));
    if (f.type === 'boolean') {
      if (x !== undefined && typeof x !== 'boolean') return { error: `${f.title}: true 또는 false로 보내 주세요.` };
      out[f.name] = x === true;
    } else if (f.type === 'enum') {
      const opts = f.options.filter((/** @type {any} */ o) => cond(o.show_if, d));
      if (blank) { out[f.name] = f.optional ? opts[0].value : 'unknown'; continue; }
      const s = String(x);
      const hit = opts.find((/** @type {any} */ o) => o.value === s || o.value.toLowerCase() === s.toLowerCase() || o.label === s) || (f.name === 'sido' && normalizeSido(s) ? opts.find((/** @type {any} */ o) => o.value === normalizeSido(s)) : null);
      if (!hit) return { error: `${f.title}: 허용값은 ${opts.map((/** @type {any} */ o) => o.value).join(', ')} 입니다.` };
      out[f.name] = hit.value;
    } else if (f.type === 'number' || f.type === 'integer') {
      if (blank) { out[f.name] = null; continue; }
      const n = typeof x === 'number' ? x : Number(String(x).replace(/[,\s원]/g, ''));
      if (!Number.isFinite(n)) return { error: `${f.title}: 숫자로 적어 주세요.` };
      if (f.type === 'integer' && !Number.isInteger(n)) return { error: `${f.title}: 정수로 적어 주세요.` };
      if (f.minimum !== undefined && n < f.minimum) return { error: `${f.title}: ${f.minimum} 이상이어야 합니다.` };
      if (f.maximum !== undefined && n > f.maximum) return { error: `${f.title}: ${f.maximum} 이하여야 합니다.` };
      out[f.name] = n;
    } else if (f.type === 'date') {
      if (blank) { out[f.name] = null; continue; }
      const s = String(x).replace(/[./]/g, '-');
      const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s);
      if (!m) return { error: tree.reask.g3_format };
      const ym = `${m[1]}-${m[2].padStart(2, '0')}`;
      const full = m[3] ? `${ym}-${m[3].padStart(2, '0')}` : `${ym}-01`;
      if (!parseDate(full)) return { error: tree.reask.g3_format };
      out[f.name] = m[3] ? full : ym;
    } else {
      if (blank) { out[f.name] = null; continue; }
      const s = String(x).replace(/\s+/g, ' ');
      if (f.maxLength && s.length > f.maxLength) return { error: `${f.title}: ${f.maxLength}자 이하로 적어 주세요.` };
      out[f.name] = s;
    }
  }
  if(id==='A6') { if(out.venture_status!=='confirmed') out.venture_date=null; else if(!out.venture_date) out.venture_status='unknown'; }
  return { value: out };
}

/**
 * 내용 검증(같은 질문에서 최대 1회 되묻기). 되물을 문구 또는 null.
 * @param {any} tree @param {string} id @param {Record<string,any>} val @param {any} d 이 질문 앞까지의 파생 상태 @param {{rules:any, now:Date}} ctx
 */
export function semanticCheck(tree, id, val, d, ctx) {
  const q = tree.questions[id];
  const R = tree.reask;
  for (const name of q.validate || []) {
    if (name === 'venture_date' && val.venture_date && (startIso(val.venture_date) > seoulToday(ctx.now) || (d.start_date && startIso(val.venture_date)<startIso(d.start_date)))) return '확인받은 날은 창업일 이후부터 오늘까지여야 합니다. 이 기간에 해당하는 날짜로 다시 입력하세요.';
    if (name === 'g3_date' && val.start_date) {
      const s = startIso(val.start_date);
      if (s && d.stage === 'run' && s > seoulToday(ctx.now)) return R.g3_future;
      if (s && s < '2000-01-01') return R.g3_old;
    }
    if (name === 'g4_region' && REAL_SIDO(val.sido)) {
      const sido = normalizeSido(val.sido);
      if (sido === '경기도' || sido === '인천광역시') {
        if (!val.sigungu) return R.g4_sigungu;
        const r = regionOf(ctx.rules, { sido, sigungu: val.sigungu });
        if (r && r.status === 'not_found') return R.g4_not_found;
      } else if (sido === '서울특별시' && val.sigungu) {
        const r = regionOf(ctx.rules, { sido, sigungu: val.sigungu });
        if (r && r.status === 'not_found') return R.g4_not_found;
      }
    }
    if (name === 'amount_scale' && Object.values(val).some(x => typeof x === 'number' && Math.abs(x) > 1e11)) return R.amount_scale;
  }
  return null;
}

/** 선택지 값 → 표시 이름 @param {any} tree @param {string} field @param {any} value */
export function labelOf(tree, field, value) {
  for (const q of Object.values(tree.questions)) if (q.selection && [...q.selection.aliases, q.selection.list].includes(field)) { const o = q.selection.options.find(x => x.value === value); if (o) return o.label; }
  for (const q of Object.values(tree.questions)) {
    const sets = /** @type {any} */ (q).variants ? /** @type {any} */ (q).variants.map((/** @type {any} */ x) => x.fields) : [/** @type {any} */ (q).fields];
    for (const fs of sets) for (const f of fs) if (f.name === field && f.options) {
      const o = f.options.find((/** @type {any} */ x) => x.value === value);
      if (o) return o.label;
    }
  }
  return value === null || value === undefined ? tree.unknown_label : String(value);
}

/** 지역 분류 표시 이름 @param {any} reg */
export function regionLabel(reg) {
  if (!reg) return '아직 정하지 않음';
  if (reg.status !== 'ok') return '확인 필요';
  if (reg.classes.length === 1) return REGION_LABELS[/** @type {keyof typeof REGION_LABELS} */ (reg.classes[0])];
  return '수도권(과밀억제권역 밖, 인구감소지역 여부 확인 필요)';
}

/**
 * 중간 요약(5절). 지역 분류와 창업 제외 여부만 쓰고 비율·금액은 쓰지 않는다.
 * @param {any} tree @param {any} p plan 결과 @param {{rules:any}} ctx
 */
export function midpointText(tree, p, ctx) {
  const v = p.vars, M = tree.midpoint;
  const lines = [];
  const add = (/** @type {string} */ k, /** @type {string} */ t) => lines.push(`${lines.length + 1}. ${M.lines[k]}: ${t}`);
  if ('situation' in v) add('G1', labelOf(tree, 'situation', v.no_corp ? 'run_ind_stay' : v.situation));
  if (v.situation === 'ind_to_corp') add('G2', M.converted_origin);
  else if ('origin' in v) add('G2', labelOf(tree, 'origin', v.origin) + (v.takeover_type ? `, ${labelOf(tree, 'takeover_type', v.takeover_type)}` : ''));
  if ('start_date' in v) add('G3', v.start_date === null ? tree.unknown_label : `${v.start_date}${String(v.start_date).length === 7 ? '(가정: 그 달 1일)' : ''}`);
  if ('sido' in v) {
    const place = REAL_SIDO(v.sido) ? `${normalizeSido(v.sido)}${v.sigungu ? ` ${v.sigungu}` : ''}` : labelOf(tree, 'sido', v.sido);
    add('G4', `${place} → ${REAL_SIDO(v.sido) ? regionLabel(regionOf(ctx.rules, { sido: v.sido, sigungu: v.sigungu })) : '아직 정하지 않음'}`);
  }
  if (v.revenue_list?.length) add('G5', v.revenue_list.map(x => labelOf(tree, 'revenue_main', x)).join(', '));
  if ('age' in v && lines.length < 6) add('A1', v.age === null ? tree.unknown_label : `만 ${v.age}세`);
  // 안내 문장은 남은 질문 기준으로 고른다(이미 답한 질문을 「뒤에서 여쭙겠습니다」로 안내하지 않는다).
  const left = new Set(p.remaining.map((/** @type {any} */ x) => x.id));
  const S = M.signals;
  let signal = null;
  if (v.a_excluded) signal = S.a_excluded;
  else if (v.after_deadline) signal = S.after_deadline;
  else if (v.region_overcrowded && left.has('A1')) signal = S.overcrowded;
  else if (v.region_review || v.region_unset) signal = S.region_review;
  else if (v.has_overseas_b2b && left.has('C1')) signal = S.overseas;
  else if (left.has('A1') && left.has('A2')) signal = S.default;
  else if (!left.has('A1') && left.has('A2')) signal = S.default_industry;
  const mods = [...new Set(p.remaining.map((/** @type {any} */ x) => tree.questions[x.id].module).filter((/** @type {string} */ m) => m !== 'G'))].map(m => tree.module_names[m]);
  const tail = M.tail.replace('{remaining}', String(Math.max(0, p.max - p.asked))).replace('{modules}', mods.length ? mods.join(', ') : '남은 사실');
  return [M.head, ...lines, ...(signal ? [signal] : []), tail, M.fix.replace('{n}', '1')].join('\n');
}
