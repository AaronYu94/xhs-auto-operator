/**
 * One-account production acceptance. Uses live provider → Unix agent → reader → pollInbox.
 * No saved message is inserted. --apply explicitly permits normal runtime startup + inbox ingestion.
 *
 * Run as the console service user with its production environment:
 * node --env-file=/path/to/production.env scripts/verify-live-dm-inbox.ts --apply
 * Optional: --evidence /tmp/xhs-dm-live-inbox.json (comparison only, never an ingestion source).
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRuntime, resolveKnownInboxPeers, type Runtime } from '../src/app/bootstrap.ts';
import { loadConfig, type AppConfig } from '../src/app/config.ts';
import { setAccountDuties } from '../src/operator/account-duties.ts';
import { silentLogger } from '../src/core/logger.ts';
import { parseReaderOutput } from '../src/providers/xhs/dm-read.ts';
import type { XhsInboundMessage } from '../src/providers/xhs/types.ts';
import { pollInbox } from '../src/skills/sales/conversation/index.ts';

export const ACCEPTANCE = {
  accountId: 'acc_0mvvwse8547cedbd61b',
  platformAccountId: 'xhs_0mvvwpr540e99aa08d4',
  senderUid: '687f3220000000001d00a4e4',
  dealerId: 'dlr_0mu5mx55x78b7076f79',
  peerUid: '5a5ad21f4eacab4fe4b19852',
  wechat: 'test_wx_2026',
} as const;

export function isSlot3Endpoint(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && url.port === '18063' && url.pathname === '/mcp' && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

/** Fail before opening the runtime unless this is an explicitly configured production transport. */
export function prepareAcceptanceConfig(config: AppConfig): AppConfig {
  assert.equal(config.app_env, 'production', 'Production environment required');
  assert.notEqual(config.database_path, ':memory:', 'Persistent production database required');
  assert.equal(config.xhs.kind, 'mcp', 'Live MCP provider required');
  if (config.xhs.kind !== 'mcp') throw new Error('Live MCP provider required');
  assert.ok(config.xhs.mcp.dm_reader, 'Configured inbox reader required');
  assert.ok(config.xhs.mcp.dm_agent_socket, 'Configured Unix DM agent required');
  const slot = config.xhs.mcp.instance_pool?.slot3;
  assert.ok(slot && isSlot3Endpoint(slot.url), 'slot3 must point to loopback port 18063 /mcp');
  return {
    ...config,
    scheduler: { ...config.scheduler, enabled: false },
    dm_poll_interval_ms: null,
    xhs: {
      ...config.xhs,
      mcp: {
        ...config.xhs.mcp,
        account_endpoints: {},
        research_endpoint: undefined,
        instance_pool: { slot3: slot },
        dm_sender: undefined,
        enable_dm_tools: false,
      },
      resolveEndpoint: (id) => (id === ACCEPTANCE.accountId || id === ACCEPTANCE.platformAccountId) ? slot : null,
    },
  };
}

export function findExpectedReply(messages: XhsInboundMessage[]): XhsInboundMessage {
  assert.ok(messages.every((message) => message.account_id === ACCEPTANCE.platformAccountId || message.account_id === ACCEPTANCE.accountId), 'Wrong account in live evidence');
  assert.ok(messages.every((message) => message.from_user_id === ACCEPTANCE.peerUid), 'Wrong customer in live evidence');
  const message = messages.find((entry) => /^我的微信是\s*test_wx_2026[。.!！]?\s*$/.test(entry.content));
  assert.ok(message, 'The actual customer WeChat reply is missing from fresh reader output');
  assert.ok(message.provider_message_id, 'A real provider message ID is required');
  return message;
}

export async function verifyLiveInbox(env: Record<string, string | undefined>, evidencePath?: string): Promise<Record<string, unknown>> {
  const config = prepareAcceptanceConfig(loadConfig(env));
  assert.ok(existsSync(config.database_path), 'Refusing to create a new production database');
  let prior: XhsInboundMessage | undefined;
  if (evidencePath) {
    const evidence = parseReaderOutput(readFileSync(evidencePath, 'utf8'), 0, ACCEPTANCE.platformAccountId, ACCEPTANCE.senderUid);
    assert.ok(evidence.ok, 'Saved reader evidence has invalid identity/protocol');
    prior = findExpectedReply(evidence.messages);
  }
  let runtime: Runtime | undefined;
  let bootstrapPeer = true;
  assert.equal(config.xhs.kind, 'mcp');
  if (config.xhs.kind !== 'mcp') throw new Error('Live MCP provider required');
  config.xhs.resolveInboxPeers = (id) => {
    assert.equal(id, ACCEPTANCE.accountId, 'Another account must never be polled');
    if (bootstrapPeer) return [ACCEPTANCE.peerUid];
    assert.ok(runtime, 'Runtime is not ready');
    // Normal database resolver must now include the customer. Restrict this acceptance run to that peer.
    return resolveKnownInboxPeers(runtime.ctx.db, id).filter((uid) => uid === ACCEPTANCE.peerUid);
  };
  try {
    runtime = await createRuntime(config, { logger: silentLogger });
    const { ctx } = runtime;
    const account = ctx.db.table('xhs_accounts').require(ACCEPTANCE.accountId);
    assert.equal(account.platform_account_id, ACCEPTANCE.platformAccountId);
    assert.equal(account.dealer_id, ACCEPTANCE.dealerId);
    assert.ok(!account.removed_at, 'Account was removed');
    assert.equal(account.status, 'active', 'Account is not active');
    assert.ok(isSlot3Endpoint(account.mcp_endpoint_url), 'Database account is not bound to slot3');
    assert.equal(ctx.xhs.mode, 'live');
    assert.ok(ctx.xhs.auth?.identity, 'Fresh sender identity API required');
    const identity = await ctx.xhs.auth.identity(ACCEPTANCE.accountId);
    assert.ok(identity.ok && identity.data.logged_in && identity.data.platform_user_id === ACCEPTANCE.senderUid, 'Live sender identity mismatch');

    const live = await ctx.xhs.listInboundMessages(ACCEPTANCE.accountId, null);
    assert.ok(live.ok, 'Fresh provider → Unix agent → reader failed');
    const reply = findExpectedReply(live.data);
    if (prior) {
      assert.equal(reply.provider_message_id, prior.provider_message_id, 'Fresh reply does not match saved live evidence');
      assert.equal(reply.content, prior.content, 'Fresh reply text differs from saved live evidence');
    }
    const first = await pollInbox(ctx, ACCEPTANCE.accountId);
    assert.equal(first.status, 'AVAILABLE', 'Inbox processing unavailable');
    assert.ok(!first.reason.includes('条失败'), 'Inbox processing had partial failures');

    const lead = ctx.db.table('leads').findOne({ dealer_id: ACCEPTANCE.dealerId, platform_user_id: ACCEPTANCE.peerUid });
    assert.ok(lead, 'pollInbox did not persist the actual customer');
    const conversation = ctx.db.table('conversations').findOne({ account_id: ACCEPTANCE.accountId, lead_id: lead.id });
    assert.ok(conversation, 'Customer conversation missing');
    const received = ctx.db.table('conversation_messages').findOne({ conversation_id: conversation.id, direction: 'inbound', provider_message_id: reply.provider_message_id });
    assert.ok(received, 'Actual platform message missing from conversation');
    assert.equal(received.content, reply.content);
    assert.equal(received.provider_account_id, ACCEPTANCE.accountId);
    assert.equal(received.status, 'received');
    assert.equal(lead.contact.wechat, ACCEPTANCE.wechat);
    assert.equal(lead.contact.provenance?.wechat?.source, 'conversation');
    assert.equal(lead.contact.provenance?.wechat?.reference, received.id);
    assert.ok(resolveKnownInboxPeers(ctx.db, ACCEPTANCE.accountId).includes(ACCEPTANCE.peerUid), 'Normal polling scope does not include the new conversation');

    bootstrapPeer = false;
    const before = ctx.db.table('conversation_messages').count({ conversation_id: conversation.id });
    const replay = await pollInbox(ctx, ACCEPTANCE.accountId);
    assert.equal(replay.status, 'AVAILABLE');
    assert.ok(!replay.reason.includes('条失败'), 'Normal-scope replay had partial failures');
    assert.equal(replay.processed, 0, 'Replay unexpectedly processed another new message; inspect before acceptance');
    assert.equal(ctx.db.table('conversation_messages').count({ conversation_id: conversation.id }), before, 'Replay duplicated conversation messages');
    const current = ctx.db.table('xhs_accounts').require(ACCEPTANCE.accountId);
    const salesDutyAdded = !current.duties?.includes('sales');
    if (salesDutyAdded) setAccountDuties(ctx, current.id, [...(current.duties ?? []), 'sales'], 'operator:live-dm-acceptance');
    return {
      sales_duty_added: salesDutyAdded,
      status: 'verified', account_id: account.id, lead_id: lead.id, conversation_id: conversation.id,
      message_id: received.id, provider_message_id: received.provider_message_id,
      timestamp_source: reply.timestamp_source ?? 'unspecified', sent_at: reply.sent_at,
      contact_field: 'wechat', contact_source: 'conversation', contact_reference: received.id,
      first_processed: first.processed, replay_processed: replay.processed, normal_scope_includes_peer: true,
    };
  } finally { await runtime?.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.includes('--apply') || args.some((arg, index) => arg !== '--apply' && arg !== '--evidence' && args[index - 1] !== '--evidence')) {
    process.stderr.write('Usage: node --env-file=/path/to/production.env scripts/verify-live-dm-inbox.ts --apply [--evidence /tmp/xhs-dm-live-inbox.json]\n');
    process.exitCode = 2;
  } else {
    const index = args.indexOf('--evidence');
    if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith('--'))) throw new Error('--evidence requires a path');
    try { process.stdout.write(JSON.stringify(await verifyLiveInbox(process.env, index < 0 ? undefined : args[index + 1]), null, 2) + '\n'); }
    catch (error) {
      process.stderr.write(JSON.stringify({ status: 'failed', reason: error instanceof assert.AssertionError ? error.message : 'Runtime or live transport failed; inspect service logs' }) + '\n');
      process.exitCode = 1;
    }
  }
}
