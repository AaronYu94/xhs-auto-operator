import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../../../src/db/database.ts';
import { MIGRATIONS } from '../../../src/db/schema.ts';
import { createAppContext } from '../../../src/app/context.ts';
import { contactVersion, updateLeadContact } from '../../../src/skills/operations/crm/contact.ts';
import { buildReport } from '../../../src/providers/xhs/unavailable.ts';
import type { XhsInboundMessage } from '../../../src/providers/xhs/types.ts';
import { inboxPollHealth } from '../../../src/skills/sales/conversation/inbox-health.ts';
import { pollInbox, processInboundMessage } from '../../../src/skills/sales/conversation/index.ts';
import { createTestContext } from '../../helpers/context.ts';
import { accountIdByPlatformId, loadDealerFixture } from '../../helpers/fixtures.ts';

function setup() {
  const ctx = createTestContext();
  const fixture = loadDealerFixture(ctx);
  const account = accountIdByPlatformId(fixture, 'xhs-hz-sales-wang');
  const other = accountIdByPlatformId(fixture, 'xhs-hz-sales-li');
  for (const id of [account, other]) ctx.db.table('xhs_accounts').update(id, { duties: ['sales'] });
  const since: (string | null)[] = [];
  let inbox: XhsInboundMessage[] = [];
  let sends = 0;
  ctx.xhs.capabilities = async id => buildReport('test', 'simulation', id ?? null, ctx.clock, {
    receive_messages: { status: 'AVAILABLE', reason: 'test' },
  });
  ctx.xhs.listInboundMessages = async (_id, at) => {
    since.push(at);
    return { ok: true, data: inbox.filter(m => !at || m.sent_at > at) };
  };
  ctx.xhs.sendMessage = async () => { sends++; throw new Error('polling must never send'); };
  const message = (id: string, content = '宝马i3现在什么价', sent_at = '2026-09-12T01:00:00.000Z'): XhsInboundMessage => ({
    provider_message_id: id, account_id: account, from_user_id: `user-${id}`, from_nickname: null, content, sent_at,
  });
  return { ctx, account, other, since, message, sendCount: () => sends, setInbox: (rows: XhsInboundMessage[]) => { inbox = rows; } };
}

it('retries a failed earlier inbound after a later success without persisting partial contacts or drafts', async () => {
  const s = setup();
  s.setInbox([s.message('earlier', '我的手机号13800138000'), s.message('later', undefined, '2026-09-12T01:05:00.000Z')]);
  const decision = s.ctx.audit.decision.bind(s.ctx.audit);
  let fail = true;
  s.ctx.audit.decision = input => {
    if (fail && input.decision_type === 'conversation_reply' && input.inputs.content === '我的手机号13800138000') throw new Error('injected late failure');
    return decision(input);
  };
  const first = await pollInbox(s.ctx, s.account);
  assert.equal(first.processed, 1);
  assert.equal(first.status, 'UNAVAILABLE');
  assert.equal(inboxPollHealth(s.ctx, s.account)?.reason, 'ingest_failed');
  assert.match(first.reason, /失败/);
  assert.equal(s.ctx.db.table('leads').findOne({ platform_user_id: 'user-earlier' }), undefined);
  fail = false;
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  assert.deepEqual(s.since, [null, null]);
  const lead = s.ctx.db.table('leads').findOne({ platform_user_id: 'user-earlier' })!;
  assert.equal(lead.contact.phone, '13800138000');
  assert.ok(lead.contact.provenance?.phone?.reference);
  assert.equal(s.ctx.db.table('conversation_messages').count({ direction: 'inbound' }), 2);
});

it('replays a durable overlap without duplicating drafts and catches a late message at the checkpoint timestamp', async () => {
  const s = setup();
  s.setInbox([s.message('one')]);
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  const count = s.ctx.db.table('conversation_messages').count();
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 0);
  assert.equal(s.ctx.db.table('conversation_messages').count(), count);
  assert.equal(s.sendCount(), 0);
  assert.ok(s.since[1] && s.since[1] < '2026-09-12T01:00:00.000Z');
  s.setInbox([s.message('one'), s.message('late')]);
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  assert.equal(s.ctx.db.get<{ at: string }>('SELECT last_message_at AS at FROM inbox_poll_checkpoints WHERE account_id = ?', s.account)?.at, '2026-09-12T01:00:00.000Z');
});

it('scopes provider IDs by account and rejects same-account peer or direction conflicts', async () => {
  const s = setup();
  const input = { account_id: s.account, platform_user_id: 'peer', content: '你好', source: 'provider' as const, provider_message_id: 'shared' };
  const first = await processInboundMessage(s.ctx, input);
  const second = await processInboundMessage(s.ctx, { ...input, account_id: s.other });
  assert.equal(second.duplicate, false);
  assert.notEqual(first.message.id, second.message.id);
  assert.equal((await processInboundMessage(s.ctx, input)).duplicate, true);
  await assert.rejects(processInboundMessage(s.ctx, { ...input, platform_user_id: 'another-peer' }), /conflict/i);
  s.ctx.db.table('conversation_messages').update(first.message.id, { direction: 'outbound' });
  await assert.rejects(processInboundMessage(s.ctx, input), /conflict/i);
});

it('rejects wrong-account inbox data and retains the prior checkpoint', async () => {
  const s = setup();
  s.setInbox([{ ...s.message('wrong'), account_id: s.other }]);
  const result = await pollInbox(s.ctx, s.account);
  assert.equal(result.processed, 0);
  assert.match(result.reason, /失败/);
  assert.equal(s.ctx.db.table('conversation_messages').count(), 0);
});

it('overlap replay preserves an operator-cleared contact and its correction provenance', async () => {
  const s = setup();
  s.setInbox([s.message('phone', '手机号13800138000')]);
  await pollInbox(s.ctx, s.account);
  const lead = s.ctx.db.table('leads').findOne({ platform_user_id: 'user-phone' })!;
  const corrected = updateLeadContact(s.ctx, lead.id, { phone: null }, {
    dealer_id: lead.dealer_id, actor: 'operator:test', reason: '客户撤回', source: 'operator',
    expected_updated_at: lead.updated_at, expected_contact_version: contactVersion(lead),
  });
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 0);
  assert.deepEqual(s.ctx.db.table('leads').require(lead.id).contact, corrected.contact);
  assert.equal(s.sendCount(), 0);
});

it('migration scopes legacy raw IDs without inventing a successful poll checkpoint', async () => {
  const s = setup();
  const input = { account_id: s.account, platform_user_id: 'legacy-peer', content: '你好', source: 'manual' as const, provider_message_id: 'legacy-id' };
  const old = await processInboundMessage(s.ctx, input);
  const legacy = new Db(':memory:', { clock: s.ctx.clock });
  legacy.raw.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  for (const migration of MIGRATIONS.filter(m => m.version < 23)) {
    legacy.raw.exec(migration.sql);
    legacy.run('INSERT INTO schema_migrations VALUES (?,?,?)', migration.version, migration.name, s.ctx.clock.iso());
  }
  const ctx = createAppContext({ db: legacy, clock: s.ctx.clock });
  loadDealerFixture(ctx);
  ctx.db.table('leads').insert(old.lead);
  const { memory: _memory, ...conversation } = old.conversation;
  const conversationColumns = Object.keys(conversation);
  ctx.db.run(`INSERT INTO conversations (${conversationColumns.join(',')}) VALUES (${conversationColumns.map(() => '?').join(',')})`,
    ...Object.values(conversation).map(value => typeof value === 'object' && value !== null ? JSON.stringify(value) : typeof value === 'boolean' ? Number(value) : value));
  const { provider_account_id: _scope, grounding: _grounding, ...message } = old.message;
  const columns = Object.keys(message);
  ctx.db.run(`INSERT INTO conversation_messages (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
    ...Object.values(message).map(value => typeof value === 'object' && value !== null ? JSON.stringify(value) : value));
  assert.deepEqual(ctx.db.migrate(), MIGRATIONS.filter(m => m.version >= 23).map(m => m.version));
  assert.deepEqual(ctx.db.migrate(), []);
  const replay = await processInboundMessage(ctx, input);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.message.provider_message_id, 'legacy-id');
  assert.equal(replay.message.provider_account_id, s.account);
  assert.equal(ctx.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM inbox_poll_checkpoints')?.count, 0);
  assert.equal((await processInboundMessage(ctx, { ...input, account_id: s.other })).duplicate, false);
  ctx.db.close();
});

it('recovering an older failed message cannot overwrite a newer contact from the same peer', async () => {
  const s = setup();
  s.setInbox([
    { ...s.message('old', '手机号13800138000'), from_user_id: 'same-peer' },
    { ...s.message('new', '手机号13900139000', '2026-09-12T01:05:00.000Z'), from_user_id: 'same-peer' },
  ]);
  const decision = s.ctx.audit.decision.bind(s.ctx.audit);
  let fail = true;
  s.ctx.audit.decision = input => {
    if (fail && input.decision_type === 'conversation_reply' && input.inputs.content === '手机号13800138000') throw new Error('injected failure');
    return decision(input);
  };
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  const lead = s.ctx.db.table('leads').findOne({ platform_user_id: 'same-peer' })!;
  const contact = structuredClone(lead.contact);
  fail = false;
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  assert.deepEqual(s.ctx.db.table('leads').require(lead.id).contact, contact);
});

it('recovers an older previously absent WeChat field without changing a newer phone', async () => {
  const s = setup();
  s.setInbox([
    { ...s.message('wechat-old', '我的微信是buyer_abc'), from_user_id: 'same-peer' },
    { ...s.message('phone-new', '手机号13900139000', '2026-09-12T01:05:00.000Z'), from_user_id: 'same-peer' },
  ]);
  const decision = s.ctx.audit.decision.bind(s.ctx.audit);
  let fail = true;
  s.ctx.audit.decision = input => {
    if (fail && input.decision_type === 'conversation_reply' && input.inputs.content === '我的微信是buyer_abc') throw new Error('injected failure');
    return decision(input);
  };
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  const lead = s.ctx.db.table('leads').findOne({ platform_user_id: 'same-peer' })!;
  const phoneProvenance = structuredClone(lead.contact.provenance?.phone);
  assert.equal(lead.contact.wechat, undefined);
  fail = false;
  assert.equal((await pollInbox(s.ctx, s.account)).processed, 1);
  const recovered = s.ctx.db.table('leads').require(lead.id);
  assert.equal(recovered.contact.phone, '13900139000');
  assert.equal(recovered.contact.wechat, 'buyer_abc');
  assert.deepEqual(recovered.contact.provenance?.phone, phoneProvenance);
  assert.equal(recovered.contact.provenance?.wechat?.provided_at, '2026-09-12T01:00:00.000Z');
});

it('backs off scheduled failures while allowing an explicit poll to recover the account', async () => {
  const s = setup();
  let attempts = 0;
  s.ctx.xhs.listInboundMessages = async () => {
    attempts++;
    return attempts === 1 ? { ok: false, status: 'UNAVAILABLE', reason: 'secret raw diagnostics' } : { ok: true, data: [] };
  };
  const result = await pollInbox(s.ctx, s.account, { respectBackoff: true });
  assert.equal(result.status, 'UNAVAILABLE');
  await pollInbox(s.ctx, s.account, { respectBackoff: true });
  assert.equal(attempts, 1);
  assert.doesNotMatch(result.reason, /secret/);
  assert.equal((await pollInbox(s.ctx, s.account)).status, 'AVAILABLE');
  assert.equal(attempts, 2);
});

it('persists the checkpoint, last success, and exponential schedule across a database restart', async () => {
  const s = setup();
  s.setInbox([s.message('saved')]);
  await pollInbox(s.ctx, s.account);
  const lastSuccess = s.ctx.clock.iso();
  const checkpoint = s.ctx.db.get('SELECT * FROM inbox_poll_checkpoints WHERE account_id = ?', s.account);
  s.ctx.xhs.listInboundMessages = async () => ({ ok: false, status: 'UNAVAILABLE', reason: 'raw detail' });
  await pollInbox(s.ctx, s.account);
  const dir = mkdtempSync(join(tmpdir(), 'inbox-restart-'));
  const path = join(dir, 'test.db');
  s.ctx.db.run('VACUUM INTO ?', path);
  s.ctx.db.close();
  const ctx = createAppContext({ dbPath: path, xhs: s.ctx.xhs, clock: s.ctx.clock });
  try {
    for (const [i, delay] of [60, 120, 240, 480, 900, 900].entries()) {
      const health = inboxPollHealth(ctx, s.account)!;
      assert.equal(health.consecutive_failures, i + 1);
      assert.equal(health.last_success_at, lastSuccess);
      assert.equal(health.needs_complete_read, 1);
      assert.equal(Date.parse(health.next_attempt_at!) - s.ctx.clock.now().getTime(), delay * 1000);
      s.ctx.clock.advance({ seconds: delay - 1 });
      assert.equal((await pollInbox(ctx, s.account, { respectBackoff: true })).deferred, true);
      s.ctx.clock.advance({ seconds: 1 });
      let healthDuringRead: ReturnType<typeof inboxPollHealth>;
      ctx.xhs.listInboundMessages = async () => {
        healthDuringRead = inboxPollHealth(ctx, s.account);
        return { ok: false, status: 'UNAVAILABLE', reason: 'raw detail' };
      };
      assert.equal((await pollInbox(ctx, s.account, { respectBackoff: true })).deferred, undefined);
      assert.deepEqual(healthDuringRead, health, 'starting a read preserves the existing recovery schedule');
    }
    assert.deepEqual(ctx.db.get('SELECT * FROM inbox_poll_checkpoints WHERE account_id = ?', s.account), checkpoint);
    ctx.xhs.listInboundMessages = async (_account, since) => {
      assert.equal(since, '2026-09-12T00:55:00.000Z');
      return { ok: true, data: [s.message('saved')] };
    };
    assert.equal((await pollInbox(ctx, s.account)).processed, 0);
    assert.deepEqual({ ...inboxPollHealth(ctx, s.account) }, {
      account_id: s.account, status: 'AVAILABLE', consecutive_failures: 0,
      next_attempt_at: null, last_success_at: s.ctx.clock.iso(), reason: null, needs_complete_read: 0,
    });
    assert.equal(ctx.db.table('conversation_messages').count({ direction: 'inbound' }), 1);
  } finally {
    ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('uses a fifteen-minute recovery probe for both expired login and verified challenge', async () => {
  const s = setup();
  try {
    s.ctx.xhs.listInboundMessages = async id => id === s.account
      ? { ok: false, status: 'REQUIRES_AUTH', reason: 'private detail' }
      : { ok: false, status: 'REQUIRES_REVIEW', failure_kind: 'session_challenge', reason: 'private detail' };
    for (const [id, reason] of [[s.account, 'requires_auth'], [s.other, 'challenge']]) {
      const result = await pollInbox(s.ctx, id);
      const health = inboxPollHealth(s.ctx, id)!;
      assert.equal(health.reason, reason);
      assert.equal(health.status, result.status);
      assert.equal(Date.parse(health.next_attempt_at!) - s.ctx.clock.now().getTime(), 900_000);
      assert.doesNotMatch(result.reason, /private/);
    }
  } finally { s.ctx.db.close(); }
});

it('verified thread sequence controls equal-time batches and late older observations', async () => {
  const s = setup();
  const msg = (id: string, seq: string, content: string, at = '2026-09-12T01:00:00.000Z') => ({ ...s.message(id, content, at), from_user_id: 'ordered-peer', provider_sequence: seq, observed_at: at, timestamp_source: 'observed' as const });
  s.setInbox([msg('a-new', '2', '不看i3了，改看iX3'), msg('z-old', '1', '我想买宝马i3')]);
  await pollInbox(s.ctx, s.account);
  const conv = s.ctx.db.table('conversations').findMany({})[0];
  assert.equal(conv.memory?.current.model, 'iX3');
  assert.equal(s.ctx.db.table('conversation_messages').require(conv.memory!.latest_message_id!).provider_message_id, 'a-new');
  s.setInbox([msg('late-old', '1', '我想买宝马i3', '2026-09-12T01:10:00.000Z')]);
  await pollInbox(s.ctx, s.account);
  const current = s.ctx.db.table('conversations').require(conv.id);
  assert.equal(current.memory?.current.model, 'iX3');
  assert.equal(s.ctx.db.table('conversation_messages').require(current.memory!.latest_message_id!).provider_message_id, 'a-new');
});

it('late contact sequence compares with its field source rather than latest model discussion', async () => {
  const s = setup();
  const msg = (id: string, seq: string, content: string, at: string) => ({ ...s.message(id, content, at), from_user_id: 'contact-sequence-peer', provider_sequence: seq, observed_at: at, timestamp_source: 'observed' as const });
  s.setInbox([msg('phone-10','10','手机号13800138000','2026-09-12T01:00:00.000Z'), msg('model-30','30','我想买宝马iX3','2026-09-12T01:10:00.000Z')]);
  await pollInbox(s.ctx,s.account);
  s.setInbox([msg('phone-20','20','手机号13900139000','2026-09-12T01:20:00.000Z')]);
  await pollInbox(s.ctx,s.account);
  let lead = s.ctx.db.table('leads').findOne({ platform_user_id: 'contact-sequence-peer' })!;
  assert.equal(lead.contact.phone,'13900139000');
  const conv = s.ctx.db.table('conversations').findOne({ lead_id:lead.id })!;
  assert.equal(s.ctx.db.table('conversation_messages').require(conv.memory!.latest_message_id!).provider_message_id,'model-30');
  s.setInbox([msg('phone-15','15','手机号13700137000','2026-09-12T01:30:00.000Z')]);
  await pollInbox(s.ctx,s.account);
  lead = s.ctx.db.table('leads').require(lead.id);
  assert.equal(lead.contact.phone,'13900139000');
  updateLeadContact(s.ctx,lead.id,{phone:'13600136000'}, { dealer_id:lead.dealer_id,actor:'operator:test',reason:'客户更正',source:'operator',expected_updated_at:lead.updated_at,expected_contact_version:contactVersion(lead) });
  s.ctx.clock.advance({minutes:1});
  s.setInbox([msg('phone-25','25','手机号13500135000',s.ctx.clock.iso())]);
  await pollInbox(s.ctx,s.account);
  assert.equal(s.ctx.db.table('leads').require(lead.id).contact.phone,'13600136000');
});
