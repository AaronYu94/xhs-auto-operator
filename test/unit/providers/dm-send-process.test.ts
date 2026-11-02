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
    return await runDmSendHelper({ helperPath, cookiesPath: join(dir, 'unused'), profileUrl: 'https://www.xiaohongshu.com/user/profile/5f93d2cd000000000101ed7b', text: 'test only', timeoutMs });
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
