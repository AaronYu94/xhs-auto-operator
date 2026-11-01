import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../../tools/xhs-visible-login/main.go', import.meta.url), 'utf8');
const script = /const ownProfileScript = `([\s\S]*?)`/.exec(source)?.[1];
assert.ok(script);

function ownProfile(links: Array<{ textContent: string; href: string }>, origin = 'https://www.rednote.com'): string {
  return runInNewContext(`(${script})()`, {
    URL,
    location: { origin },
    document: { querySelectorAll: () => links },
  });
}

test('Rednote login requires a valid same-site own-profile navigation link', () => {
  const href = 'https://www.rednote.com/user/profile/1234567890abcdef12345678';
  assert.equal(ownProfile([{ textContent: ' 我 ', href }]), href);
  assert.equal(ownProfile([{ textContent: 'another author', href }]), '');
  assert.equal(ownProfile([{ textContent: '我', href: href.replace('www.rednote.com', 'evil.test') }]), '');
  assert.equal(ownProfile([{ textContent: '我', href: 'https://www.rednote.com/user/profile/undefined' }]), '');
  assert.equal(ownProfile([{ textContent: '我', href }], 'https://www.xiaohongshu.com'), '');
  assert.equal(ownProfile([]), '');
});
