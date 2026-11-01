import { it } from 'node:test';
import assert from 'node:assert/strict';
import { railFromRequest, themeFromRequest } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';
it('reads navigation preferences after session and other cookies without a wide-layout flash', () => {
  const rc = { req: { headers: { cookie: 'session=abc; st_theme=dark; st_rail=1' } } } as RequestContext;
  assert.equal(railFromRequest(rc), true);
  assert.equal(themeFromRequest(rc), 'dark');
  rc.req.headers.cookie = 'session=abc; st_rail=0; st_theme=light';
  assert.equal(railFromRequest(rc), false);
  assert.equal(themeFromRequest(rc), 'light');
});
