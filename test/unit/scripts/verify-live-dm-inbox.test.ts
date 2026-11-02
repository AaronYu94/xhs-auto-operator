import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { loadConfig } from '../../../src/app/config.ts';
import { ACCEPTANCE, findExpectedReply, isSlot3Endpoint, prepareAcceptanceConfig } from '../../../scripts/verify-live-dm-inbox.ts';

function config() {
  const result = loadConfig({ APP_ENV: 'test', DATABASE_PATH: '/tmp/acceptance-test-only.db', XHS_PROVIDER: 'none' });
  result.app_env = 'production';
  result.scheduler.enabled = true;
  result.dm_poll_interval_ms = 1000;
  result.xhs = {
    kind: 'mcp',
    mcp: {
      account_endpoints: { other: { url: 'http://127.0.0.1:18062/mcp' } },
      research_endpoint: { url: 'http://127.0.0.1:18060/mcp' },
      instance_pool: { slot3: { url: 'http://127.0.0.1:18063/mcp', token: 'local-test-token' }, slot4: { url: 'http://127.0.0.1:18064/mcp' } },
      dm_reader: { helper_path: '/reader', data_dir: '/sessions' },
      dm_sender: { helper_path: '/sender', data_dir: '/sessions' },
      dm_agent_socket: '/agent.sock',
    },
  };
  return result;
}

test('acceptance configuration pins the designated live session and disables sending and other polling', () => {
  const original = config();
  const prepared = prepareAcceptanceConfig(original);
  assert.equal(prepared.scheduler.enabled, false);
  assert.equal(prepared.dm_poll_interval_ms, null);
  assert.ok(prepared.xhs.kind === 'mcp');
  assert.equal(prepared.xhs.mcp.dm_sender, undefined);
  assert.equal(prepared.xhs.mcp.research_endpoint, undefined);
  assert.deepEqual(prepared.xhs.mcp.account_endpoints, {});
  assert.deepEqual(Object.keys(prepared.xhs.mcp.instance_pool!), ['slot3']);
  assert.equal(prepared.xhs.resolveEndpoint?.('another-account'), null);
  assert.equal(prepared.xhs.resolveEndpoint?.(ACCEPTANCE.accountId)?.url, 'http://127.0.0.1:18063/mcp');
  assert.equal(prepared.xhs.resolveEndpoint?.(ACCEPTANCE.platformAccountId)?.token, 'local-test-token');
  assert.equal(original.scheduler.enabled, true, 'preparation does not mutate original configuration');
});

test('acceptance refuses wrong environment, provider, slot, and missing transport before runtime creation', () => {
  for (const mutate of [
    (cfg: ReturnType<typeof config>) => { cfg.app_env = 'test'; },
    (cfg: ReturnType<typeof config>) => { cfg.database_path = ':memory:'; },
    (cfg: ReturnType<typeof config>) => { cfg.xhs = { kind: 'none' }; },
    (cfg: ReturnType<typeof config>) => { if (cfg.xhs.kind === 'mcp') cfg.xhs.mcp.dm_agent_socket = undefined; },
    (cfg: ReturnType<typeof config>) => { if (cfg.xhs.kind === 'mcp') cfg.xhs.mcp.dm_reader = undefined; },
    (cfg: ReturnType<typeof config>) => { if (cfg.xhs.kind === 'mcp') cfg.xhs.mcp.instance_pool!.slot3.url = 'http://127.0.0.1:18064/mcp'; },
  ]) {
    const cfg = config(); mutate(cfg);
    assert.throws(() => prepareAcceptanceConfig(cfg));
  }
  for (const endpoint of ['http://remote:18063/mcp', 'http://127.0.0.1:18063/mcp?redirect=1', 'http://u:p@127.0.0.1:18063/mcp']) assert.equal(isSlot3Endpoint(endpoint), false);
});

test('acceptance identifies the actual reply and rejects wrong-account or wrong-peer evidence', () => {
  const reply = { account_id: ACCEPTANCE.accountId, from_user_id: ACCEPTANCE.peerUid, from_nickname: '地蛋儿', content: '我的微信是 test_wx_2026。', sent_at: '2026-11-02T12:00:00.000Z', provider_message_id: 'observed-platform-id' };
  assert.equal(findExpectedReply([reply]), reply);
  for (const message of [{ ...reply, account_id: 'other' }, { ...reply, from_user_id: 'other' }, { ...reply, content: 'unrelated' }, { ...reply, provider_message_id: '' }]) assert.throws(() => findExpectedReply([message]));
});

test('acceptance CLI cannot open a runtime or database without --apply', () => {
  const result = spawnSync(process.execPath, ['scripts/verify-live-dm-inbox.ts'], {
    cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, APP_ENV: 'production', DATABASE_PATH: '/not/a/real/production.db' },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Usage:/);
  assert.equal(result.stdout, '');
});
