import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../../tools/xhs-dm-read/main.go', import.meta.url), 'utf8');
const snapshot = /const snapshotJS = `([\s\S]*?)`/.exec(source)![1];
const own = '687f3220000000001d00a4e4';
const peer = '5a5ad21f4eacab4fe4b19852';
const origin = 'https://www.xiaohongshu.com';

function readSnapshot(surface: string, { visible = true, retained = true, readyState = 'complete' } = {}) {
  const active = { getAttribute: () => peer, querySelector: () => ({ textContent: 'peer' }) };
  const thread = {
    querySelector: (selector: string) => selector === '.xhs-im-chat-window__header-name' ? { textContent: 'peer' } : null,
    querySelectorAll: () => [],
  };
  const hiddenNode = { getBoundingClientRect: () => ({ width: 0, height: 0 }) };
  const visibleNode = { getBoundingClientRect: () => ({ width: 20, height: 20 }) };
  const querySelectorAll = (selector: string) => {
    if (selector.split(',').map((part) => part.trim()).includes(surface)) {
      return visible ? [hiddenNode, visibleNode] : [hiddenNode];
    }
    if (!retained) return [];
    if (selector === '.xhs-im-conv-item--active[data-conv-kind="c2c"]') return [active];
    if (selector === '.xhs-im-chat-window') return [thread];
    if (selector === 'a[href^="/user/profile/"]') return [{ textContent: '我', href: origin + '/user/profile/' + own }];
    return [];
  };
  return JSON.parse(runInNewContext(`(${snapshot})()`, {
    URL, URLSearchParams,
    location: new URL(origin + '/chat?openUid=' + peer),
    document: { readyState, querySelectorAll, querySelector: (selector: string) => querySelectorAll(selector)[0] ?? null },
  }));
}

for (const [surface, field] of [
  ['.captcha-modal-content', 'Challenge'],
  ['.error-wrapper', 'Error'],
  ['.login-container', 'Login'],
]) {
  test(`DM reader retains visible ${surface} evidence alongside the prior account and thread`, () => {
    const observed = readSnapshot(surface);
    assert.deepEqual(observed.Own, [own]);
    assert.equal(observed.Peer, peer);
    assert.equal(observed.Header, 'peer');
    assert.equal(observed[field], true);
    assert.equal(readSnapshot(surface, { visible: false })[field], false);
  });
}

test('DM reader separates visible login from complete trusted chat evidence', () => {
  const loggedOut = readSnapshot('.login-container', { retained: false });
  assert.equal(loggedOut.Login, true);
  assert.equal(loggedOut.ChatReady, true);
  assert.deepEqual(loggedOut.Own, []);
  const loading = readSnapshot('.login-container', { readyState: 'loading' });
  assert.equal(loading.Login, true);
  assert.equal(loading.ChatReady, false);
});

const discovery = /const discoveryJS = `([\s\S]*?)`/.exec(readFileSync(new URL('../../../tools/xhs-dm-read/discovery.go', import.meta.url), 'utf8'))![1];
test('discovery scans observed c2c rows and actual scroll ancestor with bounded restart progress', () => {
  const scroll = { scrollTop: 0, scrollHeight: 2000, clientHeight: 500, parentElement: null, dispatchEvent: () => {} };
  const row = { parentElement: scroll, getAttribute: () => peer, querySelector: () => ({ textContent: 'new stranger' }) };
  const context = { document: { querySelectorAll: (s: string) => s === '.xhs-im-conv-item[data-conv-kind="c2c"]' ? [row] : [] }, getComputedStyle: () => ({ overflowY: 'auto' }), Event: class {} };
  const first = JSON.parse(runInNewContext(`(${discovery})(0)`, context));
  assert.deepEqual(first.Peers, [peer]);
  assert.equal(first.Next, 400);
  const resumed = JSON.parse(runInNewContext(`(${discovery})(1200)`, context));
  assert.equal(scroll.scrollTop, 1200);
  assert.equal(resumed.Next, 1600);
  scroll.scrollTop = 1500;
  const stalled = JSON.parse(runInNewContext(`(${discovery})(1600)`, context));
  assert.equal(stalled.Next, 0, 'reset traversal without claiming terminal coverage');
  assert.equal(stalled.Complete, undefined);
});
