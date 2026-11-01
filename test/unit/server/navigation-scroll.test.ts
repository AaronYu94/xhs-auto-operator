import { it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { NAVIGATION_INIT } from '../../../src/server/navigation-init.ts';

it('saves the effective position before navigation after the browser clamps a collapsed rail', () => {
  const saved = new Map([['st_nav_scroll', '63']]);
  const storage = { getItem: (key: string) => saved.get(key), setItem: (key: string, value: string) => saved.set(key, value) };
  function mount(maxScroll: number) {
    const events = new Map<string, () => void>();
    let position = 0;
    const nav = {
      get scrollTop() { return position; },
      set scrollTop(value: number) { position = Math.max(0, Math.min(value, maxScroll)); },
      addEventListener: (name: string, callback: () => void) => events.set(name, callback),
    };
    runInNewContext(NAVIGATION_INIT, {
      document: { querySelectorAll: () => [], querySelector: () => nav },
      sessionStorage: storage,
      window: { addEventListener: (name: string, callback: () => void) => events.set(name, callback) },
    });
    return { nav, events };
  }
  const collapsed = mount(0);
  assert.equal(collapsed.nav.scrollTop, 0);
  collapsed.events.get('click')!(); // No scroll event is required: the rail may already have been at zero.
  assert.equal(saved.get('st_nav_scroll'), '0');
  const expanded = mount(100);
  assert.equal(expanded.nav.scrollTop, 0);
  expanded.nav.scrollTop = 42;
  expanded.events.get('pagehide')!();
  assert.equal(mount(100).nav.scrollTop, 42); // Genuine user scrolling still survives a full-page navigation.
});
