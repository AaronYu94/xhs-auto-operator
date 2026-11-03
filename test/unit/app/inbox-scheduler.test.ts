import test from 'node:test';
import assert from 'node:assert/strict';
import { createInboxScheduler } from '../../../src/app/inbox-scheduler.ts';

test('a stalled account does not block other due accounts or exceed browser concurrency', async () => {
  let now = 0;
  const calls: string[] = [];
  const releases = new Map<string, () => void>();
  const scheduler = createInboxScheduler({
    list: () => ['a', 'b', 'c'], now: () => now, intervalMs: 1_000,
    poll: id => new Promise<void>(resolve => { calls.push(id); releases.set(id, resolve); }),
    onError: () => assert.fail('unexpected poll error'),
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  scheduler.tick();
  await settle();
  assert.deepEqual(calls, ['a', 'b']);
  releases.get('b')!();
  await settle();
  assert.deepEqual(calls, ['a', 'b', 'c']);
  now = 1_000;
  scheduler.tick();
  await settle();
  assert.deepEqual(calls, ['a', 'b', 'c']);
  releases.get('c')!();
  await settle();
  assert.deepEqual(calls, ['a', 'b', 'c', 'b']);
  const closed = scheduler.close();
  releases.get('a')!();
  releases.get('b')!();
  await closed;
  assert.deepEqual(calls, ['a', 'b', 'c', 'b']);
});
