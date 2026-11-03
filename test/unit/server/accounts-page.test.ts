/**
 * 账号 page: adding an account has to lead somewhere. On a host that runs the sessions itself, or one with sessions
 * provisioned ahead of time (a server's slots), the card offers to connect the account with one click; elsewhere it
 * points at 高级设置. Neither claims a login, and neither shows the machinery behind it — no tool names, no ports, no
 * shell commands. On a server the login window is nobody's screen: the dialog shows the QR code it displays.
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { McpXhsProvider } from '../../../src/providers/xhs/mcp-provider.ts';
import { pollInbox } from '../../../src/skills/sales/conversation/index.ts';
import { inboxPollHealth, recordInboxPollFailure } from '../../../src/skills/sales/conversation/inbox-health.ts';
import { startAccountInstance } from '../../../src/skills/operations/account-sessions/index.ts';
import { accountsPage } from '../../../src/server/pages/accounts.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';

const unreachable = (async () => {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
}) as unknown as typeof fetch;

type HostKind = 'local' | 'pool' | 'none';
const POOL = { slot1: { url: 'http://127.0.0.1:18061/mcp' }, slot2: { url: 'http://127.0.0.1:18062/mcp' } };

/**
 * live provider: 'local' = this host runs the instances itself, 'pool' = a server with provisioned slots and a login
 * agent, 'none' = neither
 */
function ctxFor(kind: HostKind | boolean): { ctx: TestContext; dealerId: string } {
  const host: HostKind = kind === true ? 'local' : kind === false ? 'none' : kind;
  const ctx = createTestContext();
  const dealerId = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const extra: Record<string, unknown> = {};
  if (host === 'local') {
    const dir = mkdtempSync(join(tmpdir(), 'xhs-accounts-page-'));
    const binary = join(dir, 'xiaohongshu-mcp');
    writeFileSync(binary, '#!/bin/sh\n');
    chmodSync(binary, 0o755);
    mkdirSync(join(dir, 'fleet'), { recursive: true });
    extra.local_instances = { binary_path: binary, data_dir: join(dir, 'fleet'), bind: '127.0.0.1', token: 'fleet-token' };
  }
  if (host === 'pool') {
    extra.instance_pool = POOL;
    extra.visible_login = { agent_dir: mkdtempSync(join(tmpdir(), 'xhs-login-spool-')) };
  }
  ctx.xhs = new McpXhsProvider(ctx.clock, { account_endpoints: {}, ...extra } as never, {
    fetchImpl: unreachable,
    resolveAccount: (id) => ctx.db.table('xhs_accounts').get(id)?.platform_account_id ?? null,
    resolveEndpoint: (id) => {
      const url = ctx.db.table('xhs_accounts').get(id)?.mcp_endpoint_url;
      return url ? { url } : null;
    },
  });
  return { ctx, dealerId };
}

function render(ctx: TestContext, dealerId: string, dmReader = false): string {
  const xhs = dmReader ? { kind: 'mcp', mcp: { dm_reader: { helper_path: '/fixture/reader', data_dir: '/fixture' } } } : undefined;
  const env = { runtime: { ctx, config: { warnings: [], xhs } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const rc = { query: new URLSearchParams({ dealer: dealerId }), req: { headers: {} }, operator: 'op' } as unknown as RequestContext;
  return String(accountsPage(env, rc).html);
}

describe('账号: giving a new account its own instance', () => {
  it('offers login directly and prepares the environment internally', () => {
    const { ctx, dealerId } = ctxFor(true);
    const html = render(ctx, dealerId);
    assert.match(html, /data-action="qr-login"/);
    assert.doesNotMatch(html, /data-url="\/api\/accounts\/[^"]+\/instance"/);
    assert.doesNotMatch(html, /disabled title="请先点/);
    assert.match(html, /登录待复检|登录未检测/);

  });

  it('elsewhere points at 高级设置 instead of a start button', () => {
    const { ctx, dealerId } = ctxFor(false);
    const html = render(ctx, dealerId);
    assert.doesNotMatch(html, /\/instance"/);
    assert.doesNotMatch(html, />准备登录环境< /);
    assert.match(html, /<details class="acct-adv">/, 'the 高级设置 the hint points at is actually there');
  });

  it('on a server, connecting hands the account a slot nobody has used, and the login shows the window’s QR code', async () => {
    const { ctx, dealerId } = ctxFor('pool');
    const html = render(ctx, dealerId);
    assert.match(html, /准备登录环境/);
    assert.match(html, /data-action="window-login"[^>]*>扫码登录</, 'one login button, no “login window” to look for');
    assert.doesNotMatch(html, /data-here|二维码（备用）/, 'no headless fallback where Xiaohongshu rejects it');
    const [first, second, third] = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId, removed_at: null }, { orderBy: 'created_at ASC, id ASC' });
    const a = await startAccountInstance(ctx, first!.id, 'op');
    assert.deepEqual([a.instance.instance, a.account.mcp_endpoint_url], ['slot1', POOL.slot1.url]);
    assert.equal((await startAccountInstance(ctx, first!.id, 'op')).instance.instance, 'slot1', 'idempotent');
    // An account that once used slot2 and was removed keeps it: its session may still be in that directory.
    ctx.db.table('xhs_accounts').update(second!.id, { mcp_endpoint_url: POOL.slot2.url, removed_at: ctx.clock.iso() });
    await assert.rejects(startAccountInstance(ctx, third!.id, 'op'), /登录环境都已经分给别的账号了/);
    assert.equal(ctx.db.table('xhs_accounts').get(third!.id)?.mcp_endpoint_url ?? null, null);
  });

  it('never shows the machinery: no tool names, ports, shell commands or internal ids', () => {
    for (const local of ['local', 'pool', 'none'] as const) {
      const { ctx, dealerId } = ctxFor(local);
      const html = render(ctx, dealerId);
      const hit = /.{60}xiaohongshu-mcp.{60}/s.exec(html);
      assert.doesNotMatch(html, /xiaohongshu-mcp/, `tool name${hit ? `: …${hit[0].replace(/\s+/g, ' ')}…` : ''}`);
      assert.doesNotMatch(html, /xhs-mcp-fleet/, 'shell script');
      assert.doesNotMatch(html, /:180\d\d/, 'instance port');
      assert.doesNotMatch(html, /XHS_[A-Z_]+/, 'environment variable');
      assert.doesNotMatch(html, /cookies\.json|REQUIRES_AUTH|UNAVAILABLE/, 'internal wording');
    }
  });
});

describe('账号: what a login dialog says while it waits', () => {
  it('adds nothing while the session simply is not logged in yet, and never repeats the provider text', async () => {
    const { loginWaitMessage } = await import('../../../src/server/humanize.ts');
    // the text a live instance answers with until someone scans (seen on a store's console)
    const waiting = '❌ 未登录 请使用 get_login_qrcode 工具获取二维码进行登录。; login pending; identity check skipped until the session logs in';
    assert.equal(loginWaitMessage(waiting), null);
    assert.equal(loginWaitMessage('REQUIRES_AUTH: Xiaohongshu session not logged in on research (log in via get_login_qrcode)'), null);
    assert.equal(loginWaitMessage(null), null);
    const unreachable = loginWaitMessage('no xiaohongshu-mcp endpoint configured for this account');
    assert.ok(unreachable && !/xiaohongshu-mcp|endpoint|get_login_qrcode|[A-Z_]{6,}/.test(unreachable), unreachable ?? '');
  });

  it('the dialog script shows only that sentence, and offers the login window only where it exists', async () => {
    const { CONSOLE_JS } = await import('../../../src/server/assets.ts');
    assert.doesNotMatch(CONSOLE_JS, /r\.reason \|\| r\.detail/, 'raw provider reasons are not written into the dialog');
    assert.match(CONSOLE_JS, /r\.message/);
    assert.match(CONSOLE_JS, /btn\.dataset\.window/);
  });

  it('the login-window dialog shows the window’s own QR code, and says when it is the identity check', async () => {
    const { CONSOLE_JS } = await import('../../../src/server/assets.ts');
    assert.match(CONSOLE_JS, /j\.qr|job\.qr|qr\.image_data_url/);
    assert.match(CONSOLE_JS, /verify: '第 2 步/);
    assert.match(CONSOLE_JS, /data:image\/png;base64,/, 'only a PNG data URL is put into the image');
  });
});

describe('账号 workspace migration', () => {
  it('keeps each scoped account reachable with its existing actions and escapes user labels', () => {
    const { ctx, dealerId } = ctxFor(false);
    const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId, removed_at: null });
    const other = ctx.db.table('xhs_accounts').findMany().find(a => a.dealer_id !== dealerId);
    const account = accounts[0]!;
    ctx.db.table('xhs_accounts').update(account.id, { nickname: '<img src=x onerror=alert(1)>' });
    const html = render(ctx, dealerId);
    for (const a of accounts) {
      assert.ok(html.includes(`data-account-open="${a.id}"`), 'every account has a list entry');
      assert.ok(html.includes(`data-account-panel="${a.id}"`), 'every list entry has its original details');
      assert.ok(html.includes(`/api/accounts/${a.id}/`), 'original account actions remain reachable');
    }
    if (other) assert.ok(!html.includes(`data-account-open="${other.id}"`), 'list respects the selected dealer');
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    assert.match(html, /id="add-account"/);
  });

  it('ships a parseable combined browser script', async () => {
    const { CONSOLE_JS } = await import('../../../src/server/assets.ts');
    assert.doesNotThrow(() => new Function(CONSOLE_JS));
  });
});

describe('账号: historical probes are not current readiness', () => {
  it('flags an old successful login for recheck and puts recovery before historical metrics', () => {
    const { ctx, dealerId } = ctxFor('none');
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
    ctx.db.table('xhs_accounts').update(account.id, { auth_state: 'authenticated', auth_checked_at: '2026-08-01T00:00:00.000Z' });
    const html = render(ctx, dealerId);
    assert.match(html, /登录待复检|登录未检测/);
    const panel = html.slice(html.indexOf(`id="account-${account.id}"`));
    assert.doesNotMatch(panel, />检测登录状态<\/button>/);
    assert.match(panel, /系统自动准备登录环境/);
  });
});

it('shows discovery is pending when the configured reader needs login and has no coverage evidence', () => {
  const { ctx, dealerId } = ctxFor('pool');
  try {
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
    ctx.db.table('xhs_accounts').update(account.id, { status: 'active', duties: ['sales'] });
    recordInboxPollFailure(ctx, account.id, 'REQUIRES_AUTH', 'requires_auth');
    const disclosure = render(ctx, dealerId, true).match(/<details class="acct-voice"><summary class="tiny muted">私信读取记录<\/summary>(.*?)<\/details>/)?.[1] ?? '';
    assert.match(disclosure, /登录后，下次读取时会检查会话列表并尝试发现新客户.*实际读取范围尚未验证/);
    assert.match(disclosure, /尚无成功读取记录.*需要重新扫码登录/);
    assert.doesNotMatch(disclosure, /只检查已知客户|已检查部分会话列表|最早可重试|收件箱已同步/);
    assert.match(render(ctx, dealerId), /当前未配置私信读取。历史读取范围尚未验证/);
  } finally { ctx.db.close(); }
});

it('keeps the inbox hold but reports an inconclusive newer connection check as retryable', () => {
  const { ctx, dealerId } = ctxFor('pool');
  try {
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
    ctx.db.table('xhs_accounts').update(account.id, { status: 'active', duties: ['sales'] });
    recordInboxPollFailure(ctx, account.id, 'REQUIRES_AUTH', 'requires_auth');
    ctx.clock.advance({ ms: 60_000 });
    ctx.db.table('xhs_accounts').update(account.id, { auth_state: 'unknown', auth_checked_at: ctx.clock.iso() });
    const html = render(ctx, dealerId, true);
    const row = html.match(new RegExp(`<tr class="account-row" data-account-row="${account.id}"[^>]*>(.*?)</tr>`))?.[1] ?? '';
    assert.match(row, /私信待恢复/);
    assert.doesNotMatch(row, /需要扫码|需要安全验证/);
    assert.match(html, /上次读取需要登录；本次连接未能确认，系统会再次检查/);
    assert.equal(inboxPollHealth(ctx, account.id)?.reason, 'requires_auth');
    ctx.clock.advance({ ms: 60_000 });
    recordInboxPollFailure(ctx, account.id, 'REQUIRES_AUTH', 'requires_auth');
    const confirmed = render(ctx, dealerId, true);
    assert.match(confirmed, /需要重新扫码登录，登录后会继续读取私信/);
    assert.doesNotMatch(confirmed, /上次读取需要登录；本次连接未能确认/);
  } finally { ctx.db.close(); }
});

it('shows historical known-customer coverage and the earliest retry in a quiet disclosure', () => {
  const { ctx, dealerId } = ctxFor('pool');
  const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
  ctx.db.table('xhs_accounts').update(account.id, { status: 'active', duties: ['sales'] });
  recordInboxPollFailure(ctx, account.id, 'UNAVAILABLE', 'read_failed');
  ctx.db.run('INSERT INTO inbox_peer_health(account_id,peer_id,last_success_at) VALUES (?,?,?)', account.id, 'peer-id-private', ctx.clock.iso());
  ctx.audit.event({ actor: 'agent:conversation-agent', action: 'inbox.polled', entity_type: 'xhs_account', entity_id: account.id,
    details: { discovery: 'known_peers_only', requested_peers: 1, checked_peers: 1, failed_peers: 0 } });
  const html = render(ctx, dealerId, true);
  const disclosure = html.match(/<details class="acct-voice"><summary class="tiny muted">私信读取记录<\/summary>(.*?)<\/details>/)?.[1] ?? '';
  assert.match(disclosure, /上次记录仅覆盖已知客户.*当前读取范围待重新验证.*1 位客户成功读取过/);
  assert.match(disclosure, /最近成功读取.*最早可重试/);
  assert.doesNotMatch(disclosure, /peer-id-private|UNAVAILABLE|收件箱已同步|role="alert"/);
  ctx.db.close();
});

it('discloses partial list coverage without claiming any new customers or stranger-folder completion', () => {
  const { ctx, dealerId } = ctxFor('pool');
  const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
  ctx.db.table('xhs_accounts').update(account.id, { status: 'active', duties: ['sales'] });
  recordInboxPollFailure(ctx, account.id, 'UNAVAILABLE', 'read_failed');
  ctx.audit.event({ actor: 'agent:conversation-agent', action: 'inbox.polled', entity_type: 'xhs_account', entity_id: account.id,
    details: { discovery: 'partial_conversation_list', requested_peers: 20, checked_peers: 3, failed_peers: 0 } });
  const html = render(ctx, dealerId);
  const disclosure = html.match(/<details class="acct-voice"><summary class="tiny muted">私信读取记录<\/summary>(.*?)<\/details>/)?.[1] ?? '';
  assert.match(disclosure, /上次记录覆盖部分会话列表.*陌生人文件夹仍未核查/);
  assert.doesNotMatch(disclosure, /新发现的客户|只检查已知客户|收件箱已同步/);
  ctx.db.close();
});

it('shows observed folder views separately from history and keeps the account hold when no peer was checked', async () => {
  const { ctx, dealerId } = ctxFor('pool');
  try {
    const account = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealerId })[0]!;
    ctx.db.table('xhs_accounts').update(account.id, { status: 'active', duties: ['sales'] });
    const oldPeer = 'a'.repeat(24);
    ctx.db.run('INSERT INTO inbox_peer_health(account_id,peer_id,last_success_at,needs_complete_read) VALUES (?,?,?,0)', account.id, oldPeer, ctx.clock.iso());
    let folder: 'empty' | 'unavailable' | 'partial' = 'empty';
    ctx.xhs.listInboundMessages = async () => ({
      ok: false, status: 'UNAVAILABLE', reason: 'unverified history', coverage: {
        discovery: 'partial_conversation_list', requested_peer_ids: [], checked_peer_ids: [], failed_peer_ids: [], checked_at: ctx.clock.iso(),
        discovery_evidence: { sender_user_id: 'b'.repeat(24), source: 'browser_conversation_list', checked_at: ctx.clock.iso(),
          stranger_folder: folder, stranger_peer_ids: [], peer_ids: [] },
      },
    });
    for (const [state, copy] of [
      ['empty', /陌生人文件夹当时显示为空/],
      ['unavailable', /上次未能检查陌生人文件夹/],
      ['partial', /上次打开了陌生人文件夹，并查看了部分列表/],
    ] as const) {
      folder = state;
      assert.equal((await pollInbox(ctx, account.id)).status, 'UNAVAILABLE');
      const disclosure = render(ctx, dealerId, true).match(/<details class="acct-voice"><summary class="tiny muted">私信读取记录<\/summary>(.*?)<\/details>/)?.[1] ?? '';
      assert.match(disclosure, copy);
      assert.doesNotMatch(disclosure, /收件箱已同步|没有陌生人消息|新发现的客户/);
      assert.equal(inboxPollHealth(ctx, account.id)?.needs_complete_read, 1);
      assert.equal(ctx.db.get<{ needs_complete_read: number }>('SELECT needs_complete_read FROM inbox_peer_health WHERE account_id=? AND peer_id=?', account.id, oldPeer)?.needs_complete_read, 1);
    }
  } finally { ctx.db.close(); }
});
