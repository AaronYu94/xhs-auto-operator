import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONSOLE_JS } from '../../../src/server/assets.ts';

function setup() {
  const status = { textContent: '' };
  const owner = { dataset: { followUpOwner: '负责账号：', followUpName: '' }, textContent: '未分配' };
  const unassigned = { hidden: false };
  const nextAction = { hidden: false };
  const context = {
    querySelector: () => owner,
    querySelectorAll: (selector: string) => selector === '[data-follow-up-unassigned]' ? [unassigned] : [unassigned, nextAction],
  };
  const action = { querySelector: () => status, closest: () => context };
  let handler: (event: unknown) => Promise<void>;
  const document = {
    body: {},
    activeElement: {} as object,
    addEventListener(_event: string, listener: typeof handler) { handler = listener; },
    createElement() { return link; },
  };
  const link = { href: '', textContent: '', focus() { document.activeElement = this; } };
  const button = {
    dataset: { startFollowUp: '/api/leads/lead/start-followup' },
    pending: false,
    get disabled() { return this.pending; },
    set disabled(value: boolean) {
      this.pending = value;
      if (value && document.activeElement === this) document.activeElement = document.body;
    },
    closest: () => action,
    focus() { document.activeElement = this; },
    replaceWith(replacement: typeof link) { assert.equal(replacement, link); },
  };
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const result = new Promise((yes, no) => { resolve = yes; reject = no; });
  const start = CONSOLE_JS.indexOf("  document.addEventListener('click', async event =>");
  const end = CONSOLE_JS.indexOf('  function setPath(obj, path, value)', start);
  new Function('document', 'call', CONSOLE_JS.slice(start, end))(document, () => result);
  button.focus();
  return { document, button, link, status, owner, unassigned, nextAction, resolve, reject, click: () => handler({ target: { closest: () => button } }) };
}

test('a blocked follow-up reconciles a saved owner without a conversation and restores keyboard focus', async () => {
  const w = setup();
  const done = w.click();
  assert.equal(w.button.disabled, true);
  assert.equal(w.document.activeElement, w.document.body);
  w.resolve({ status: 'blocked', account_name: '销售顾问', conversation_url: null, reason: '请先检查账号登录。' });
  await done;
  assert.equal(w.owner.textContent, '负责账号：销售顾问');
  assert.equal(w.unassigned.hidden, true);
  assert.equal(w.nextAction.hidden, false);
  assert.equal(w.status.textContent, '请先检查账号登录。');
  assert.equal(w.button.disabled, false);
  assert.equal(w.document.activeElement, w.button);
});

test('a created conversation replaces the trigger, clears stale status and receives focus', async () => {
  const w = setup();
  const done = w.click();
  w.resolve({ status: 'started', account_name: '销售顾问', conversation_url: '/conversations?lead=lead' });
  await done;
  assert.equal(w.owner.textContent, '负责账号：销售顾问');
  assert.equal(w.unassigned.hidden, true);
  assert.equal(w.nextAction.hidden, true);
  assert.equal(w.link.href, '/conversations?lead=lead');
  assert.equal(w.document.activeElement, w.link);
});

test('request errors restore the trigger only when focus is still on the pending action', async () => {
  for (const stealFocus of [false, true]) {
    const w = setup();
    const done = w.click();
    const other = {};
    if (stealFocus) w.document.activeElement = other;
    w.reject(new Error('request failed'));
    await done;
    assert.match(w.status.textContent, /请重试/);
    assert.equal(w.button.disabled, false);
    assert.equal(w.document.activeElement, stealFocus ? other : w.button);
  }
});
