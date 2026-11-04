import test from 'node:test';
import assert from 'node:assert/strict';
import { pollHistory, restoreHistoryFocus } from '../../../frontend/src/history-state.ts';
import type { HistorySnapshot } from '../../../frontend/src/history-state.ts';

function controlledRequests<T>() {
  const requests: { signal: AbortSignal; resolve: (data: T) => void; reject: (error: Error) => void }[] = [];
  return {
    requests,
    load: (signal: AbortSignal) => new Promise<T>((resolve, reject) => requests.push({ signal, resolve, reject })),
  };
}

test('visible history polls, coalesces refreshes, and retains its snapshot through a failed refresh', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const read = controlledRequests<string[]>();
  const snapshots: HistorySnapshot<string[]>[] = [];
  let visible = true;
  const poll = pollHistory({ load: read.load, update: next => snapshots.push(next), visible: () => visible });
  t.after(() => poll.stop());

  assert.equal(read.requests.length, 1);
  t.mock.timers.tick(8000);
  await poll.refresh();
  assert.equal(read.requests.length, 1, 'a tick or focus while fetching must not overlap the initial request');
  read.requests[0].resolve(['first run']);
  await Promise.resolve();

  t.mock.timers.tick(8000);
  read.requests[1].reject(new Error('temporary failure'));
  await Promise.resolve();
  assert.deepEqual(snapshots.at(-1), { data: ['first run'], error: true });

  t.mock.timers.tick(8000);
  read.requests[2].resolve(['updated run']);
  await Promise.resolve();
  assert.deepEqual(snapshots.at(-1), { data: ['updated run'], error: false });

  t.mock.timers.tick(8000);
  visible = false;
  poll.onVisibility();
  assert.equal(read.requests[3].signal.aborted, true);
  read.requests[3].resolve(['late hidden response']);
  await Promise.resolve();
  t.mock.timers.tick(24000);
  await poll.refresh();
  assert.equal(read.requests.length, 4, 'hidden history must not fetch even if focus is dispatched');
  assert.equal(snapshots.length, 3);
  visible = true;
  poll.onVisibility();
  assert.equal(read.requests.length, 5, 'visibility restores polling immediately');
  poll.stop();
  assert.equal(read.requests[4].signal.aborted, true);
  t.mock.timers.tick(24000);
  assert.equal(read.requests.length, 5);
});

test('a refresh after cancellation ignores a pre-cancellation read, and switching scope retires old reads', async t => {
  const old = controlledRequests<string>();
  const next = controlledRequests<string>();
  const snapshots: HistorySnapshot<string>[] = [];
  const update = (snapshot: HistorySnapshot<string>) => snapshots.push(snapshot);
  const visible = () => true;
  const oldScope = pollHistory({ load: old.load, update, visible });
  t.after(() => oldScope.stop());

  const refreshed = oldScope.refresh(true);
  assert.equal(old.requests[0].signal.aborted, true);
  old.requests[1].resolve('取消处理中');
  await refreshed;
  old.requests[0].resolve('执行中');
  await Promise.resolve();
  assert.deepEqual(snapshots, [{ data: '取消处理中', error: false }]);

  const leaving = oldScope.refresh();
  oldScope.stop();
  const newScope = pollHistory({ load: next.load, update, visible });
  t.after(() => newScope.stop());
  assert.equal(old.requests[2].signal.aborted, true);
  old.requests[2].reject(new Error('aborted request from another dealer'));
  await leaving;
  next.requests[0].resolve('new dealer results');
  await Promise.resolve();
  assert.deepEqual(snapshots, [
    { data: '取消处理中', error: false },
    { data: 'new dealer results', error: false },
  ]);
});

test('history focus falls back only when the previously focused control loses focus', () => {
  const focused: string[] = [];
  const focus = (target: string) => focused.push(target);
  restoreHistoryFocus('cancel', 'body', 'body', () => 'same run link', focus);
  restoreHistoryFocus('retry', 'body', 'body', () => 'ledger heading', focus);
  restoreHistoryFocus('cancel', 'filter', 'body', () => assert.fail('keep the newly focused filter'), focus);
  restoreHistoryFocus('filter', 'filter', 'body', () => assert.fail('keep the surviving filter'), focus);
  restoreHistoryFocus('body', 'body', 'body', () => assert.fail('keep focus outside the ledger'), focus);
  assert.deepEqual(focused, ['same run link', 'ledger heading']);
});
