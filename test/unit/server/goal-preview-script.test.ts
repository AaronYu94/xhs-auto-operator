import assert from 'node:assert/strict';
import { it } from 'node:test';
import { CONSOLE_JS } from '../../../src/server/assets.ts';
import { GOAL_PREVIEW_JS } from '../../../src/server/goal-preview-js.ts';

it('the delivered suggestion handler invalidates the shared preview exactly like typing', () => {
  class Input extends EventTarget {
    value = '浙江岚图客户';
    focused = false;
    focus() { this.focused = true; }
  }
  const input = new Input();
  const result = { textContent: '确认范围：浙江岚图', replaceChildren() { this.textContent = ''; } };
  const form = { elements: { text: input, dealer_id: { value: 'dealer' } }, querySelector: () => result, addEventListener() {} };
  const document = { querySelector: (selector: string) => selector === 'form[data-goal-preview]' ? form : input };
  new Function('document', 'location', 'history', GOAL_PREVIEW_JS)(document, { search: '' }, {});
  let bubbling = false;
  input.addEventListener('input', e => { bubbling = e.bubbles; });
  // Execute the handler actually served to browsers, with the shared preview's real input listener installed.
  const start = CONSOLE_JS.indexOf("if (action === 'suggest')");
  const end = CONSOLE_JS.indexOf("if (action === 'qr-login')", start);
  new Function('action', 'e', 'el', 'document', CONSOLE_JS.slice(start, end))('suggest', { preventDefault() {} }, { dataset: { target: '#st-command-input' }, textContent: '广西问界客户' }, document);
  assert.equal(input.value, '广西问界客户');
  assert.equal(result.textContent, '');
  assert.equal(input.focused, true);
  assert.equal(bubbling, true);
});
