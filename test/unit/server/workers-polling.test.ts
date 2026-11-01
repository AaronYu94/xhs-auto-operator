import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { describe, it } from 'node:test';
import { WORKERS_JS } from '../../../src/server/workers-js.ts';

/** Minimal DOM harness for the shipped polling code, without adding browser dependencies. */
function harness(hash = '') {
  const document: any = { activeElement: null };
  class Node {
    dataset: Record<string, string> = {};
    children: Node[] = [];
    parent: Node | null = null;
    attributes: Record<string, string> = {};
    setAttribute(name: string, value: string) { this.attributes[name] = value; }
    before(node: Node) { elements['progress'] = node; }
    textContent = '';
    className = '';
    open = false;
    private disabledValue = false;
    get disabled() { return this.disabledValue; }
    set disabled(value: boolean) { this.disabledValue = value; if (value && document.activeElement === this) document.activeElement = null; }
    hasAttribute(name: string) { return name.startsWith('data-') && name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()) in this.dataset; }
    constructor(publicTag: string) { this.tag = publicTag; }
    tag: string;
    append(...nodes: Node[]) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
    replaceChildren() { for (const child of this.children) child.parent = null; this.children = []; if (document.activeElement?.parent === this) document.activeElement = null; }
    matches(selector: string) {
      if (selector === 'details[open]') return this.tag === 'details' && this.open;
      if (selector === '[data-task-id]') return Boolean(this.dataset.taskId);
      if (selector === '[data-worker-control]') return Boolean(this.dataset.workerControl);
      return this.tag === selector;
    }
    querySelectorAll(selector: string): Node[] { return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]); }
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
    closest(selector: string): Node | null { return this.matches(selector) ? this : this.parent?.closest(selector) ?? null; }
    focus() { document.activeElement = this; }
  }
  const history = new Node('div');
  const elements: Record<string, Node> = Object.fromEntries(['error', 'poll-status', 'task-count', 'refresh'].map(k => [`[data-worker-${k}]`, new Node('div')]));
  elements['[data-worker-history]'] = history;
  const config = { historyView: true, dealer_id: 'dealer', worker: { id: 'worker', status: 'active' }, timezone: 'UTC', accounts: [], actions: [{ id: 'draft', label: '生成草稿' }] };
  let clickHandler: (e: any) => Promise<void>;
  const root = { dataset: { workers: JSON.stringify(config) }, querySelector: (s: string) => elements[s], addEventListener(_event: string, handler: (e: any) => Promise<void>) { clickHandler = handler; } };
  document.querySelector = () => root;
  document.createElement = (tag: string) => new Node(tag);
  const requests: ((response: unknown) => void)[] = [];
  const timers: (() => void)[] = [];
  const context: any = { document, location: { hash }, AbortSignal, fetch: () => new Promise(resolve => requests.push(resolve)), setTimeout: (fn: () => void) => timers.push(fn), clearTimeout() {}, globalThis: {} };
  runInNewContext(WORKERS_JS.replace('if(worker)refresh();', 'globalThis.testRefresh=refresh;'), context);
  const respond = (index: number, tasks: unknown[]) => requests[index]({ ok: true, json: async () => ({ tasks }) });
  return { document, history, elements, requests, timers, click: (target: Node) => clickHandler({ target }), refresh: context.globalThis.testRefresh as () => Promise<void>, respond };
}
const task = (status = 'FAILED') => ({ id: 'task-1', action: 'draft', status, account_id: 'account', target_id: 'post', workflow_run_id: 'run', created_at: '2026-10-30T10:00:00Z', output: { secret: 'raw provider payload' }, error: 'get_feed_detail http://127.0.0.1:18060', display_error: '请重新扫码登录', result_lines: ['实际结果'] });

describe('Worker polling', () => {
  it('retains post-mutation refresh while an older terminal snapshot is in flight', async () => {
    const h = harness(), first = h.refresh();
    await h.refresh();
    h.respond(0, []);
    for (let n = 0; n < 6 && h.requests.length < 2; n++) await Promise.resolve();
    assert.equal(h.requests.length, 2, 'pending refresh performs a second GET despite empty old snapshot');
    h.respond(1, [task('QUEUED')]);
    await first;
    assert.equal(h.history.querySelectorAll('[data-task-id]').length, 1);
    assert.ok(h.timers.length >= 1, 'new queued task keeps polling');
  });
  for (const control of ['summary', 'target', 'workflow', 'retry']) {
    it(`preserves focused ${control} and expansion when another task changes`, async () => {
      const h = harness(), initial = h.refresh(); h.respond(0, [task()]); await initial;
      const old = h.history.querySelectorAll('[data-task-id]')[0]; old.open = true;
      old.querySelectorAll('[data-worker-control]').find(n => n.dataset.workerControl === control)!.focus();
      const next = h.refresh(); h.respond(1, [task(), { ...task('RUNNING'), id: 'task-2' }]); await next;
      assert.equal(h.document.activeElement.dataset.workerControl, control);
      assert.equal(h.document.activeElement.closest('[data-task-id]').dataset.taskId, 'task-1');
      assert.equal(h.history.querySelectorAll('[data-task-id]')[0].open, true);
    });
  }
  it('falls back to the same task summary when a retried button disappears', async () => {
    const h = harness(), first = h.refresh(); h.respond(0, [task()]); await first;
    h.history.querySelectorAll('[data-worker-control]').find(n => n.dataset.workerControl === 'retry')!.focus();
    const next = h.refresh(); h.respond(1, [task('RUNNING')]); await next;
    assert.equal(h.document.activeElement.dataset.workerControl, 'summary');
  });
  it('shows active progress without inventing a percentage and exposes completion', async () => {
    const h = harness(), running = h.refresh(); h.respond(0, [task('RUNNING')]); await running;
    const progress: any = h.elements.progress;
    assert.equal(progress.hidden, false);
    assert.equal(progress.querySelector('progress').value, undefined);
    assert.match(progress.querySelector('p').textContent, /执行中/);
    const done = h.refresh(); h.respond(1, [task('SUCCEEDED')]); await done;
    assert.equal(progress.querySelector('progress').value, 1);
    assert.match(progress.querySelector('p').textContent, /已完成/);
  });
  it('renders only server presentation fields, never raw provider diagnostics or JSON', async () => {
    const h = harness(), first = h.refresh(); h.respond(0, [task()]); await first;
    const text = (node: any): string => node.textContent + node.children.map(text).join('');
    assert.match(text(h.history), /请重新扫码登录/);
    assert.match(text(h.history), /实际结果/);
    assert.doesNotMatch(text(h.history), /get_feed_detail|127\.0\.0\.1|raw provider payload|技术明细/);
  });
  it('restores explicit retry focus even when disabling blurs and an older GET is in flight', async () => {
    const h = harness(), initial = h.refresh(); h.respond(0, [task()]); await initial;
    const retry = h.history.querySelectorAll('[data-worker-control]').find(n => n.dataset.workerControl === 'retry')!;
    retry.focus();
    const older = h.refresh();
    const clicked = h.click(retry);
    assert.equal(h.document.activeElement, null, 'native disabled control can lose focus');
    h.respond(2, []); // accepted POST retry while older GET remains unresolved
    await clicked;
    h.respond(1, [task()]);
    for (let n = 0; n < 8 && h.requests.length < 4; n++) await Promise.resolve();
    assert.equal(h.requests.length, 4, 'explicit retry retains a follow-up GET');
    h.respond(3, [task('RUNNING')]);
    await older;
    assert.equal(h.document.activeElement.dataset.workerControl, 'summary');
    assert.equal(h.document.activeElement.closest('[data-task-id]').dataset.taskId, 'task-1');
  });
  it('restores the initiating retry button after an API error', async () => {
    const h = harness(), initial = h.refresh(); h.respond(0, [task()]); await initial;
    const retry = h.history.querySelectorAll('[data-worker-control]').find(n => n.dataset.workerControl === 'retry')!;
    retry.focus();const clicked = h.click(retry);
    h.requests[1]({ ok: false, json: async () => ({ error: { display_message: '请先启用 Worker' } }) });
    await clicked;
    assert.equal(retry.disabled, false);
    assert.equal(h.document.activeElement, retry);
  });

});

it('opens the task linked from the global tray without expanding other records', async () => {
  const h = harness('#task-task-1');
  const pending = h.refresh(); h.respond(0, [task(), { ...task(), id: 'task-2' }]); await pending;
  assert.equal(h.history.querySelectorAll('[data-task-id]')[0].open, true);
  assert.equal(h.history.querySelectorAll('[data-task-id]')[1].open, false);
});
