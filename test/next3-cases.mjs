import {TREE} from '../src/interview/index.js';
import {evaluate,plan} from '../src/interview/flow.js';
import {runEngines} from '../src/interview/engines.js';
import {buildReport} from '../src/interview/report.js';
import {ictx,runPath,PATHS} from './interview-helpers.mjs';
const base={G1:{situation:'run_corp'},G2:{origin:'new'},G3:{start_date:'2026-03-02'},G4:{sido:'서울',sigungu:'강남구'},A1:{age:42},A2:{industry:'software_dev_supply'},A3:{largest_shareholder:'yes'},A5:{revenue_y1:null,revenue_y2:null}};
const D={G1:{situation:'run_corp'},G5:{revenue_types:['domestic_b2b']},C2:{outsourcing_types:['overseas_individual']},C3:{rnd:'no',stock_option:'no'}};
const PG={...D,G5:{revenue_types:['overseas_b2c_web_stripe']},C2:{outsourcing_types:['none']}};
export const CASES={
V1:['reduction',{...base,A6:{venture_status:'planning'}}],
V2:['reduction',{...base,G1:{situation:'run_ind'},G3:{start_date:'2026-05-01'},G4:{sido:'부산',sigungu:'해운대구'},A1:{age:29},A3:{co_business:'solo'}}],
V3:['reduction',{...base,G3:{start_date:'2023-01-07'},A1:{age:45},A6:{venture_status:'confirmed',venture_date:'2025-11-12'}}],
V4:['reduction',{...base,G3:{start_date:'2023-06-01'},A6:{venture_status:'planning'}}],
V5:['reduction',{...base,G1:{situation:'ind_to_corp'},G3:{start_date:'2025-09-01'},G4:{sido:'경기도',sigungu:'성남시'},A1:{age:38},A1a:{military_months:0},A3:{co_business:'solo'},A6:{venture_status:'unknown'}}],
V6:['reduction',{...base,G2:{origin:'reopened'}}],
W1:['devtax',{...D,C2b:{ovs_place:'in_korea',ovs_deliverable:'custom_work'},C2c:{ovs_country:'베트남'}}],
W2:['devtax',{...D,G1:{situation:'run_ind'},C2b:{ovs_place:'abroad_only',ovs_deliverable:'custom_work'},C2c:{ovs_country:'미국'}}],
W3:['devtax',{...D,C2b:{ovs_place:'abroad_only',ovs_deliverable:'existing_ip'},C2c:{ovs_country:null}}],
W4:['devtax',{...D,C2b:{ovs_place:'unknown',ovs_deliverable:'unknown'}}],
W5:['devtax',{...PATHS.p3,C1b:{service_category:'software_dev'},C2:{outsourcing_types:['overseas_individual','kr_individual_freelancer']},C2b:{ovs_place:'abroad_only',ovs_deliverable:'custom_work'},C2c:{ovs_country:'미국'},C3:{rnd:'yes',stock_option:'planning'},A6:{venture_status:'planning'}}],
P1:['devtax',{...PG,C1c:{pg_currency:'krw',pg_payer:'foreign_consumer'}}],
P2:['devtax',{...PG,G5:{revenue_types:['overseas_b2b_direct']},C1:{b2b_collection:'overseas_pg_settlement',customer_kr_pe:'no'},C1b:{service_category:'software_dev'},C1c:{pg_currency:'fx_account',pg_payer:'foreign_business'}}],
P3:['devtax',{...PG,G5:{revenue_types:['domestic_b2c_appstore','overseas_b2c_appstore']}}],
P4:['devtax',{...PG,C1c:{pg_currency:'unknown',pg_payer:'unknown'}}],
P5:['devtax',{...PG,C1c:{pg_currency:'held_abroad',pg_payer:'mixed'}}]
};
export function caseReport(id){const [m,a]=CASES[id];if(id==='W5')return runPath(a,m).report;const state={m,a,k:[],p:{}};const ev=evaluate(TREE,state,ictx);state.k=ev.visible.filter(x=>x.answered).map(x=>x.id);const p=plan(TREE,state,ictx),e=runEngines(TREE,state,p,ictx);return buildReport(TREE,state,p,e,ictx);}
