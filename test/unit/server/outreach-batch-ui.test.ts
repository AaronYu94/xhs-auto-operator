import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { CONVERSATION_JS } from '../../../src/server/conversation-js.ts';
import { CONVERSATION_CSS } from '../../../src/server/conversation-css.ts';

for (const status of ['applied', 'blocked']) it(`batch ${status} results preserve identity and refresh detail, heading, list, position and next navigation together`, async () => {
  const handlers = new Map<string, ((event: unknown) => unknown)[]>();
  const old = new Map<string, any>();
  const replacements = new Map<string, any>();
  const selectors = ['.im-list-head', '.im-tabs', '.im-people', '.cv-list-footer', '.im > .im-main'];
  for (const selector of selectors) {
    old.set(selector, { replaceWith: (node: unknown) => old.set(selector, node) });
    replacements.set(selector, { updated: selector });
  }
  const resultText = { textContent: '' };
  const row = { dataset: {} as Record<string, string>, hidden: false, querySelector: () => resultText };
  const input = { checked: true, disabled: false, dataset: { id: 'item', version: 'old', token: 'snapshot' }, closest: (selector: string) => selector === '[data-completed]' ? (row.dataset.completed ? row : null) : row };
  const feedback = { textContent: '', hidden: true, focus() {}, replaceChildren() {}, append() {} };
  const execute = { disabled: false, hidden: false, closest: () => null };
  const preview = { dataset: { batchPreview: 'approve' }, closest: (selector: string) => selector === '[data-batch-preview]' ? preview : null };
  const count = { textContent: '' };
  const im = { className: 'im has-open' };
  const page = {
    dataset: { dealer: 'dealer', next: '/old-next', review: '1' } as Record<string, string>,
    addEventListener: (kind: string, handler: (event: unknown) => unknown) => handlers.set(kind, [...handlers.get(kind) ?? [], handler]),
    querySelector: (selector: string): any => ({ '[data-batch-feedback]': feedback, '[data-batch-execute]': execute, '[data-batch-count]': count, '.im': im }[selector] ?? old.get(selector) ?? null),
    querySelectorAll: (selector: string): any[] => selector === '[data-batch-select]' ? [input] : selector === '.cv-batch button,.cv-batch input' ? [input, execute] : [],
  };
  const freshPage = { dataset: { next: '/current-next', review: '1' }, querySelector: (selector: string) => selector === '.im' ? { className: 'im' } : replacements.get(selector) };
  let requests = 0;
  runInNewContext(CONVERSATION_JS, {
    document: { querySelector: () => page, addEventListener() {}, createElement: () => ({ textContent: '' }) },
    window: { dispatchEvent() {} }, CustomEvent: class {}, Element: class {}, WeakMap, setTimeout,
    location: { href: '/conversations?filter=review' },
    fetch: async () => ++requests === 1 ? { ok: true, status: 200, json: async () => ({ results: [{ id: 'item', status, reason: status === 'blocked' ? '请核对' : undefined }] }) } : { ok: true, text: async () => 'fresh page' },
    DOMParser: class { parseFromString() { return { querySelector: () => freshPage }; } },
  });
  // Open the review-only preview, then submit. The blocked selection and result ledger remain.
  for (const handler of handlers.get('click') ?? []) await handler({ target: preview });
  for (const handler of handlers.get('click') ?? []) await handler({ target: execute });
  assert.equal(requests, 2);
  for (const selector of selectors) assert.equal(old.get(selector), replacements.get(selector));
  assert.equal(page.dataset.next, '/current-next');
  assert.equal(im.className, 'im');
  assert.equal(input.checked, status === 'blocked');
  assert.equal(input.disabled, status === 'applied');
  assert.match(resultText.textContent, status === 'blocked' ? /未通过检查.*请核对/ : /已完成/);
  assert.equal(feedback.hidden, false);
  assert.doesNotMatch(CONVERSATION_CSS, /\[data-completed\]\s+\[data-batch-description\]\s*\{[^}]*display\s*:\s*none/);
});

it('a reply fetch interruption freezes send, registration and copy/paste until refresh', async () => {
  const handlers: ((event: unknown) => unknown)[] = [];
  const control = (action = ''): any => ({ dataset: { conversationAction: action }, disabled: false, hidden: false, textContent: action,
    setAttribute() {}, removeAttribute(name: string) { delete this[name]; }, closest(selector: string) { return selector === '[data-conversation-action]' && action ? this : selector === '[data-reply-draft]' ? draft : null; } });
  const send = control('send'), approve = control('approve'), manual = control('mark-sent'), confirm = control('confirm-manual'), copy = control(), paste = control();
  paste.href = 'https://www.xiaohongshu.com/explore'; send.dataset.url = '/api/messages/msg/send';
  const controls = [send, approve, manual, confirm, copy];
  const input = { value: '欢迎到店看看。', readOnly: false, setCustomValidity() {}, reportValidity: () => true };
  const feedback = { hidden: true, textContent: '', replaceChildren() {}, append() {}, focus() {} };
  const confirmation = { hidden: true };
  const warning = { hidden: true };
  const draft: any = { dataset: { replyState: 'manual' }, setAttribute() {}, removeAttribute() {},
    querySelector: (selector: string) => ({ textarea: input, '.cv-reply-feedback': feedback, '.cv-manual-confirm': confirmation, '.cv-edit-warning': warning, '[data-conversation-action=mark-sent]': manual }[selector]),
    querySelectorAll: (selector: string) => selector === 'button' ? controls : selector === '[data-conversation-action],[data-reply-copy]' ? controls : selector === '[data-reply-copy],[data-reply-paste]' ? [copy, paste] : [] };
  const page = { dataset: {}, addEventListener: (kind: string, handler: (event: unknown) => unknown) => { if (kind === 'click') handlers.push(handler); },
    querySelector: () => null, querySelectorAll: (selector: string) => selector === '[data-reply-draft]' ? [draft] : [] };
  let requests = 0;
  runInNewContext(CONVERSATION_JS, { document: { querySelector: () => page, addEventListener() {}, createElement: () => ({}) },
    location: { href: '/conversations/conv' }, WeakMap, TypeError, fetch: async () => { requests++; throw new TypeError('network lost'); } });
  for (let click = 0; click < 3; click++) for (const handler of handlers) await handler({ target: send });
  assert.equal(requests, 1);
  assert.equal(draft.dataset.replyUncertain, 'true');
  assert.equal(input.readOnly, true);
  for (const button of controls) assert.equal(button.disabled, true);
  assert.equal(copy.hidden, true); assert.equal(paste.hidden, true); assert.equal(paste.href, undefined);
  assert.equal(confirmation.hidden, true);
});
