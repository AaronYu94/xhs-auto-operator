/** Local acceptance data. Never uses a real provider or sends a customer message. */
import { pathToFileURL } from 'node:url';
import { dirname, isAbsolute, resolve } from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { addDaysToKey, localDateKey } from '../src/core/time.ts';
import type { AppContext } from '../src/app/context.ts';
import { createAppContext } from '../src/app/context.ts';
import { SimulationXhsProvider } from '../src/providers/xhs/simulation.ts';
import { importDealerBrain, listKnowledgeDocuments, publishKnowledgeDocument, saveKnowledgeDocument, type DealerBrainBundle, type KnowledgeDocumentInput } from '../src/skills/operations/dealer-brain/index.ts';
import { getConversationMemory, markReplySentManually, processInboundMessage } from '../src/skills/sales/conversation/index.ts';

export async function seedKnowledgeDemo(ctx: AppContext) {
  if (ctx.xhs.name !== 'simulation') throw new Error('Knowledge fixture requires the simulation provider');
  if (ctx.db.table('dealer_groups').findOne({ name: '演示 · 知识与会话验收集团' })) throw new Error('Fixture already exists; use a fresh local database to reset it');
  const dealer = (key: string, brand = 'XPENG') => ({ key, name: `演示 · ${key}`, brands: [brand], city: '杭州', province: '浙江', address: '演示地址（不是真实门店）', business_hours: '演示营业时间', phone: null, settings: { max_ai_conversation_turns: 30, timezone: 'Asia/Shanghai' } });
  const persona: DealerBrainBundle['accounts'][number]['persona'] = { persona_name: '演示顾问', bio: '本地验收用', tone: '清晰', voice_rules: ['只引用已核对资料'], target_customers: [], focus_brands: ['XPENG'], focus_models: ['G6','G9'], content_positioning: '演示', content_mix: { buying_guide: 1 }, goals: {}, signature_phrases: [], taboo_topics: [] };
  const bundle: DealerBrainBundle = { group: { key: 'knowledge-demo-group', name: '演示 · 知识与会话验收集团' }, dealers: [dealer('西湖店'),dealer('滨江店'),dealer('异品牌店','BMW')],
    vehicles: ['G6','G9'].map(model => ({ key: model, brand:'XPENG', brand_zh:'小鹏', model, model_zh:model, trim:'长续航', model_year:2026, msrp:300000, specs:{powertrain:'EV'}, highlights:['演示车型资料'], aliases:[model+'长续航'], source:'演示虚构车型目录' })), inventory:[], offers:[], knowledge:[],
    accounts: ['西湖店','滨江店'].map((key, i) => ({ dealer:key, platform_account_id:'knowledge-demo-'+i, nickname:'演示顾问 · '+key, account_type:'salesperson', status:'active', auth_state:'authenticated', city:'杭州', salesperson_name:'演示顾问', outreach_approval_policy:'REVIEW_REQUIRED', daily_outreach_limit:10, daily_publish_limit:1, persona })) };
  const imported = importDealerBrain(ctx, bundle);
  const west = imported.dealer_ids['西湖店'], east = imported.dealer_ids['滨江店'];
  const foreign = importDealerBrain(ctx, { ...bundle, group:{key:'knowledge-demo-foreign',name:'演示 · 外集团'}, dealers:[dealer('外集团店')], accounts:[], vehicles:[] });
  const saved: Record<string,string> = {};
  const today = localDateKey(ctx.clock.now(), 'Asia/Shanghai');
  const doc = (key: string, input: Partial<KnowledgeDocumentInput>, dealerId = west, publish = true) => {
    const d = saveKnowledgeDocument(ctx, dealerId, {scope:'brand',brand:'XPENG',topic:'warranty',title:'演示 · '+key,content:'演示质保以随车保修手册及实际审核为准。',source:'演示资料（虚构，仅供本地验收）',source_locator:'demo-reference.md#'+key, ...input}, 'operator:演示编辑');
    if (publish) publishKnowledgeDocument(ctx, dealerId, d.id, 'operator:演示审核');
    saved[key]=d.id;return d;
  };
  const warranty=doc('G9质保', {model:'G9',valid_from:addDaysToKey(today,-1),valid_until:addDaysToKey(today,30)});
  const revision=saveKnowledgeDocument(ctx,west,{...warranty,document_id:warranty.document_id,expected_version:warranty.version,content:'演示质保须核对随车保修手册与车辆适用范围。'},'operator:演示编辑');
  publishKnowledgeDocument(ctx,west,revision.id,'operator:演示审核');saved['G9质保']=revision.id;
  doc('G6质保冲突甲',{model:'G6',content:'演示质保以随车手册为准。'});
  doc('G6质保冲突乙',{model:'G6',content:'演示质保以另行登记的审核单为准。'});
  doc('G6配置需确认年款',{topic:'configuration',model:'G6',model_year:2026,content:'演示配置请按对应年款车型资料核对。'});
  doc('过期充电说明',{topic:'charging',model:'G9',valid_until:addDaysToKey(today,-1),content:'演示过期充电说明，不应进入答复。'});
  doc('未发布草稿',{topic:'charging',model:'G9',content:'演示草稿不得引用。'},west,false);
  doc('西湖店交付流程甲',{scope:'store',topic:'delivery',content:'演示交付先核对随车材料，再安排验车。'});
  doc('西湖店交付流程乙',{scope:'store',topic:'delivery',content:'演示交付先安排验车，再核对随车材料。'});
  doc('滨江店私有规则',{scope:'store',topic:'store_policy',content:'演示滨江店独有服务规则。'},east);
  doc('外集团不得引用',{model:'G9',content:'外集团演示质保条款。'},foreign.dealer_ids['外集团店']);
  doc('异品牌不得引用',{brand:'BMW',model:'i3',content:'异品牌演示质保条款。'},imported.dealer_ids['异品牌店']);
  let sequence=0;
  const account=imported.account_ids['knowledge-demo-0'];
  const inbound=(user:string,content:string)=>processInboundMessage(ctx,{account_id:account,platform_user_id:'knowledge-demo-'+user,username:'演示客户 · '+user,content,source:'manual',actor:'operator:演示登记',provider_message_id:'knowledge-demo-'+(++sequence)});
  await inbound('多轮更正','我看小鹏G6，2025款长续航，预算20万，家里能装充电桩');
  await inbound('多轮更正','不看G6了，改看小鹏G9，预算改为30万，家里不能装充电桩，平时通勤');
  const answered=await inbound('多轮更正','质保怎么样？充电多久？');
  if(answered.reply_draft) markReplySentManually(ctx,answered.reply_draft.id,'operator:演示人工登记');
  await inbound('多轮更正','G9保修按什么资料？');
  await inbound('多轮更正','我的微信 demo_customer');
  const current=await inbound('多轮更正','G9质保怎么规定？停车方便吗？');
  const conflict=await inbound('冲突待核对','小鹏G6质保怎么样？');
  const clarify=await inbound('适用范围待确认','小鹏G6配置怎么样？');
  const missing=await inbound('只有过期资料','小鹏G9充电多久？');
  return { dealers:imported.dealer_ids, foreign:foreign.dealer_ids, documents:saved,
    conversations:{current:current.conversation.id,conflict:conflict.conversation.id,clarify:clarify.conversation.id,missing:missing.conversation.id},
    question_statuses:getConversationMemory(ctx,current.conversation.id).questions.map(q=>q.status),
    accessible_documents:listKnowledgeDocuments(ctx,west).length,
    urls:{knowledge:`/knowledge?dealer=${west}`,shared:`/knowledge?dealer=${east}`,conversation:`/conversations/${current.conversation.id}?dealer=${west}`,conflict:`/conversations/${conflict.conversation.id}?dealer=${west}`,clarify:`/conversations/${clarify.conversation.id}?dealer=${west}`,missing:`/conversations/${missing.conversation.id}?dealer=${west}`} };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path=process.env.DATABASE_PATH;
  if (!['development','test'].includes(process.env.APP_ENV ?? '') || process.env.XHS_PROVIDER !== 'simulation' || process.env.KNOWLEDGE_DEMO_FIXTURE !== '1' || !path || !isAbsolute(path) || !resolve(path).startsWith('/tmp/') || !(realpathSync(dirname(path)) + '/').startsWith(realpathSync('/tmp') + '/') || (existsSync(path) && !realpathSync(path).startsWith(realpathSync('/tmp') + '/'))) throw new Error('Set APP_ENV=development XHS_PROVIDER=simulation KNOWLEDGE_DEMO_FIXTURE=1 DATABASE_PATH=/tmp/<local-demo>.db');
  const ctx=createAppContext({dbPath:path});
  ctx.xhs=SimulationXhsProvider.fromFile(ctx.clock);
  try { console.log(JSON.stringify(await seedKnowledgeDemo(ctx),null,2)); } finally { ctx.db.close(); }
}
