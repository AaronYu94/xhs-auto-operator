import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runDmSendHelper } from '../../../src/providers/xhs/dm-send.ts';

async function run(body: string, timeoutMs = 1000) {
  const dir = mkdtempSync(join(tmpdir(), 'dm-send-process-'));
  const helperPath = join(dir, 'helper');
  writeFileSync(helperPath, `#!${process.execPath}\n${body}`);
  chmodSync(helperPath, 0o700);
  try {
    return await runDmSendHelper({ helperPath, cookiesPath: join(dir, 'unused'), profileUrl: 'https://www.xiaohongshu.com/user/profile/5f93d2cd000000000101ed7b', senderPlatformUserId: '687f3220000000001d00a4e4', text: 'test only', timeoutMs });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('sender deadline resolves unknown even when helper ignores SIGTERM', { timeout: 3000 }, async () => {
  const outcome = await run("process.on('SIGTERM',()=>{});setInterval(()=>{},1000)", 100);
  assert.equal(outcome.state, 'unknown');
  assert.equal(outcome.message_id, null);
  assert.match(outcome.detail, /超时/);
});

test('oversized output cannot hide contradictory sender receipts', async () => {
  const outcome = await run("process.stdout.write('SEND_OK: claimed\\n'+'x'.repeat(100000)+'\\nSEND_UNKNOWN: contradiction\\n')");
  assert.equal(outcome.state, 'unknown');
  assert.equal(outcome.message_id, null);
});

test('stderr cannot impersonate a successful receipt', async () => {
  const outcome = await run("process.stderr.write('SEND_OK: forged\\n')");
  assert.equal(outcome.state, 'unknown');
});

test('sender passes the freshly verified UID to the helper', async () => {
  const outcome = await run("const i=process.argv.indexOf('-sender-uid');process.stdout.write(i>0&&process.argv[i+1]==='687f3220000000001d00a4e4'?'SEND_OK: verified':'SEND_FAILED: missing identity')");
  assert.equal(outcome.state, 'sent');
});

test('sender rejects synthetic identity before starting a helper', async () => {
  const outcome = await runDmSendHelper({ helperPath: '/missing', cookiesPath: '/cookies', senderPlatformUserId: 'xhs_synthetic', profileUrl: 'https://www.xiaohongshu.com/user/profile/5f93d2cd000000000101ed7b', text: 'hello', timeoutMs: 100 });
  assert.equal(outcome.state, 'failed');
});

test('normal trusted stdout receipt survives process adapter', async () => {
  const outcome = await run("process.stdout.write('SEND_OK: accepted-123\\n')");
  assert.equal(outcome.state, 'sent');
  assert.equal(outcome.message_id, 'accepted-123');
});

test('sender deadline closes a descendant-held pipe after parent exits', { timeout: 3000 }, async () => {
  const outcome = await run("require('node:child_process').spawn(process.execPath,['-e',\"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)\"],{stdio:['ignore',1,2]}).unref();process.exit(0)", 500);
  assert.equal(outcome.state, 'unknown');
  assert.match(outcome.detail, /超时/);
});
