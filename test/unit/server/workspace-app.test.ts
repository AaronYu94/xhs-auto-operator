import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRuntime } from '../../../src/app/bootstrap.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { workspaceBuilt, workspaceData } from '../../../src/server/workspace-app.ts';
import { startServer } from '../../../src/server/app.ts';
import { loadDealerFixture } from '../../helpers/fixtures.ts';

it('live workspace requires authentication, scopes records, and never exports connection secrets', async () => {
  const runtime = await createRuntime(loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', CONSOLE_PASSWORD: 'test-password', SESSION_SECRET: 'workspace-test-secret-longer-than-32-chars', SCHEDULER_ENABLED: 'false', LOG_LEVEL: 'silent' }));
  loadDealerFixture(runtime.ctx);
  const account = runtime.ctx.db.table('xhs_accounts').findMany()[0]!;
  runtime.ctx.db.table('xhs_accounts').update(account.id, { mcp_endpoint_url: 'http://PRIVATE_ENDPOINT' });
  const server = await startServer(runtime, { host: '127.0.0.1', port: 0 });
  try {
    assert.equal((await fetch(server.url + '/api/workspace')).status, 401);
    assert.equal((await fetch(server.url + '/workspace', { redirect: 'manual' })).status, 303);
    const login = await fetch(server.url + '/login', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded','x-console-request':'1'}, body:new URLSearchParams({ name:'测试', password:'test-password', next:'/workspace' }).toString() });
    const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0]! };
    const res = await fetch(server.url + '/api/workspace?dealer=' + account.dealer_id, { headers });
    assert.equal(res.status, 200);
    if (workspaceBuilt()) {
      const home = await fetch(server.url + '/workspace', { headers });
      const html = await home.text();
      assert.match(html, /id="root"/);
      const initial = html.match(/id="workspace-initial-data">([\s\S]*?)<\/script>/)?.[1];
      assert.ok(initial, 'initial data avoids removing the navigation during a second network request');
      assert.equal(JSON.parse(initial).live, true);
      assert.doesNotMatch(initial, /PRIVATE_ENDPOINT|mcp_auth_token|mcp_endpoint_url/);
      const asset = html.match(/src="([^"]+\.js)"/)?.[1];
      assert.ok(asset);
      assert.equal((await fetch(server.url + asset)).status, 200);
      assert.doesNotMatch(html, /snapshot-data/);
    }
    const payload = await res.json() as { live:boolean; dealer:{id:string}; accounts:{id:string}[]; posts:unknown[] };
    assert.equal(payload.live, true);
    assert.equal(payload.dealer.id, account.dealer_id);
    assert.deepEqual(payload.accounts.map(a=>a.id).sort(), runtime.ctx.db.table('xhs_accounts').findMany({dealer_id:account.dealer_id}).map(a=>a.id).sort());
    assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_ENDPOINT|PRIVATE_TOKEN|mcp_auth_token|mcp_endpoint_url/);
    assert.equal((await fetch(server.url + '/api/workspace?dealer=missing', { headers })).status, 404);
    assert.equal(runtime.ctx.db.table('workflow_runs').count(), 0, 'reading workspace starts no workflows');
  } finally { await server.close(); await runtime.close(); }
});

 it('omits removed account instances from current resources while preserving historical rows', async () => {
  const runtime = await createRuntime(loadConfig({ APP_ENV: 'test', DATABASE_PATH: ':memory:', SCHEDULER_ENABLED: 'false', LOG_LEVEL: 'silent' }));
  try {
    loadDealerFixture(runtime.ctx);
    const account = runtime.ctx.db.table('xhs_accounts').findMany()[0]!;
    runtime.ctx.db.table('xhs_accounts').update(account.id, { removed_at: runtime.ctx.clock.iso(), status: 'disabled' });
    const data = workspaceData(runtime.ctx, account.dealer_id);
    assert.ok(!data.accounts.some(a => a.id === account.id));
    assert.ok(runtime.ctx.db.table('xhs_accounts').get(account.id), 'historical identity is retained');
    assert.ok(data.accounts.every(a => a.status !== undefined));
  } finally { await runtime.close(); }
});
