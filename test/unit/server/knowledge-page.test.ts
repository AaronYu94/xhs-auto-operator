import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { knowledgePage, sourceLocator, knowledgeState, knowledgeTopicLabel } from '../../../src/server/pages/knowledge.ts';
import { conversationContext } from '../../../src/server/pages/conversation-context.ts';
import { KNOWLEDGE_JS } from '../../../src/server/knowledge-assets.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { saveKnowledgeDocument, publishKnowledgeDocument } from '../../../src/skills/operations/dealer-brain/index.ts';
import { SimulationXhsProvider } from '../../../src/providers/xhs/simulation.ts';
import { getConversationMemory, resolveConversationHandoff } from '../../../src/skills/sales/conversation/index.ts';
import { createTestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';
import { seedKnowledgeDemo } from '../../../scripts/knowledge-demo-fixture.ts';

it('renders immutable draft details, history/editor, scoped navigation and escaped untrusted source/body', () => {
  const ctx=createTestContext();
  try {
    const fixture=loadDealerFixture(ctx), dealer=dealerIdByKey(fixture,'hz-bmw');
    const attack='</textarea><script>alert("x")</script>';
    const doc=saveKnowledgeDocument(ctx,dealer,{scope:'brand',brand:'BMW',topic:'warranty',title:attack,content:attack,source:attack,source_locator:'javascript:alert(1)'},'test');
    const env={runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
    const render=(id=dealer)=>String(knowledgePage(env,{query:new URLSearchParams({dealer:id,document:doc.id}),params:{},req:{headers:{}}} as unknown as RequestContext).html);
    const html=render();
    assert.ok(html.includes('知识资料')); assert.ok(html.includes('编辑为新版本')); assert.ok(html.includes('审核并发布此版本'));
    assert.ok(html.includes('草稿 · 未参与回复')); assert.ok(html.includes('尚未审核发布')); assert.ok(html.includes('版本历史 · 1'));
    assert.ok(html.includes('&lt;/textarea&gt;&lt;script&gt;')); assert.ok(!html.includes(attack));
    assert.doesNotMatch(html,/href="javascript:/); assert.match(html,/data-knowledge-file/); assert.match(html,/data-knowledge-search/);
    assert.ok(render('missing-dealer').includes('无法打开这份资料'));
    assert.equal(sourceLocator('javascript:alert(1)'),'javascript:alert(1)');
    assert.equal(sourceLocator('data:text/html,<script>'),'data:text/html,&lt;script&gt;');
    assert.match(sourceLocator('https://example.com/?q="x"'),/rel="noopener noreferrer"/);
  } finally {ctx.db.close();}
});

it('shows current corrected context, sourced history and every non-delivered question as outstanding', async () => {
  const ctx=createTestContext(); ctx.xhs=SimulationXhsProvider.fromFile(ctx.clock);
  try {
    const fixture=await seedKnowledgeDemo(ctx), dealer=fixture.dealers['西湖店'];
    const memory=getConversationMemory(ctx,fixture.conversations.current);
    assert.equal(memory.current.model,'G9');assert.equal(memory.current.home_charging,false);assert.equal(memory.current.budget_max,300000);
    assert.equal(memory.current.model_year,undefined);
    assert.ok(memory.questions.some(q=>q.status==='answered'));assert.ok(memory.questions.some(q=>q.status==='ready'));assert.ok(memory.questions.some(q=>q.status==='deferred'));
    const html=conversationContext(ctx,fixture.conversations.current,dealer,'Asia/Shanghai');
    const remaining=memory.questions.filter(q=>q.status!=='answered').length;
    assert.match(html,new RegExp('待答问题 · '+remaining));
    assert.match(html,/已备答 · 尚未发送/);assert.match(html,/待继续跟进/);assert.match(html,/已答复 · 已确认发送/);
    assert.match(html,/需求变更记录/);assert.match(html,/不能安装家充/);assert.match(html,/查看客户原话/);assert.match(html,/data-handoff-form/);
    assert.ok(html.includes(fixture.documents['G9质保']));
    assert.doesNotMatch(html,/href="javascript:/);
    const attack='<img src=x onerror=alert(1)>';
    resolveConversationHandoff(ctx,fixture.conversations.current,'operator:安全测试',attack);
    const escaped=conversationContext(ctx,fixture.conversations.current,dealer,'Asia/Shanghai');
    assert.ok(!escaped.includes(attack));assert.ok(escaped.includes('&lt;img src=x'));
  } finally {ctx.db.close();}
});

it('imports UTF-8 text safely, keeps the original source text and rejects invalid encoding without overwriting content', async () => {
  const handlers: Record<string,(event: unknown)=>Promise<void>>={};
  runInNewContext(KNOWLEDGE_JS,{document:{addEventListener:(name:string,fn:(event:unknown)=>Promise<void>)=>{handlers[name]=fn;}},TextDecoder});
  const feedback={textContent:''};
  const form={querySelector:()=>feedback,elements:{content:{value:'existing'},source_locator:{value:''}}};
  let bytes=new TextEncoder().encode('# 质保\n保留原文。');
  const input={form,value:'chosen',files:[{name:'资料.md',size:bytes.length,arrayBuffer:async()=>bytes.buffer}]};
  const event={target:{closest:()=>input}};
  await handlers.change(event);assert.equal(form.elements.content.value,'# 质保\n保留原文。');assert.equal(form.elements.source_locator.value,'资料.md');
  bytes=new Uint8Array([0xff,0xfe]);
  await handlers.change(event);assert.equal(form.elements.content.value,'# 质保\n保留原文。');assert.equal(input.value,'');
  input.files[0].name='bad.html'; await handlers.change(event);assert.match(feedback.textContent,/请选择/);
});

it('fixture refuses a non-simulation context before any persistent import', async () => {
  const ctx=createTestContext();
  try {await assert.rejects(seedKnowledgeDemo(ctx),/simulation provider/);assert.equal(ctx.db.table('dealer_groups').count(),0);} finally {ctx.db.close();}
});


it('labels same-day instant windows and local date boundaries consistently with retrieval', () => {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx), dealer = dealerIdByKey(fixture, 'hz-bmw');
  const d = saveKnowledgeDocument(ctx, dealer, { scope: 'brand', brand: 'BMW', topic: 'warranty', title: '已过期时间戳资料', content: '按对应手册核实。', source: '手册', source_locator: 'manual.md', valid_from: '2026-09-12T08:00:00+08:00', valid_until: '2026-09-12T09:00:00+08:00' }, 'test');
  const published = publishKnowledgeDocument(ctx, dealer, d.id, 'reviewer');
  const now = ctx.clock.now();
  assert.equal(knowledgeState(published, now, 'Asia/Shanghai'), '已过期');
  assert.equal(knowledgeState({ ...published, valid_from: '2026-09-12T11:00:00+08:00', valid_until: null }, now, 'Asia/Shanghai'), '未生效');
  assert.equal(knowledgeState({ ...published, valid_from: '2026-09-12', valid_until: '2026-09-12' }, now, 'Asia/Shanghai'), '已发布');
  assert.equal(knowledgeState({ ...published, valid_from: null, valid_until: '2026-09-11' }, now, 'Asia/Shanghai'), '已过期');
  assert.equal(knowledgeState({ ...published, valid_from: '2026-09-13', valid_until: null }, now, 'Asia/Shanghai'), '未生效');
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const html = String(knowledgePage(env, { query: new URLSearchParams({ dealer, status: 'expired' }), params: {}, req: { headers: {} } } as unknown as RequestContext).html);
  assert.match(html, /已过期时间戳资料/);
  for (const [topic, label] of [['storepolicy', '门店政策'], ['businesshours', '营业时间'], ['appointmentprocess', '预约流程']]) assert.equal(knowledgeTopicLabel(topic), label);
  ctx.db.close();
});

it('requires explicit in-page acknowledgement, supports cancel/Escape, and only submits the chosen transition', async () => {
  const handlers: Record<string, (event: any) => Promise<void>> = {};
  const element = () => ({ textContent: '', hidden: false, checked: false, disabled: false, focused: false, attrs: {} as Record<string, string>, focus() { this.focused = true; }, setAttribute(k: string, v: string) { this.attrs[k] = v; }, removeAttribute(k: string) { delete this.attrs[k]; } });
  const controls = Object.fromEntries(['title','description','ack-label','ack','submit','cancel'].map(k => [`[data-confirm-${k}]`, element()]));
  controls['[data-knowledge-feedback]'] = element();
  const panel = { hidden: true, querySelector: (key: string) => controls[key] };
  const publish = { ...element(), dataset: { knowledgeTransition: 'publish', url: '/publish' } };
  const archive = { ...element(), dataset: { knowledgeTransition: 'archive', url: '/archive' } };
  const requests: string[] = []; let reloads = 0;
  runInNewContext(KNOWLEDGE_JS, { document: { addEventListener: (name: string, fn: any) => { handlers[name] = fn; }, querySelector: () => panel }, fetch: async (url: string) => { requests.push(url); return { ok: true, json: async () => ({}) }; }, location: { reload: () => { reloads++; } } });
  const click = (selector: string, target: any) => handlers.click({ target: { closest: (key: string) => key === selector ? target : null } });
  await click('[data-knowledge-transition]', publish);
  assert.equal(panel.hidden, false); assert.equal(controls['[data-confirm-submit]'].disabled, true); assert.equal(controls['[data-confirm-ack]'].focused, true);
  await click('[data-confirm-submit]', controls['[data-confirm-submit]']); assert.equal(requests.length, 0);
  await click('[data-confirm-cancel]', controls['[data-confirm-cancel]']); assert.equal(panel.hidden, true); assert.equal(publish.focused, true); assert.equal(requests.length, 0);
  await click('[data-knowledge-transition]', archive);
  await handlers.keydown({ key: 'Escape', preventDefault() {} }); assert.equal(panel.hidden, true); assert.equal(requests.length, 0);
  await click('[data-knowledge-transition]', publish);
  controls['[data-confirm-ack]'].checked = true;
  await handlers.change({ target: { matches: () => true, checked: true, closest: () => panel } });
  await click('[data-confirm-submit]', controls['[data-confirm-submit]']);
  assert.deepEqual(requests, ['/publish']); assert.equal(reloads, 1);
  // Reload replaces the script and its pending guard, as well as the DOM.
  publish.disabled = false; controls['[data-confirm-cancel]'].disabled = false;
  runInNewContext(KNOWLEDGE_JS, { document: { addEventListener: (name: string, fn: any) => { handlers[name] = fn; }, querySelector: () => panel }, fetch: async (url: string) => { requests.push(url); return { ok: true, json: async () => ({}) }; }, location: { reload: () => { reloads++; } } });
  await click('[data-knowledge-transition]', archive);
  assert.equal(controls['[data-confirm-ack-label]'].hidden, true);
  await click('[data-confirm-submit]', controls['[data-confirm-submit]']);
  assert.deepEqual(requests, ['/publish', '/archive']); assert.equal(reloads, 2);
  assert.doesNotMatch(KNOWLEDGE_JS, /\bconfirm\(/);
});


for (const transition of ['publish','archive']) it(`guards a deferred ${transition} request independently of checkbox and button state, then recovers after failure`, async () => {
  const handlers: Record<string, (event: any) => Promise<void>> = {};
  const element = () => ({ textContent:'', hidden:false, checked:false, disabled:false, focused:false, focus(){this.focused=true;}, setAttribute(){}, removeAttribute(){} });
  const controls = Object.fromEntries(['title','description','ack-label','ack','submit','cancel'].map(k=>[`[data-confirm-${k}]`,element()]));
  controls['[data-knowledge-feedback]']=element();
  const panel={hidden:true,querySelector:(key:string)=>controls[key]};
  const button={...element(),dataset:{knowledgeTransition:transition,url:'/'+transition}};
  let settle!: (result: unknown)=>void; const requests:string[]=[]; let reloads=0;
  runInNewContext(KNOWLEDGE_JS,{document:{addEventListener:(key:string,fn:any)=>{handlers[key]=fn;},querySelector:()=>panel},fetch:(url:string)=>{requests.push(url);return new Promise(resolve=>{settle=resolve;});},location:{reload:()=>{reloads++;}}});
  const click=(selector:string,target:any)=>handlers.click({target:{closest:(key:string)=>key===selector?target:null}});
  const ack=controls['[data-confirm-ack]'],confirm=controls['[data-confirm-submit]'];
  const change=async(checked:boolean)=>{ack.checked=checked;await handlers.change({target:{checked,matches:()=>true,closest:()=>panel}});};
  await click('[data-knowledge-transition]',button);await change(true);
  const pending=click('[data-confirm-submit]',confirm);
  assert.equal(requests.length,1);assert.equal(ack.disabled,true);assert.equal(confirm.disabled,true);
  await change(false);await change(true);
  assert.equal(confirm.disabled,true,'checkbox cannot reopen submit while pending');
  // Even synthetic events that bypass native disabled controls cannot duplicate or close it.
  confirm.disabled=false;
  await click('[data-confirm-submit]',confirm);await click('[data-confirm-cancel]',controls['[data-confirm-cancel]']);
  await handlers.keydown({key:'Escape',preventDefault(){}});await click('[data-knowledge-transition]',button);
  assert.equal(requests.length,1);assert.equal(panel.hidden,false);
  await change(false);
  settle({ok:false,json:async()=>({error:{message:'未完成，请重试'}})});await pending;
  assert.equal(ack.disabled,false);assert.equal(button.disabled,false);assert.equal(controls['[data-confirm-cancel]'].disabled,false);
  assert.equal(confirm.disabled,transition==='publish','failure restores acknowledgement-dependent state');
  assert.match(controls['[data-knowledge-feedback]'].textContent,/未完成/);assert.equal(reloads,0);
  if(transition==='publish'){await click('[data-confirm-submit]',confirm);assert.equal(requests.length,1);}
  await change(true);
  const retry=click('[data-confirm-submit]',confirm);assert.equal(requests.length,2);
  await click('[data-confirm-submit]',confirm);assert.equal(requests.length,2);
  settle({ok:true,json:async()=>({})});await retry;assert.equal(reloads,1);
});
