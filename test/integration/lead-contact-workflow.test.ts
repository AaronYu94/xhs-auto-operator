import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createTestContext } from '../helpers/context.ts';
import { accountIdByPlatformId, dealerIdByKey, loadDealerFixture, seedLead, seedAssignment } from '../helpers/fixtures.ts';
import { contactVersion, updateLeadContact } from '../../src/skills/operations/crm/contact.ts';
import { processInboundMessage } from '../../src/skills/sales/conversation/index.ts';
import { evaluateQualification } from '../../src/skills/sales/qualification/index.ts';
import { leadInbox } from '../../src/server/api/leads.ts';

function setup() {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const dealer = dealerIdByKey(fixture, 'hz-bmw');
  const account = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
  const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'fictional-contact', stage: 'APPOINTMENT' });
  seedAssignment(ctx, { lead_id: lead.id, account_id: account });
  const inbound = (content: string, id: string) => processInboundMessage(ctx, { account_id: account, platform_user_id: lead.platform_user_id, content, provider_message_id: id, source: 'manual' });
  const edit = (patch: { phone?: string | null; wechat?: string | null }) => {
    const current = ctx.db.table('leads').require(lead.id);
    return updateLeadContact(ctx, lead.id, patch, {dealer_id:dealer, actor:'operator:test', reason:'核对客户原话后更正', source:'operator', expected_updated_at:current.updated_at, expected_contact_version:contactVersion(current)});
  };
  return {ctx, dealer, account, lead, inbound, edit};
}

it('preserves per-field source across later WeChat, appointment stage, and duplicate inbound', async () => {
  const s = setup();
  const first = await s.inbound('我的手机13800138000，微信同号', 'phone-1');
  assert.equal(first.lead.contact.phone, '13800138000');
  assert.equal(first.lead.contact.wechat, '13800138000');
  assert.equal(first.lead.stage, 'APPOINTMENT');
  const second = await s.inbound('微信 contact_abc', 'wx-2');
  assert.equal(second.lead.contact.provenance?.phone?.reference, first.message.id);
  assert.equal(second.lead.contact.provenance?.wechat?.reference, second.message.id);
  const events = s.ctx.db.table('audit_events').count();
  const duplicate = await s.inbound('微信 contact_abc', 'wx-2');
  assert.ok(duplicate.duplicate);
  assert.equal(s.ctx.db.table('audit_events').count(), events);
  assert.equal(second.reply_draft?.status, 'draft');
});

it('clear is explicit, retains stage/history, defeats stale slots and rejects same-clock stale edits atomically', async () => {
  const s = setup();
  await s.inbound('我的手机13800138000', 'phone-1');
  const original = s.ctx.db.table('leads').require(s.lead.id);
  const token = contactVersion(original);
  const edited = s.edit({phone:null, wechat:'contact_abc'});
  assert.equal(edited.updated_at, original.updated_at, 'fixed clock makes timestamp alone insufficient');
  assert.notEqual(contactVersion(edited), token);
  assert.equal(edited.contact.phone, undefined);
  assert.equal(edited.stage, 'APPOINTMENT');
  const events = s.ctx.db.table('audit_events').count();
  assert.throws(() => updateLeadContact(s.ctx, s.lead.id, {phone:'13900139000'}, {dealer_id:s.dealer,actor:'operator:stale',reason:'旧页面',source:'operator',expected_updated_at:original.updated_at,expected_contact_version:token}), /联系方式已被更新/);
  assert.equal(s.ctx.db.table('audit_events').count(), events);
  s.edit({wechat:null});
  assert.equal(evaluateQualification(s.ctx, s.ctx.db.table('leads').require(s.lead.id)).met.includes('contact'), false);
  const replay = await s.inbound('还是手机号13800138000', 'old-number-again');
  assert.equal(replay.lead.contact.phone, undefined, 'cleared incorrect value cannot be silently restored');
  assert.equal(replay.lead.stage, 'APPOINTMENT');
  const audit = s.ctx.db.table('audit_events').findMany({entity_id:s.lead.id, action:'lead.contact_updated'});
  assert.ok(audit.some(e => JSON.stringify(e.details).includes('before_provenance')));
});

it('filters actual contact before pagination and counts independently of appointment stage', async () => {
  const s = setup();
  s.edit({wechat:'contact_abc'});
  seedLead(s.ctx, {dealer_id:s.dealer, platform_user_id:'fictional-none',stage:'CONTACT_ACQUIRED'});
  const query = {dealer_id:s.dealer,filters:{dealer_id:s.dealer},limit:1,offset:0};
  const counts = {total:0};
  const rows = leadInbox(s.ctx,{...query,contact:'any'},counts);
  assert.equal(counts.total,1);
  assert.equal(rows[0]?.lead_id,s.lead.id);
  assert.ok(rows[0]?.has_wechat);
  assert.equal(rows[0]?.has_phone,false);
  assert.equal(leadInbox(s.ctx,{...query,contact:'phone'}).length,0);
  assert.equal(leadInbox(s.ctx,{...query,contact:'none'},counts).length,1);
  assert.equal(counts.total,1);
});

it('rejects foreign dealer, cross-lead source message and accidental empty values without mutation', async () => {
  const s = setup();
  const received = await s.inbound('微信 contact_abc', 'wx-only');
  const other = seedLead(s.ctx,{dealer_id:s.dealer,platform_user_id:'fictional-other'});
  const events = s.ctx.db.table('audit_events').count();
  assert.throws(() => updateLeadContact(s.ctx,s.lead.id,{phone:'13800138000'}, {dealer_id:'foreign-dealer',actor:'operator:test',reason:'核对',source:'operator'}));
  assert.throws(() => updateLeadContact(s.ctx,other.id,{phone:'13800138000'}, {dealer_id:s.dealer,actor:'operator:test',reason:'核对',source:'conversation',reference:received.message.id}), /来源消息不属于/);
  assert.throws(() => s.edit({phone:''}), /有效的手机号码/);
  assert.equal(s.ctx.db.table('audit_events').count(),events);
  const current = s.ctx.db.table('leads').require(s.lead.id);
  s.edit({wechat:current.contact.wechat});
  assert.equal(s.ctx.db.table('audit_events').count(),events,'no-op never invents a provenance event');
});

it('keeps ambiguous contact corrections as evidence for human review without choosing the first number', async () => {
  const s = setup();
  s.edit({phone:'13700137000'});
  const result = await s.inbound('不是13800138000，改成13900139000', 'ambiguous-correction');
  assert.equal(result.lead.contact.phone, '13700137000');
  assert.ok(result.conversation.needs_human);
  assert.equal(result.reply_draft, null);
  assert.match(result.message.content, /13900139000/);
});

it('contact HTTP route scopes dealer, requires explicit revision, and preserves errors without partial writes', async () => {
  const { createRuntime } = await import('../../src/app/bootstrap.ts');
  const { loadConfig } = await import('../../src/app/config.ts');
  const { startServer } = await import('../../src/server/app.ts');
  const runtime = await createRuntime(loadConfig({APP_ENV:'test',DATABASE_PATH:':memory:',SCHEDULER_ENABLED:'false',LOG_LEVEL:'silent'}));
  const fixture = loadDealerFixture(runtime.ctx);
  const dealer = dealerIdByKey(fixture,'hz-bmw');
  const lead = seedLead(runtime.ctx,{dealer_id:dealer,platform_user_id:'fictional-http',stage:'APPOINTMENT'});
  const foreign = runtime.ctx.db.table('dealers').findMany().find(row => row.id !== dealer)!;
  const server = await startServer(runtime,{host:'127.0.0.1',port:0});
  try {
    const headers = {'content-type':'application/json','x-console-request':'1'};
    const body = {wechat:'contact_abc',reason:'电话核对后补录',expected_updated_at:lead.updated_at,expected_contact_version:contactVersion(lead)};
    const patch = (dealerId: string, payload: unknown) => fetch(`${server.url}/api/leads/${lead.id}/contact?dealer=${dealerId}`,{method:'PATCH',headers,body:JSON.stringify(payload)});
    assert.equal((await patch(foreign.id,body)).status,404);
    assert.equal((await patch(dealer,{...body,expected_contact_version:undefined})).status,422);
    assert.equal((await patch(dealer,body)).status,200);
    assert.equal((await patch(dealer,{...body,phone:'13800138000'})).status,409);
    const updated = runtime.ctx.db.table('leads').require(lead.id);
    assert.equal(updated.contact.wechat,'contact_abc');
    assert.equal(updated.contact.phone,undefined);
    const page = await fetch(`${server.url}/leads/${lead.id}?dealer=${dealer}`);
    const html = await page.text();
    assert.match(html,/data-contact-form/);
    assert.match(html,/人工补录或更正/);
    const list = await fetch(`${server.url}/leads?dealer=${dealer}&contact=any`);
    const listHtml = await list.text();
    assert.match(listHtml,/已获微信/);
    assert.doesNotMatch(listHtml,/contact_abc/,'list does not expose full WeChat');
    assert.equal((await fetch(`${server.url}/api/leads?dealer=${dealer}&contact=unknown`)).status,422);
  } finally { await server.close(); await runtime.close(); }
});

it('contact/audit/stage transaction rolls back together when auditing fails', () => {
  const s = setup();
  const before = s.ctx.db.table('leads').require(s.lead.id);
  const original = s.ctx.audit.event;
  s.ctx.audit.event = () => { throw new Error('audit unavailable'); };
  try { assert.throws(() => s.edit({phone:'13800138000'}), /audit unavailable/); }
  finally { s.ctx.audit.event = original; }
  assert.deepEqual(s.ctx.db.table('leads').require(s.lead.id),before);
});

it('reviews distinct formatted phones using the same normalization as extraction', async () => {
  for (const content of ['我的手机138 0013 8000，另一个139 0013 9000', '我的手机138-0013-8000，另一个139-0013-9000', '我的手机138 0013 8000，另一个13900139000']) {
    const s = setup();
    s.edit({phone:'13700137000'});
    const result = await s.inbound(content, 'formatted-ambiguous');
    assert.equal(result.lead.contact.phone, '13700137000');
    assert.ok(result.conversation.needs_human);
    assert.equal(result.reply_draft, null);
    assert.match(result.message.content, /另一个/);
  }
});

it('acquires one formatted phone used for both phone and WeChat without a false ambiguity handoff', async () => {
  for (const content of ['我的手机138 0013 8000，微信同号', '我的手机138-0013-8000，微信13800138000']) {
    const s = setup();
    const result = await s.inbound(content, 'formatted-same');
    assert.equal(result.lead.contact.phone, '13800138000');
    assert.equal(result.lead.contact.wechat, '13800138000');
    assert.equal(result.conversation.needs_human, false);
    assert.equal(result.lead.stage, 'APPOINTMENT');
  }
});
