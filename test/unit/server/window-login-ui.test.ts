import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { WINDOW_LOGIN_JS } from '../../../src/server/window-login-js.ts';
import { CONSOLE_JS } from '../../../src/server/assets.ts';

const png = 'data:image/png;base64,aGVsbG8=';
function harness() {
  class Element {
    children: Element[] = []; textContent = ''; hidden = false; isConnected = true;
    attributes: Record<string, string> = {};
    constructor(publicTag: string) { this.tag = publicTag; }
    tag: string;
    appendChild(node: Element) { this.children.push(node); return node; }
    setAttribute(name: string, value: string) { this.attributes[name] = value; }
    getAttribute(name: string) { return this.attributes[name] ?? null; }
    removeAttribute(name: string) { delete this.attributes[name]; }
  }
  const card = new Element('div');
  const timers = new Map<number, { fn: () => unknown; ms: number }>(); let seq = 0;
  const calls: { url: string; resolve: (value: any) => void; reject: (error: Error) => void }[] = [];
  let reloads = 0;
  const context: any = {
    AbortController, location: { reload() { reloads++; } },
    modal: () => card, closeBtn: () => new Element('button'),
    el: (tag: string, attrs: Record<string, string>, text = '') => {
      const e = new Element(tag); Object.assign(e.attributes, attrs); e.textContent = text; return e;
    },
    call: (url: string, _method: string, _body: unknown, signal?: AbortSignal) => new Promise((resolve, reject) => {
      calls.push({ url, resolve, reject });
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }),
    setTimeout: (fn: () => unknown, ms: number) => { timers.set(++seq, { fn, ms }); return seq; },
    clearTimeout: (id: number) => timers.delete(id),
  };
  const pollStart = CONSOLE_JS.indexOf('  let pollTimer = null;');
  const stopEnd = CONSOLE_JS.indexOf('  let modalOpener', pollStart);
  const pollStartFn = CONSOLE_JS.indexOf('  function poll(step, intervalMs)', stopEnd);
  const pollEndFn = CONSOLE_JS.indexOf('  function modal()', pollStartFn);
  runInNewContext(CONSOLE_JS.slice(pollStart, stopEnd) + CONSOLE_JS.slice(pollStartFn, pollEndFn) + WINDOW_LOGIN_JS + '\nthis.start = windowLogin; this.stop = stopPolling;', context);
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return {
    card, calls, timers, get reloads() { return reloads; },
    img: () => card.children.find(e => e.tag === 'img')!,
    text: () => card.children.map(e => e.textContent).join('\n'),
    async open(job: any = { state: 'running', qr: { stage: 'login', image_data_url: png } }, extra: any = {}) {
      const pending = context.start({ dataset: { url: '/start', statusUrl: '/status', syncUrl: '/sync', account: '测试账号' } });
      calls[0].resolve({ job, ...extra }); await pending;
    },
    async tick(data: any, fail = false) {
      const timer = [...timers].find(([, t]) => t.ms === 2000); assert.ok(timer);
      timers.delete(timer[0]); const pending = timer[1].fn();
      const request = calls.at(-1)!;
      if (fail) request.reject(new Error('sensitive provider detail')); else request.resolve(data);
      await pending; await flush();
    },
    close() { card.isConnected = false; context.stop(); },
    async fireReload() { const timer = [...timers].find(([, t]) => t.ms === 1500); if (timer) { timers.delete(timer[0]); await timer[1].fn(); } },
  };
}

it('uses the tested handler in the shipped console bundle', () => assert.ok(CONSOLE_JS.includes(WINDOW_LOGIN_JS)));

it('clears an old QR when the platform reports phone confirmation', async () => {
  const h = harness(); await h.open(); assert.equal(h.img().hidden, false);
  await h.tick({ job: { state: 'running', progress: 'waiting_confirmation', qr: null } });
  assert.equal(h.img().hidden, true); assert.equal(h.img().getAttribute('src'), null);
  assert.match(h.text(), /扫码已识别，请在手机上确认/);
  assert.equal(h.calls.filter(c => c.url === '/start').length, 1);
});
for (const phase of ['saving_session', 'checking_session', 'continuing_session', 'unsupported_site']) {
  it('prioritizes '+phase+' over a stale QR field', async () => {
    const h = harness(); await h.open();
    await h.tick({ job: { state: 'running', site: 'rednote', progress: phase, qr: { stage: 'login', image_data_url: png } } });
    assert.equal(h.img().hidden, true); assert.equal(h.img().getAttribute('src'), null);
    assert.match(h.text(), /扫码登录Rednote/); assert.doesNotMatch(h.text(), /登录成功/);
  });
}
it('shows only a current verification QR during a security check', async () => {
  const h = harness(); await h.open();
  for (const qr of [null, { stage: 'login', image_data_url: png }, { stage: 'verify', image_data_url: 'https://bad.example/qr' }]) {
    await h.tick({ job: { state: 'running', progress: 'security_check', qr } });
    assert.equal(h.img().hidden, true); assert.equal(h.img().getAttribute('src'), null);
  }
  await h.tick({ job: { state: 'running', progress: 'security_check', qr: { stage: 'verify', image_data_url: png } } });
  assert.equal(h.img().hidden, false); assert.equal(h.img().getAttribute('src'), png); assert.match(h.text(), /额外身份验证/);
});
it('clears stale QR for a missing job without issuing another login request', async () => {
  const h = harness(); await h.open(); await h.tick({ job: null });
  assert.equal(h.img().hidden, true); assert.match(h.text(), /暂未取得最新状态/);
  assert.equal(h.calls.filter(c => c.url === '/start').length, 1);
});
for (const [detail, text] of [['LOGIN_TIMEOUT: no confirmed login within 5m0s', '本次登录等待已结束'], ['login cancelled', '本次登录已结束'], ['LOGIN_FAILED: secret-token-value', '暂未完成登录']]) {
  it('renders safe terminal feedback for '+text, async () => {
    const h = harness(); await h.open(); await h.tick({ job: { state: 'failed', detail } });
    assert.match(h.text(), new RegExp(text)); assert.doesNotMatch(h.text(), /secret-token|二维码过期了|手机上没确认/);
    assert.equal(h.img().hidden, true); assert.equal(h.img().getAttribute('src'), null); assert.equal(h.timers.size, 0);
  });
}
it('waits for verified confirmation before reporting success and refreshing', async () => {
  const h = harness(); await h.open();
  await h.tick({ job: { state: 'succeeded' }, confirmation: 'checking' });
  assert.doesNotMatch(h.text(), /登录成功/); assert.equal(h.img().hidden, true);
  await h.tick({ job: { state: 'succeeded' }, confirmation: 'verified' });
  assert.match(h.text(), /登录成功/); await h.fireReload(); assert.equal(h.reloads, 1);
});
it('does not claim success or refresh an unverified connection', async () => {
  const h = harness(); await h.open(); await h.tick({ job: { state: 'succeeded' }, confirmation: 'unverified' });
  assert.match(h.text(), /账号连接尚未确认/); assert.doesNotMatch(h.text(), /登录成功/); assert.equal(h.timers.size, 0);
});
it('recovers polling errors without leaking details or restarting login', async () => {
  const h = harness(); await h.open(); await h.tick(null, true);
  assert.equal(h.img().hidden, true); assert.doesNotMatch(h.text(), /sensitive provider detail/);
  await h.tick({ job: { state: 'running', progress: 'waiting_confirmation' } });
  assert.match(h.text(), /扫码已识别/); assert.equal(h.calls.filter(c => c.url === '/start').length, 1);
});
it('closing the dialog cancels polling and suppresses a scheduled refresh', async () => {
  const h = harness(); await h.open(); h.close(); assert.equal(h.timers.size, 0);
  const verified = harness(); await verified.open({ state: 'succeeded' }, { confirmation: 'verified' }); verified.close();
  await verified.fireReload(); assert.equal(verified.reloads, 0);
});

it('ignores an in-flight status response after the modal closes', async () => {
  const h = harness(); await h.open();
  const timer = [...h.timers].find(([, t]) => t.ms === 2000)!; h.timers.delete(timer[0]);
  const pending = timer[1].fn(); const request = h.calls.at(-1)!; const before = h.text();
  h.close(); request.resolve({ job: { state: 'succeeded' }, confirmation: 'verified' }); await pending;
  assert.equal(h.text(), before); assert.equal(h.timers.size, 0); assert.equal(h.reloads, 0);
});

for (const state of ['failed', 'succeeded']) {
  it('renders metadata without preparing or deadline copy for an initial '+state+' response', async () => {
    const h = harness();
    await h.open({ state, site: 'rednote', expires_at: '2026-11-04T02:38:19Z', detail: 'LOGIN_TIMEOUT: no confirmed login within 5m0s' }, { confirmation: 'unverified' });
    assert.match(h.text(), /扫码登录Rednote/); assert.match(h.text(), /测试账号/);
    assert.doesNotMatch(h.text(), /正在准备登录二维码|请在/);
    assert.equal(h.img().getAttribute('alt'), 'Rednote登录二维码');
    assert.equal(h.timers.size, 0);
  });
}
