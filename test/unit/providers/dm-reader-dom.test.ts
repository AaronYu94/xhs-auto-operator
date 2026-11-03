import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../../tools/xhs-dm-read/main.go', import.meta.url), 'utf8');
const snapshot = /const snapshotJS = `([\s\S]*?)`/.exec(source)![1];
const own = '687f3220000000001d00a4e4';
const peer = '5a5ad21f4eacab4fe4b19852';
const origin = 'https://www.xiaohongshu.com';

function readSnapshot(surface: string, { visible = true, retained = true, selected = true, readyState = 'complete' } = {}) {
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
    if (selector === '.xhs-im-conv-item--active[data-conv-kind="c2c"]') return selected ? [active] : [];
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

test('a visible stranger folder suppresses route-only proof when it replaces the ordinary rows', () => {
  const folderHeader = '.xhs-im-conv-list__stranger-header';
  const unselectedFolder = readSnapshot(folderHeader, { selected: false });
  assert.deepEqual(unselectedFolder.Own, [own]);
  assert.equal(unselectedFolder.Peer, '');
  assert.equal(unselectedFolder.RoutePeer, '');
  assert.equal(readSnapshot(folderHeader, { visible: false, selected: false }).RoutePeer, peer);
  const selectedFolder = readSnapshot(folderHeader);
  assert.equal(selectedFolder.Peer, peer);
  assert.equal(selectedFolder.Header, selectedFolder.Nickname);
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

const folderScript = /const strangerFolderJS = `([\s\S]*?)`/.exec(readFileSync(
  new URL('../../../tools/xhs-dm-read/stranger-folder.go', import.meta.url), 'utf8',
))![1];

const stranger = 'c'.repeat(24);
const folderEntry = ':scope > .xhs-im-conv-item[data-conv-id="__stranger_folder__"][data-conv-kind="stranger-folder"]';

function folderSurface() {
  let open = false;
  let blocked = false;
  let ownLinks = [own];
  let title = '陌生人消息';
  let titleVisibility = 'visible';
  let emptyText = '';
  let originUrl = origin;
  let duplicateList = false;
  let selected: string | undefined;
  const makeRow = (id: string, kind = 'c2c', name = id, rectTop = 2500) => ({
    visibility: 'visible',
    classList: { contains: (name: string) => name === 'xhs-im-conv-item--active' && selected === id },
    getBoundingClientRect: () => ({ width: 360, height: 62, top: rectTop }),
    getAttribute: (attr: string) => ({ 'data-conv-id': id, 'data-conv-kind': kind })[attr],
    querySelector: (selector: string) => selector === '.xhs-im-conv-item__name' ? { textContent: name } : null,
    click: () => { selected = id; },
  });
  const visible = { visibility: 'visible', getBoundingClientRect: () => ({ width: 360, height: 30 }) };
  const entry = { ...makeRow('__stranger_folder__', 'stranger-folder', '陌生人消息'), click: () => { open = true; } };
  const normal = makeRow(peer);
  let entryShown = true;
  let rows = [makeRow(stranger)];
  const back = { ...visible, click: () => { open = false; } };
  const heading = { ...visible, get textContent() { return title; }, get visibility() { return titleVisibility; } };
  const header = { ...visible, contains: (el: unknown) => el === heading || el === back };
  const scroll = { ...visible, querySelectorAll: (selector: string) => {
    if (selector === folderEntry) return !open && entryShown ? [entry] : [];
    if (selector === ':scope > .xhs-im-conv-list__empty') return open && emptyText ? [{ ...visible, textContent: emptyText }] : [];
    const currentRows = open ? rows : entryShown ? [normal, entry] : [normal];
    if (selector === ':scope > .xhs-im-conv-item') return currentRows;
    const id = /^:scope > \.xhs-im-conv-item\[data-conv-kind="c2c"\]\[data-conv-id="([a-f0-9]+)"\]$/.exec(selector)?.[1];
    return currentRows.filter(row => row.getAttribute('data-conv-kind') === 'c2c' && row.getAttribute('data-conv-id') === id);
  } };
  const list = { ...visible, querySelectorAll: (selector: string) => ({
    ':scope > .xhs-im-conv-list__scroll': [scroll],
    ':scope > .xhs-im-conv-list__stranger-header': open ? [header] : [],
    '.xhs-im-conv-list__stranger-title': open ? [heading] : [],
    '.xhs-im-conv-list__back-btn': open ? [back] : [],
  })[selector] ?? [] };
  const document = {
    readyState: 'complete',
    querySelectorAll: (selector: string) => {
      if (selector === '.xhs-im-conv-list') return duplicateList ? [list, list] : [list];
      if (selector === 'a[href^="/user/profile/"]') return ownLinks.map(id => ({ href: origin + '/user/profile/' + id, textContent: '我' }));
      return blocked && selector.includes('.captcha-modal-content') ? [visible] : [];
    },
  };
  return {
    run(action: string, id = '', offset = 0, limit = 256) {
      return JSON.parse(runInNewContext(`(${folderScript})(action,sender,id,offset,limit)`, {
        action, sender: own, id, offset, limit, document, URL, location: new URL(originUrl + '/chat'),
        getComputedStyle: (el: { visibility: string }) => ({ visibility: el.visibility }),
      }));
    },
    get selected() { return selected; },
    rows: (ids: string[]) => { rows = ids.map(id => makeRow(id)); },
    empty: (value: string) => { rows = []; emptyText = value; },
    wrongKind: () => { rows = [makeRow(stranger, 'group')]; },
    hideEntry: () => { entryShown = false; },
    hideHeading: () => { titleVisibility = 'hidden'; },
    heading: (value: string) => { title = value; },
    challenge: () => { blocked = true; },
    identities: (ids: string[]) => { ownLinks = ids; },
    untrustedOrigin: () => { originUrl = 'https://other.test'; },
    duplicateList: () => { duplicateList = true; },
  };
}

test('folder discovery enters the observed folder, reads offscreen folder-only peers and restores the ordinary view', () => {
  const fixture = folderSurface();
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  assert.equal(fixture.run('open').State, 'opened');
  assert.deepEqual(fixture.run('snapshot'), { State: 'partial', Peers: [stranger], Next: 0 });
  assert.equal(fixture.run('select', peer).State, 'unavailable', 'the ordinary peer cannot be picked in the folder');
  assert.equal(fixture.run('select', stranger).State, 'selected');
  assert.equal(fixture.run('select', stranger).State, 'binding');
  assert.equal(fixture.selected, stranger);
  assert.equal(fixture.run('back').State, 'returned');
  assert.equal(fixture.run('ordinary').State, 'ordinary');
});

test('folder lookup leaves ordinary navigation available for a peer that moved or when the entry is missing', () => {
  const fixture = folderSurface();
  assert.equal(fixture.run('open').State, 'opened');
  assert.equal(fixture.run('select', peer).State, 'unavailable');
  assert.equal(fixture.run('back').State, 'returned');
  fixture.hideEntry();
  assert.equal(fixture.run('open').State, 'unavailable');
  assert.equal(fixture.run('ordinary').State, 'ordinary');
  assert.equal(fixture.selected, undefined);
});

test('folder discovery bounds the rendered batch and resets the cursor without claiming complete coverage', () => {
  const fixture = folderSurface();
  const ids = Array.from({ length: 260 }, (_, i) => (i + 1).toString(16).padStart(24, '0'));
  fixture.rows(ids);
  fixture.run('open');
  assert.deepEqual(fixture.run('snapshot'), { State: 'partial', Peers: ids.slice(0, 256), Next: 256 });
  assert.deepEqual(fixture.run('snapshot', '', 256), { State: 'partial', Peers: ids.slice(256), Next: 0 });
  assert.deepEqual(fixture.run('snapshot', '', 1000), { State: 'partial', Peers: ids.slice(0, 256), Next: 256 });
  assert.equal(fixture.run('select', ids[259]).State, 'selected', 'selection is independent of the discovery cursor');
});

test('folder discovery distinguishes the explicit empty screen, malformed views and absent entry', () => {
  const fixture = folderSurface();
  fixture.run('open');
  fixture.empty('暂无陌生人消息');
  assert.deepEqual(fixture.run('snapshot'), { State: 'empty', Peers: [], Next: 0 });
  fixture.empty('');
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  fixture.wrongKind();
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  fixture.rows([stranger, stranger]);
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  fixture.rows([own]);
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  fixture.rows([stranger]);
  fixture.heading('消息');
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  assert.equal(fixture.run('back').State, 'returned', 'malformed heading does not prevent a verified back control');
  fixture.run('open');
  fixture.heading('陌生人消息');
  fixture.hideHeading();
  assert.equal(fixture.run('snapshot').State, 'unavailable');
  fixture.run('back');
  fixture.hideEntry();
  assert.equal(fixture.run('open').State, 'unavailable');
});

test('folder access refuses blockers, conflicting identities, other origins and ambiguous lists', () => {
  const fixture = folderSurface();
  fixture.run('open');
  fixture.challenge();
  assert.equal(fixture.run('snapshot').State, 'blocked');
  assert.equal(fixture.run('select', stranger).State, 'blocked');
  assert.equal(fixture.run('back').State, 'blocked');
  assert.equal(fixture.selected, undefined);
  const ambiguous = folderSurface();
  ambiguous.identities([own, peer]);
  assert.equal(ambiguous.run('open').State, 'blocked');
  ambiguous.identities([]);
  assert.equal(ambiguous.run('open').State, 'blocked');
  ambiguous.identities([own]);
  ambiguous.duplicateList();
  assert.equal(ambiguous.run('open').State, 'unavailable');
  ambiguous.untrustedOrigin();
  assert.equal(ambiguous.run('open').State, 'blocked');
});
