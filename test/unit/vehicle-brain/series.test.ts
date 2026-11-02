import assert from 'node:assert/strict';
import { it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../../src/db/schema.ts';
import { addVehicle } from '../../../src/operator/onboarding.ts';
import { exportDealerBrainBundle } from '../../../src/server/api/dealers.ts';
import { importDealerBrain, parseDealerBrainBundle } from '../../../src/skills/operations/dealer-brain/bundle.ts';
import { importVehicles, listVehicleCards, parseVehicleRows, updateVehicle } from '../../../src/skills/operations/vehicle-brain/index.ts';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, vehicleIdByKey } from '../../helpers/fixtures.ts';

it('migration 22 leaves existing catalog identity and prices intact with null series', () => {
  const db = new DatabaseSync(':memory:');
  try {
    for (const m of MIGRATIONS.filter(m => m.version < 22)) db.exec(m.sql);
    db.exec("INSERT INTO dealer_groups VALUES ('g','Test','now')");
    db.exec("INSERT INTO vehicles (id,group_id,brand,brand_zh,model,model_zh,trim,model_year,msrp,specs,highlights,aliases,source,updated_at) VALUES ('v','g','B','B','M','M','T',2026,100000,'{}','[]','[]','test','now')");
    db.exec(MIGRATIONS.find(m => m.version === 22)!.sql);
    assert.deepEqual({...db.prepare('SELECT series,msrp,model FROM vehicles').get()}, {series:null,msrp:100000,model:'M'});
  } finally { db.close(); }
});

it('series create, edit, clear and imports preserve duplicate identity and export', () => {
  const ctx = createTestContext();
  try {
    const seed = loadDealerFixture(ctx);
    const dealer = dealerIdByKey(seed, 'hz-bmw');
    const row = {brand:'BMW',model:'Test',trim:'Base',model_year:2026,msrp:100000,series:' A '};
    const created = addVehicle(ctx,dealer,row,'test');
    assert.equal(created.series,'A');
    assert.throws(() => addVehicle(ctx,dealer,{...row,series:'B'},'test'), /已存在/);
    assert.equal(updateVehicle(ctx,created.id,{series:' B '},'test').series,'B');
    assert.equal(updateVehicle(ctx,created.id,{series:'  '},'test').series,null);
    assert.throws(() => updateVehicle(ctx,created.id,{series:'a'.repeat(41)},'test'));
    assert.throws(() => addVehicle(ctx,dealer,{...row,model:'Bad',series:123},'test'));
    let imported = importVehicles(ctx,dealer,[row],'test',addVehicle);
    assert.equal(imported.updated,1);
    assert.equal(imported.vehicles[0].id,created.id);
    const csv = parseVehicleRows('品牌,系列,车型,配置,年款,指导价\nBMW,,Test,Base,2026,100000');
    imported = importVehicles(ctx,dealer,csv,'test',addVehicle);
    assert.equal(imported.vehicles[0].series,null);
    imported = importVehicles(ctx,dealer,[{...row,model:'New',series:'C'}],'test',addVehicle);
    assert.equal(imported.created,1);
    const exported = parseDealerBrainBundle(exportDealerBrainBundle(ctx,created.group_id));
    assert.equal(exported.vehicles.find(v => v.model === 'New')!.series,'C');
    const target = createTestContext();
    try {
      importDealerBrain(target,exported);
      assert.equal(target.db.table('vehicles').findOne({model:'New'})!.series,'C');
    } finally {target.db.close();}
  } finally {ctx.db.close();}
});

it('series filters never widen the dealer group or operating brands', () => {
  const ctx = createTestContext();
  try {
    const seed = loadDealerFixture(ctx);
    const dealer = dealerIdByKey(seed,'hz-bmw');
    const id = vehicleIdByKey(seed,'i3-edrive35l');
    updateVehicle(ctx,id,{series:'A'},'test');
    assert.deepEqual(listVehicleCards(ctx,dealer,{series:'A'}).map(c => c.vehicle.id),[id]);
    assert.equal(listVehicleCards(ctx,dealer,{series:'missing'}).length,0);
    const original = ctx.db.table('dealers').require(dealer);
    ctx.db.table('dealers').update(dealer,{brands:['Other']});
    assert.equal(listVehicleCards(ctx,dealer,{series:'A'}).length,0);
    ctx.db.table('dealers').update(dealer,{brands:original.brands});
    const group = ctx.db.table('dealer_groups').findMany()[0]!;
    ctx.db.table('dealer_groups').insert({...group,id:'other-group'});
    ctx.db.table('dealers').insert({...original,id:'other-dealer',group_id:'other-group'});
    assert.equal(listVehicleCards(ctx,'other-dealer',{series:'A'}).length,0);
  } finally {ctx.db.close();}
});


it('import rejects non-carried existing brands without mutation and accepts canonical aliases', () => {
  const ctx = createTestContext();
  try {
    const seed = loadDealerFixture(ctx);
    const dealer = dealerIdByKey(seed,'hz-bmw');
    const id = vehicleIdByKey(seed,'i3-edrive35l');
    updateVehicle(ctx,id,{series:'Original'},'test');
    const before = ctx.db.table('vehicles').require(id);
    const row = {brand:'宝马',model:before.model,trim:before.trim,model_year:before.model_year,msrp:before.msrp,series:'Changed'};
    ctx.db.table('dealers').update(dealer,{brands:['Other']});
    const refused = importVehicles(ctx,dealer,[row,{...row,model:'NewModel'}],'test',addVehicle);
    assert.equal(refused.updated,0);
    assert.equal(refused.created,0);
    assert.equal(refused.failed.length,2);
    assert.match(refused.failed[0].reason,/不在门店经营品牌/);
    assert.deepEqual(ctx.db.table('vehicles').require(id),before);
    assert.equal(ctx.db.table('vehicles').findOne({model:'NewModel'}),undefined);
    ctx.db.table('dealers').update(dealer,{brands:['BMW']});
    const allowed = importVehicles(ctx,dealer,[row],'test',addVehicle);
    assert.equal(allowed.updated,1);
    assert.deepEqual(allowed.failed,[]);
    assert.equal(allowed.vehicles[0].id,id);
    assert.equal(allowed.vehicles[0].series,'Changed');
  } finally {ctx.db.close();}
});
