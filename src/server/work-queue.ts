/** Mutually classified human work. Reading this queue never approves, sends or publishes. */
import type { AppContext } from '../app/context.ts';
import { messageQueue } from './message-queue.ts';
export interface WorkCategory { id:string; title:string; description:string; kind:'review'|'action'; count:number; items:WorkItem[]; /** where this work is done: 对话 for anything said to a customer, 内容日历 for notes */ home:string; }
export interface WorkItem { id:string; title:string; status:string; updated_at:string; href:string; account_name:string|null; detail:string|null; }
const definitions = [
  {id:'content',title:'内容审批',description:'图文草稿等待审核，通过后进入发布安排。',kind:'review',from:"posts p",where:"p.dealer_id = ? AND p.status = 'IN_REVIEW'",idcol:'p.id',titlecol:"COALESCE(NULLIF(p.title,''), p.topic)",statuscol:'p.status',timecol:'p.updated_at',target:'p.id',path:'/content/posts/'},
  {id:'handoff',title:'对话接管',description:'需要人工跟进的客户对话。',kind:'action',from:'conversations p JOIN leads l ON l.id=p.lead_id',where:"l.dealer_id = ? AND p.needs_human = 1 AND p.status <> 'closed' AND l.suppressed = 0",idcol:'p.id',titlecol:"COALESCE(NULLIF(l.username,''),'未命名客户')",statuscol:'p.status',timecol:'p.updated_at',target:'p.id',path:'/conversations/'},
  {id:'appointments',title:'预约确认',description:'核对客户意向、时间和门店后确认预约。',kind:'action',from:'appointments p',where:"p.dealer_id = ? AND p.status = 'proposed'",idcol:'p.id',titlecol:"COALESCE((SELECT NULLIF(username,'') FROM leads WHERE id=p.lead_id),'未命名客户')",statuscol:'p.status',timecol:'p.updated_at',target:'p.lead_id',path:'/leads/',anchor:'#appointments'},
  {id:'publish',title:'发布确认与素材',description:'补充发布素材、确认发布，或处理自动核实后仍无法确定的结果。',kind:'action',from:'posts p',where:"p.dealer_id = ? AND p.status = 'READY_TO_PUBLISH' AND (NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.id=(SELECT e2.id FROM audit_events e2 WHERE e2.entity_id=p.id AND e2.action IN ('post.ready_to_publish','post.requeued') ORDER BY e2.created_at DESC,e2.id DESC LIMIT 1) AND json_extract(e.details,'$.outcome_unknown')=1) OR EXISTS (SELECT 1 FROM system_maintenance m WHERE m.key='publish:'||p.id AND m.state='human')) AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.id=(SELECT e2.id FROM audit_events e2 WHERE e2.entity_id=p.id AND e2.action='post.ready_to_publish' ORDER BY e2.created_at DESC,e2.id DESC LIMIT 1) AND json_extract(e.details,'$.capability_status')='REQUIRES_AUTH' AND (SELECT auth_state FROM xhs_accounts WHERE id=p.account_id)<>'authenticated')",idcol:'p.id',titlecol:"COALESCE(NULLIF(p.title,''),p.topic)",statuscol:'p.status',timecol:'p.updated_at',target:'p.id',path:'/content/posts/'},
] as const;
/** Each kind of work has one home. Appointments are confirmed with the customer's lead, so they keep their item links. */
const HOME:Record<string,string>={outreach:'/conversations?filter=review&dealer=',send:'/conversations?filter=ready&dealer=',replies:'/conversations?filter=review&dealer=',handoff:'/conversations?filter=needs_human&dealer=',content:'/content?view=todo&dealer=',publish:'/content?view=todo&dealer=',appointments:'/leads?dealer='};
/** Counts per navigation entry, for the sidebar badges. */
export function navCounts(ctx:AppContext,dealerId:string|null):Record<string,number>{
  if(!dealerId)return {};
  const c=Object.fromEntries(workQueue(ctx,dealerId,false).map(x=>[x.id,x.count]));
  return {conversations:(c.outreach??0)+(c.send??0)+(c.replies??0)+(c.handoff??0)+(c.failed??0)+(c.uncertain??0),content:(c.content??0)+(c.publish??0),leads:c.appointments??0};
}
export function workQueue(ctx:AppContext,dealerId:string,includeItems=true):WorkCategory[]{
  const accounts = new Map(ctx.db.table('xhs_accounts').findMany({dealer_id:dealerId}).map(a=>[a.id,a.nickname]));
  const q='&dealer='+encodeURIComponent(dealerId);
  const messages = messageQueue(ctx,dealerId);
  const handoffs = new Set(ctx.db.all<{lead_id:string;account_id:string}>(
    `SELECT c.lead_id,c.account_id FROM conversations c JOIN leads l ON l.id=c.lead_id
     WHERE l.dealer_id=? AND l.suppressed=0 AND c.needs_human=1 AND c.status<>'closed'`, dealerId,
  ).map(c => `${c.lead_id}:${c.account_id}`));
  const categories: WorkCategory[] = definitions.map(d=>({id:d.id,title:d.title,description:d.description,kind:d.kind,home:HOME[d.id]?.replace('&dealer=',q)??'/workspace?dealer='+encodeURIComponent(dealerId),
    count:Number(ctx.db.get<{n:number}>(`SELECT COUNT(*) AS n FROM ${d.from} WHERE ${d.where}`,dealerId)?.n??0),
    items:includeItems ? ctx.db.all<{id:string;title:string;status:string;updated_at:string;target:string;account_id:string;detail:string|null}>(`SELECT ${d.idcol} AS id, ${d.titlecol} AS title, ${d.statuscol} AS status, ${d.timecol} AS updated_at, ${d.target} AS target, p.account_id AS account_id, ${d.id==='handoff'?'p.handoff_reason':d.id==='publish'?"COALESCE((SELECT detail FROM system_maintenance WHERE key='publish:'||p.id AND state='human'), CASE WHEN json_array_length(p.images)=0 AND p.video IS NULL THEN '需要补充图片或视频素材' ELSE '内容已审核，请确认发布安排' END)":d.id==='appointments'?"trim(COALESCE(p.vehicle_interest,'') || ' · ' || COALESCE(p.time_text,''),' ·')":'NULL'} AS detail FROM ${d.from} WHERE ${d.where} ORDER BY ${d.timecol} ASC, ${d.idcol} ASC LIMIT 200`,dealerId).map(r=>({id:r.id,title:r.title,status:r.status,updated_at:r.updated_at,account_name:accounts.get(r.account_id)??null,detail:r.detail||null,href:d.path+encodeURIComponent(r.target)+'?dealer='+encodeURIComponent(dealerId)+('anchor' in d?d.anchor:'')})):[],
  }));
  for (const [id, bucket, kind] of [['outreach','review','outreach'],['replies','review','reply'],['send','ready',null],['failed','failed',null],['uncertain','needs_human',null]] as const) {
    const rows=messages.filter(m=>m.bucket===bucket && (!kind || m.kind===kind)
      // A handoff owns ordinary exceptions for this customer/account; unknown delivery is a separate reconciliation.
      && !(m.automatic && !m.automatic.reconcile && handoffs.has(`${m.lead_id}:${m.account_id}`)));
    let category=categories.find(c=>c.id===id);
    if (!category) { category={id,title:({outreach:'私信审核',replies:'回复审核',send:'待发送',failed:'发送失败',uncertain:'发送结果与阻断'})[id],description:bucket==='review'?'消息等待人工审核。':bucket==='ready'?'消息已审核，尚未发送。':'消息需要人工核对。',kind:bucket==='review'?'review':'action',home:'/conversations?filter='+bucket+'&dealer='+encodeURIComponent(dealerId),count:0,items:[]}; categories.push(category); }
    if (ctx.automaticMessaging?.enabled && id === 'uncertain') { category.title='客户跟进例外'; category.description='需要核实资料、负责账号或发送结果。'; }
    category.count=rows.length;
    category.items=includeItems ? rows.slice(0,200).map(m=>({id:m.id,title:ctx.db.table('leads').get(m.lead_id)?.username||'未命名客户',status:m.status,updated_at:m.updated_at,account_name:accounts.get(m.account_id)??null,detail:m.automatic?.description ?? null,href:(m.conversation_id ? '/conversations/'+encodeURIComponent(m.conversation_id)+'?dealer=' : '/conversations?dealer=')+encodeURIComponent(dealerId)+'&filter='+bucket+(m.conversation_id ? '' : '&lead='+encodeURIComponent(m.lead_id))})) : [];
  }
  return categories;
}
export function workQueueCount(ctx:AppContext,dealerId:string):number{return workQueue(ctx,dealerId,false).reduce((n,c)=>n+c.count,0);}
