// @ts-check
// 3번 도구 check_dev_tax_issues: 개발자 사업의 부가가치세·원천징수·연구개발·스톡옵션 체크리스트.
import { schema, validate } from '../schema.js';
import { val } from '../rules.js';
import { won } from '../dates.js';
import { buildOutput, buildError } from '../output.js';
import { joinSentences } from '../text.js';
import { loadTree } from '../interview/flow.js';

const yn = { type: 'string', enum: ['yes', 'no', 'unknown'] };
const REVENUE = ['domestic_b2c_appstore', 'overseas_b2c_appstore', 'overseas_b2b_direct', 'overseas_b2c_web_stripe', 'domestic_b2b', 'domestic_b2c_direct', 'consulting_education'];
/** 코드에 두지 않는 체크리스트 항목 문구(트리 데이터 devtax_items) */
const EXTRA_ITEMS = loadTree().devtax_items;
const COLLECT = ['fx_bank_krw', 'overseas_pg_settlement', 'appstore_payout', 'other'];
const OUTSRC = ['kr_individual_freelancer', 'overseas_individual', 'kr_corporation', 'none'];
const SERVICE = ['software_dev', 'programming', 'system_integration', 'data_processing_hosting', 'portal_intermediation', 'other_info_service', 'other'];

export const devtaxSchema = schema({
  entity_type: { type: 'string', enum: ['individual', 'corporation', 'not_yet'], description: '사업 형태(not_yet은 사업자등록 전)' },
  revenue_types: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', enum: REVENUE }, description: '매출 유형(복수 선택)' },
  collection_methods: { type: 'array', maxItems: 10, items: { type: 'string', enum: COLLECT }, description: '수금 방식' },
  customer_has_kr_pe: { ...yn, description: '해외 고객의 국내사업장 여부' },
  service_category: { type: 'string', enum: SERVICE, description: '해외에 공급하는 용역의 종류' },
  outsourcing_types: { type: 'array', maxItems: 10, items: { type: 'string', enum: OUTSRC }, description: '외주 지급 유형' },
  has_rnd_team: { type: 'string', enum: ['yes', 'no', 'planning'], description: '연구 조직 여부' },
  is_sme: { ...yn, description: '중소기업 여부' },
  stock_option_plan: { type: 'string', enum: ['yes', 'no', 'planning'], description: '스톡옵션 부여 계획' },
  overseas_outsource_place: { type:'string', enum:['abroad_only','in_korea','unknown'] },
  overseas_outsource_nature: { type:'string', enum:['custom_work','existing_ip','mixed','unknown'] },
  overseas_outsource_country: { type:'string', maxLength:40 },
  pg_currency: { type:'string', enum:['krw','fx_account','fx_sold','held_abroad','unknown'] },
  pg_payer: { type:'string', enum:['foreign_business','foreign_consumer','mixed','unknown'] },
  is_venture: { ...yn, description: '벤처기업 확인 여부' }
}, ['entity_type', 'revenue_types']);

const SW_CATEGORIES = ['software_dev', 'programming', 'system_integration', 'data_processing_hosting', 'portal_intermediation', 'other_info_service'];

/**
 * @param {any} args
 * @param {{rules:any, now?:Date, consultEnabled?:boolean}} ctx
 */
export function checkDevTaxIssues(args, ctx, { allowEmptyRevenue = false } = {}) {
  const { rules } = ctx;
  const TOOL = 'check_dev_tax_issues';
  const errors = validate(args, allowEmptyRevenue ? { ...devtaxSchema, properties: { ...devtaxSchema.properties, revenue_types: { ...devtaxSchema.properties.revenue_types, minItems: 0 } } } : devtaxSchema);
  if (errors.length) return buildError(TOOL, rules, errors);

  const rev = [...new Set(/** @type {string[]} */ (args.revenue_types))];
  const col = [...new Set(/** @type {string[]} */ (args.collection_methods || []))];
  let out = [...new Set(/** @type {string[]} */ (args.outsourcing_types || []))];
  const warnings = [], assumptions = [], nextQ = [];
  if (out.includes('none') && out.length > 1) { out = out.filter(x => x !== 'none'); warnings.push('outsourcing_types에서 none과 다른 값이 함께 있어 none을 무시했습니다.'); }
  const notYet = args.entity_type === 'not_yet';
  const kpe = args.customer_has_kr_pe || 'unknown';
  const sme = args.is_sme || 'unknown';

  /** @type {Array<{id:string,title:string,status:string,basis:string[],todo:string,unverified:string[]}>} */
  const items = [];
  const add = (/** @type {any} */ it) => items.push({ ...it, todo: (notYet ? '사업자등록 뒤에 적용: ' : '') + it.todo });
  const bases = new Set();
  const use = (/** @type {string[]} */ ...ids) => ids.forEach(i => bases.add(i));

  if (rev.includes('domestic_b2c_appstore')) {
    use('B-VATA22');
    add({id:'V-1',title:'국내 소비자 대상 앱마켓 판매',status:'해당',basis:["기획재정부 부가가치세제과-388","서면-2024-법규부가-3234","서면-2016-부가-3071[부가가치세과-2724]","부가가치세과-171"],todo:"국내 개발자가 앱마켓에 올린 앱을 국내 이용자가 유료로 내려받는 거래는 용역의 공급으로 부가가치세 과세 대상이며, 국외 앱마켓을 거쳐도 개발자 본인에게 납세의무가 있다는 회신이 있습니다. 공급시기는 앱마켓과의 정산일처럼 공급가액이 확정되는 때로 본 사례도 있습니다. 가격에 세액이 따로 표시되지 않으면 거래금액의 110분의 100을 과세표준(세금을 계산하는 기준 금액)으로 봅니다.",unverified:['거래금액이 소비자 결제 총액을 뜻하는지, 수수료를 뺀 정산액을 뜻하는지 확인하세요.','영수증·세금계산서 발급 방식','앱마켓 수수료의 매입 처리와 대리납부를 상담받으세요.','388의 국외 제공 용역이 현행 제22조의 어느 규정에 해당하는지 확인하세요.']});
  }
  if (rev.includes('overseas_b2c_appstore')) {
    use('B-VATA22');
    add({id:'V-2',title:'해외 소비자 대상 앱마켓 판매',status:'확인 필요',basis:["부가가치세법 제22조(대응 조문 확인 필요)","기획재정부 부가가치세제과-388","부가가치세과-171","서면-2024-부가-2056[부가가치세과-2736]"],todo:"해외 이용자가 앱마켓에서 내려받은 분은 국외에서 제공하는 용역으로 영세율이 적용된다는 회신이 있습니다. 영세율분은 전체 거래금액을 영세율 과세표준으로 봅니다. 앱마켓의 국가별 정산 내역으로 국내분과 해외분을 나눠 보관하세요.",unverified:['거래금액이 소비자 결제 총액을 뜻하는지, 수수료를 뺀 정산액을 뜻하는지 확인하세요.','영수증·세금계산서 발급 방식','앱마켓 수수료의 매입 처리와 대리납부를 상담받으세요.','388의 국외 제공 용역이 현행 제22조의 어느 규정에 해당하는지 확인하세요.']});
  }
  if (rev.includes('overseas_b2b_direct')) {
    use('B-VATA24', 'B-VATD33');
    if (kpe === 'yes') {
      add({ id: 'V-3a', title: '해외 고객에게 국내사업장이 있는 경우', status: '확인 필요', basis: ['부가가치세법 시행령 제33조제2항제2호'],
        todo: '국외 비거주자·외국법인과 직접 계약하고 그 비거주자·외국법인에게서 외국환은행 원화로 받는 경우로 한정된다는 점을 확인하세요.', unverified: ['계약 상대방이 국내사업장인지 본사인지에 따른 차이'] });
    } else {
      const swOk = SW_CATEGORIES.includes(args.service_category || '');
      const fxOk = col.includes('fx_bank_krw');
      const full = kpe === 'no' && swOk && fxOk;
      if (!col.length) nextQ.push('해외 고객에게서 대금을 어떤 방식으로 받으시나요? (외국환은행 원화 입금 등)');
      if (!swOk) nextQ.push('해외에 공급하는 용역이 소프트웨어 개발, 컴퓨터 프로그래밍, 시스템 통합관리, 자료처리·호스팅, 포털·인터넷 정보매개, 기타 정보 서비스 중 무엇인가요?');
      if (kpe === 'unknown') nextQ.push('해외 고객이 국내사업장이 없는 비거주자·외국법인인가요?');
      add({ id: 'V-3', title: '해외 기업과 직접 계약한 개발 용역', status: full ? '해당' : '확인 필요', basis: ['부가가치세법 제24조제1항제3호', '부가가치세법 시행령 제33조제2항제1호바목'],
        todo: full
          ? '국내사업장 없는 외국법인에 소프트웨어 개발업, 컴퓨터 프로그래밍, 시스템 통합관리업, 자료처리, 호스팅, 포털 및 기타 인터넷 정보매개서비스업, 기타 정보 서비스업 용역을 공급하고 대금을 외국환은행에서 원화로 받거나 재정경제부령으로 정하는 방법으로 받으면 영세율입니다. 외국환은행 원화 입금 내역을 모아 두세요.'
          : '영세율은 국내사업장 없는 외국법인에 지정된 정보통신 용역을 공급하고 대금을 외국환은행에서 원화로 받거나 재정경제부령으로 정하는 방법으로 받는 경우에 적용됩니다. 고객의 국내사업장 여부, 용역 종류, 수금 방식 중 확인되지 않은 항목을 확인하세요.',
        unverified: ['재정경제부령으로 정하는 수령 방법의 범위'] });
    }
  }
  if (col.includes('overseas_pg_settlement') || rev.includes('overseas_b2c_web_stripe')) {
    use('B-VATD33','B-VATR22');
    const id = args.pg_currency==='krw'?'V-4k':['fx_account','fx_sold'].includes(args.pg_currency)?'V-4f':args.pg_currency==='held_abroad'?'V-4h':'V-4';
    let todo = {"V-4k":"국세청은 해외 결제대행사·페이팔·핀테크를 거쳐 원화로 받은 대금에 영세율이 적용되지 않는다고 세 차례 회신했습니다. 이 매출은 일반 세율로 신고해야 할 가능성이 높습니다. 외화로 받는 방식으로 바꿀 수 있는지 상담받아 보세요.","V-4f":"외국 고객이 직접 송금한 외화를 매각하거나 외화예금 계좌에 넣으면 영세율 수령 방법에 해당하며, 외화입금증명서가 필요합니다. 다만 결제대행사가 송금한 경우에도 「직접 송금」으로 보는지는 확인되지 않았습니다. 외화입금증명서는 결제대행사 정산 내역과 함께 보관하세요.","V-4h":"국내로 들어오지 않은 대금이 시행규칙 제22조의 수령 방법 중 어디에 해당하는지는 원문으로 확인되지 않았습니다. 국내로 들여오는 방식을 정하기 전에 해당 여부를 확인하세요.","V-4":"원화로 받은 대금에 영세율이 적용되지 않는다는 회신이 있습니다. 외화로 받는 경우에는 수령 방법 요건을 살펴보세요."}[id];
    if(args.pg_payer==='foreign_consumer') todo = joinSentences(todo, '해외 개인 고객이 국외 발급 카드로 결제한 경우에 관한 규정으로 시행규칙 제22조3호(국외 발급 신용카드 결제)가 있습니다. 결제대행사 정산도 이 규정에 해당하는지는 확인되지 않았습니다.');
    if(args.pg_payer==='mixed') todo = joinSentences(todo, '국내 고객 매출은 영세율 대상에서 제외되므로 고객 국가별로 매출을 나눠 기록하세요.');
    add({id,title:'해외 결제대행사 정산 대금',status:id==='V-4k'?'해당':'확인 필요',assessment:id==='V-4k'?'영세율 아님 가능성 높음':'확인 필요',basis:['부가가치세법 시행령 제33조제2항제1호','부가가치세법 시행규칙 제22조',...(id==='V-4k'?['사전-2026-법규부가-0981','서면-2016-법령해석부가-3979[법령해석과-2206]','사전-2020-법령해석부가-0326[법령해석과-1031]']:id==='V-4f'?['부가가치세과-200','부가가치세과-928']:[])],todo,unverified:['결제대행사의 외화 송금이 직접 송금에 해당하는지 검토가 필요합니다(예규 미발견).','결제대행사 정산이 국외 발급 신용카드 결제에 해당하는지 상담받으세요.']});
  }
  if (rev.includes('consulting_education')) {
    // 컨설팅·교육 용역 매출: 이 도구가 조문을 확인하지 않은 유형이라 「확인 필요」로만 안내한다.
    const it = EXTRA_ITEMS.consulting_education;
    add({ id: it.id, title: it.title, status: it.status, basis: [...it.basis], todo: it.todo, unverified: [...it.unverified] });
  }
  if (rev.includes('domestic_b2b')) {
    add({ id: 'V-5', title: '국내 기업 대상 매출', status: '해당', basis: [],
      todo: '국내 사업자에게 공급하는 매출이므로 세금계산서 발급과 부가가치세 신고 대상인지 확인하세요.', unverified: ['세금계산서·신고 근거 조문 확인 필요', '부가가치세 세율 수치와 신고 기한 조문'] });
  }
  if (rev.some(r => ['domestic_b2c_appstore', 'overseas_b2c_appstore', 'overseas_b2c_web_stripe'].includes(r))) {
    use('B-VATA53-2');
    add({ id: 'V-6', title: '소비자 상대 전자적 용역의 국외사업자 지위', status: '해당 없음', basis: ['부가가치세법 제53조의2제1항'],
      todo: '간편사업자등록 의무는 국외사업자에게 부과되므로 국내 개발자는 해당하지 않습니다. 국내 개발자 본인의 매출은 V-1·V-2를 참고하세요. 국외 개발자 앱에 관한 회신(법규과-1003, 기준-2015-법령해석부가-0067[법령해석과-1162])은 이 경우에 그대로 적용되지 않습니다.', unverified: [] });
  }
  if (out.includes('kr_individual_freelancer')) {
    use('B-ITA127', 'B-ITA129');
    add({ id: 'W-1', title: '국내 개인 프리랜서 외주비', status: '해당', basis: ['소득세법 제127조제1항제3호', '소득세법 제129조제1항제3호'],
      todo: `원천징수대상 사업소득을 지급하는 사업자는 지급액의 ${Math.round(val(rules, 'freelancer_withholding_rate') * 100)}%를 원천징수하고 신고·납부하세요. 지급명세와 납부 절차도 함께 챙기세요.`,
      unverified: ['원천징수대상 사업소득 범위(시행령)에 개발 용역이 들어가는지', '지방소득세 0.3%의 근거 조문(실무상 3.3% 표기에 쓰이나 근거 확인 필요)'] });
  }
  if (out.includes('overseas_individual')) {
    use('B-ITA119-6','B-ITA156','B-ITA156-2','B-ITA156-6','B-ITAD179');
    const place = args.overseas_outsource_place || 'unknown', nature = args.overseas_outsource_nature || 'unknown';
    const country = args.overseas_outsource_country || '상대방 거주국';
    const id = nature === 'existing_ip' ? 'W-2c' : nature === 'mixed' || place === 'unknown' || nature === 'unknown' ? 'W-2' : place === 'in_korea' ? 'W-2a' : 'W-2b';
    const todos = {"W-2a":"한국에서 제공한 용역의 대가는 국내원천 인적용역소득(국내에서 발생한 것으로 보는 인적용역소득)이 될 수 있으며, 국내사업장이 없는 비거주자에게 지급하면 지급액의 20%를 원천징수합니다. 조세조약에 따른 면제·제한세율을 적용하려면 지급 전에 상대방에게 신청서와 거주자 증명 서류를 받아야 합니다. 서류를 받지 못하면 20%로 원천징수합니다.","W-2b":"해외에서만 제공한 용역의 대가는 원칙적으로 국내원천 인적용역소득에 해당하지 않는다는 국세청 회신이 있습니다. 다만 전문 지식·특별 기능을 활용한 용역이고 해당 국가와의 조세조약이 국외 용역을 국내 소득으로 보면 3%를 원천징수합니다. {country}와의 조약을 확인하세요.","W-2c":"기존 프로그램·기술·노하우를 쓰는 대가는 국내원천 사용료소득(국내에서 발생한 것으로 보는 사용료소득)이 될 수 있습니다. 이 경우 지급액의 20%를 원천징수하되, 조약 제한세율은 신청서를 받은 경우에만 적용합니다. 상용 프로그램을 개작 없이 사는 경우는 사용료에 해당하지 않는다는 회신(사전-2019-법령해석국조-0561[법령해석과-3013], 외국법인 사안)도 있으므로 계약 내용에 따라 판단해야 합니다.","W-2":"일한 장소와 결과물 권리를 누가 갖는지에 따라 원천징수 여부와 세율이 달라집니다. 계약서와 작업 기록을 갖춰 상담받으세요."};
    const withCountry = /[가-힣]$/.test(country) && (country.charCodeAt(country.length-1)-44032)%28!==0 ? country+'과의' : country+'와의';
    let todo = todos[id].replace('{country}와의', withCountry);
    if (id === 'W-2b') todo = joinSentences(todo, '국내원천소득에 해당하지 않으면 조세조약상 비과세·면제 신청과 지급명세서 제출 대상에서도 제외된다는 회신(사전-2026-법규국조-0935)이 있습니다.');
    if (id === 'W-2c') todo = joinSentences(todo, `${country}과의 조약을 확인하세요.`);
    add({id,title:'해외 개인 외주비',status:id==='W-2a'?'해당':'확인 필요', basis: id==='W-2b'?['소득세법 제119조제6호','소득세법 시행령 제179조제6항','소득세법 제156조제1항제4호','사전-2026-법규국조-0935','서면-2026-국제세원-2130[국제세원담당관-627]','서이46017-10025']:id==='W-2c'?['소득세법 제119조제10호','소득세법 제156조제1항제6호','소득세법 제156조의6','서면-2015-국제세원-22451']:['소득세법 제119조제6호·제10호','소득세법 제156조제1항','소득세법 제156조의2','소득세법 제156조의6'],todo,
    unverified:['비거주자 원천징수세액 납부 기한은 별도로 확인해야 합니다(원문 미조회).','지방소득세(확인 필요)','국외 용역 수입에 부가가치세 대리납부가 필요한지 검토받으세요(부가가치세법 제52조, 원문 미조회).',country+' 조세조약 해당 조문','상대방이 실제로 비거주자인지',...(id==='W-2b'?['개발 용역이 시행령 제179조⑥2호의 용역에 해당하는지 검토받으세요.']:[]),...(id==='W-2'?['해외 개인의 작업 장소','결과물 권리 귀속']:[])]});
  }
  if (out.includes('kr_corporation')) {
    add({ id: 'W-3', title: '국내 법인 외주비', status: '해당 없음', basis: ['이 도구가 확인한 조문에는 근거가 없음'],
      todo: '원천징수 관점에서는 해당 없음으로 보되, 세금계산서를 받는지 확인하세요.', unverified: ['법인에 지급하는 용역 대가의 원천징수 여부 근거 조문'] });
  }
  const rnd = args.has_rnd_team === 'yes' || args.has_rnd_team === 'planning';
  if (rnd) {
    use('B-TLCA10');
    const smeNote = sme === 'yes' ? '' : sme === 'no' ? ' 중소기업이 아니면 공제율이 달라지므로 위 비율을 그대로 쓰지 마세요.' : ' 중소기업 해당 여부를 먼저 확인하세요.';
    add({ id: 'R-1', title: '연구·인력개발비 세액공제', status: '확인 필요', basis: ['조세특례제한법 제10조제1항', '조세특례제한법 제10조제3항'],
      todo: `일반 연구·인력개발비는 중소기업이면 당기 발생액의 ${Math.round(val(rules, 'rnd_general_current_rate_sme') * 100)}%(제10조제1항제3호나목1)) 또는 직전 과세연도 초과분의 ${Math.round(val(rules, 'rnd_general_increment_rate') * 100)}%(제10조제1항제3호가목) 중 선택합니다. 신성장·원천기술 연구개발비는 중소기업 30%에 수입금액 비율 가산(최대 10%)이 있습니다(제10조제1항제1호, 2029-12-31까지 발생분). 다만 해당 과세연도 개시일부터 소급해 4년간 일반 연구·인력개발비가 없거나 직전 과세연도 발생액이 그 4년 연평균보다 적으면 당기분 방식(나목)만 적용됩니다(제10조제1항제3호 단서). 세액공제신청이 필요합니다(제10조제3항).${smeNote}`,
      unverified: ['연구소·전담부서 요건(조특법 시행령 제9조)', '인건비 범위', '신성장·원천기술 해당 여부'] });
    use('B-TLCA127', 'B-TLCA132');
    add({ id: 'R-2', title: '창업감면과 R&D 공제 동시 적용', status: '확인 필요', basis: ['조세특례제한법 제127조제4항·제10항', '조세특례제한법 제132조제1항제3호·제2항제3호'],
      todo: '창업감면(제6조)을 받는 경우에 해당합니다. 제132조제1항제3호와 제2항제3호는 제10조(중소기업이 아닌 자만 해당한다. 이하 이 조에서 같다)를 최저한세 적용 대상으로 열거하므로, 중소기업의 제10조 공제는 법인과 개인 모두 최저한세 적용 대상에서 빠집니다. 한편 제127조제4항 공제 목록 발췌에는 제10조가 보이지 않는다는 점을 확인하되, 실제 중복 적용 해석과 구분경리는 따로 확인해야 합니다.',
      unverified: ['실제 중복 적용 해석', '구분경리 요건'] });
  }
  const opt = args.stock_option_plan === 'yes' || args.stock_option_plan === 'planning';
  if (opt) {
    use('B-TLCA16-2');
    if (args.entity_type === 'individual') {
      add({ id: 'S-1', title: '벤처기업 스톡옵션 행사이익 비과세(해당 없음 가능성)', status: '해당 없음', basis: ['조세특례제한법 제16조의2'],
        todo: '벤처기업 임직원 대상 제도라서 개인사업자에게는 해당하지 않을 가능성이 큽니다. 법인 설립을 고려한다면 설립 구조와 함께 상담으로 확인하세요.', unverified: ['납부특례·과세이연(제16조의3·제16조의4)', '특례 신청절차(시행령)'] });
    } else {
      const v = args.is_venture || 'unknown';
      add({ id: 'S-1', title: '벤처기업 스톡옵션 행사이익 비과세', status: '확인 필요', basis: ['조세특례제한법 제16조의2제1항·제2항'],
        todo: `벤처기업 임직원이 2027-12-31 이전에 부여받은 주식매수선택권을 행사해 얻은 이익 중 연간 ${won(val(rules, 'stock_option_annual_exempt'))}원 이내는 소득세를 과세하지 않고, 벤처기업별 총 누적 비과세 금액은 ${won(val(rules, 'stock_option_total_exempt'))}원을 넘지 못합니다(제16조의2제1항). 벤처기업육성법 제16조의3 또는 코넥스상장기업의 상법 부여분으로 한정됩니다(제16조의2제2항).${v === 'yes' ? '' : v === 'no' ? ' 벤처기업이 아니면 이 비과세를 받을 수 없습니다.' : ' 벤처기업 확인 여부를 먼저 확인하세요.'}`,
        unverified: ['납부특례·과세이연(제16조의3·제16조의4)', '특례 신청절차(시행령)'] });
    }
  }

  // 각 항목의 예규 근거를 공통 basis에도 연결합니다.
  for(const it of items) for(const b of it.basis) { const hit=rules.interpretations.find(x=>x.number===b); if(hit) bases.add('B-INTERP-'+(rules.interpretations.indexOf(hit)+1)); }
  const needs = items.filter(i => i.status === '확인 필요');
  const applies = items.filter(i => i.status === '해당');
  const summary = `${items.length}개 항목 중 확인 필요 ${needs.length}개, 해당 ${applies.length}개입니다.`;
  const consultText = '확인 필요 항목은 실제 계약서와 입금 내역을 보고 판단해야 합니다. 공인회계사 임지훈에게 정밀 검토, 기장, 법인설립 문의를 하실 수 있습니다.';
  const consultBlock = { text: needs.length ? consultText : '확인 필요 항목이 없어도 실제 계약과 증빙에 따라 결과가 달라질 수 있습니다. 정밀 검토, 기장, 법인설립 문의는 상담으로 받습니다.', trigger_id: 'DEV-MCP-DEVTAX' };
  items.push({ id: 'C-1', title: '상담 연결', status: '안내', basis: [], todo: consultBlock.text, unverified: [] });

  const notListed = REVENUE.filter(r => !rev.includes(r));
  const unverified = [...new Set(items.flatMap(i => i.unverified))];
  if (rev.includes('domestic_b2c_direct')) unverified.push('국내 소비자 직접 판매의 부가가치세 처리는 이 체크리스트에 항목이 없어 확인 필요');
  if (rev.includes('domestic_b2c_direct') || rev.includes('domestic_b2b')) warnings.push('국내 매출의 부가가치세 세율 수치와 신고 기한은 이 도구가 확인한 조문에 없어 표시하지 않았습니다.');
  if (notYet) assumptions.push('사업자등록 전이라 각 항목은 사업자등록 뒤에 적용되는 것으로 보았습니다.');
  if (!items.some(i => i.id !== 'C-1')) assumptions.push('입력한 조건에서 이 체크리스트의 해당 항목이 없습니다.');
  warnings.push('이 체크리스트는 금액을 계산하지 않고 항목별 해당 여부와 근거 조문만 안내합니다.');

  return buildOutput({
    tool: TOOL, rules, verdict: needs.length ? 'needs_review' : 'no_review_items', summary,
    result: { items, not_applicable_revenue_types: notListed, consult_block: consultBlock },
    basis: [...bases], inputs: args, assumptions, warnings, unverified, next_questions: nextQ, trigger_id: 'DEV-MCP-DEVTAX', consult_enabled: ctx.consultEnabled, now: ctx.now
  });
}
