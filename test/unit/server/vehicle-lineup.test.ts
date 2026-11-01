import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../../helpers/fixtures.ts';
import { vehicleLineup } from '../../../src/server/vehicle-reference-library.ts';
import { setupPage } from '../../../src/server/pages/setup.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import type { RequestContext } from '../../../src/server/http.ts';

it('a store with car pictures but no prices is told what is missing, not that it has no cars', () => {
  const ctx = createTestContext();
  try {
    const id = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(id);
    ctx.db.run('DELETE FROM vehicles');
    ctx.db.run(
      "INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES ('ref_a',?,?,'X5',2026,'front','photo','u1','p','/tmp/a.jpg',?)",
      dealer.group_id, dealer.brands[0], ctx.clock.iso(),
    );
    assert.deepEqual(vehicleLineup(ctx, dealer), { priced: 0, pictured: ['X5'] });
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: id }), params: {}, req: { headers: {} }, operator: 'op', path: '/setup' } as unknown as RequestContext;
    const html = String(setupPage(env, rc).html);
    assert.match(html, /已有 1 款车型的图片（X5），还没填价格和现车/);
    assert.doesNotMatch(html, /还没有车型，Rovi 现在没有任何真实数据可用/);
    assert.match(html, /class="rv-note"/);
  } finally { ctx.db.close(); }
});
