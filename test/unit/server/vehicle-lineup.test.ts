import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey } from '../../helpers/fixtures.ts';
import { vehiclesPage } from '../../../src/server/pages/vehicles.ts';
import { listVehicleCards, vehicleContext } from '../../../src/skills/operations/vehicle-brain/index.ts';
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
    const lineup = vehicleLineup(ctx, dealer);
    assert.equal(lineup.priced, 0);
    assert.equal(lineup.imageYears, 1);
    assert.equal(lineup.assetOnly[0]?.model, 'X5');
    const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
    const rc = { query: new URLSearchParams({ dealer: id }), params: {}, req: { headers: {} }, operator: 'op', path: '/setup' } as unknown as RequestContext;
    const html = String(setupPage(env, rc).html);
    assert.match(html, /已有 1 个年款的图片（BMW X5 · 2026），还没填写车型价格/);
    assert.doesNotMatch(html, /还没有车型，Rovi 现在没有任何真实数据可用/);
    assert.match(html, /class="rv-note"/);
  } finally { ctx.db.close(); }
});

it('coverage keeps brand/model/year identity, operating-brand scope and stock evidence independent', () => {
  const ctx = createTestContext();
  try {
    const id = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(id);
    const base = ctx.db.table('vehicles').findMany({group_id:dealer.group_id})[0]!;
    ctx.db.run('DELETE FROM inventory');
    ctx.db.run('DELETE FROM vehicles');
    for (const [key, brand, year, trim, archived] of [
      ['v1','BMW',2026,'A',null], ['v2','宝马',2026,'B',null],
      ['v3','BMW',2025,'A',null], ['v4','Audi',2026,'A',null],
      ['v5','BMW',2024,'A',ctx.clock.iso()],
    ] as const) ctx.db.table('vehicles').insert({...base,id:key,brand,model:'Same',model_zh:'同名',model_year:year,trim,msrp:key==='v3'?0:100000,current_price:null,archived_at:archived});
    ctx.db.table('inventory').insert({id:'inv_zero',dealer_id:id,vehicle_id:'v1',vin:null,exterior_color:'白',interior_color:'',status:'in_stock',quantity:0,list_price:null,source:'test',updated_at:ctx.clock.iso()});
    ctx.db.table('inventory').insert({id:'inv_reserved',dealer_id:id,vehicle_id:'v2',vin:null,exterior_color:'白',interior_color:'',status:'reserved',quantity:1,list_price:null,source:'test',updated_at:ctx.clock.iso()});
    for (const [key,brand,year] of [['r1','BMW',2026],['r2','BMW',2025],['r3','BMW',2024],['r4','Audi',2026]] as const) ctx.db.run("INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES (?,?,?,'Same',?,'front','photo',?, 'p','/tmp/a.jpg',?)",key,dealer.group_id,brand,year,key,ctx.clock.iso());
    const lineup = vehicleLineup(ctx,dealer);
    assert.equal(lineup.models,1);
    assert.equal(lineup.years,2);
    assert.equal(lineup.priced,3);
    assert.equal(lineup.imageModels,1);
    assert.equal(lineup.imageYears,3);
    assert.deepEqual(lineup.assetOnly.map(a=>a.model_year),[2024]);
    assert.equal(lineup.missingPrice,1);
    assert.equal(lineup.missingInventory,1);
    const cards=listVehicleCards(ctx,id);
    assert.equal(cards.find(c=>c.vehicle.id==='v1')?.inventory_recorded,true);
    assert.equal(cards.find(c=>c.vehicle.id==='v2')?.inventory_recorded,true);
    assert.equal(cards.find(c=>c.vehicle.id==='v3')?.inventory_recorded,false);
    assert.equal(listVehicleCards(ctx,id,{model:'Same',model_year:2026}).length,2);
    assert.equal(listVehicleCards(ctx,id,{brand:'Audi'}).length,0);
    assert.throws(()=>listVehicleCards(ctx,id,{model_year:NaN}));
    assert.doesNotMatch(vehicleContext(cards).text,/指导价 0元/);
    const env = {runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
    const request=(params:Record<string,string>)=>({query:new URLSearchParams({dealer:id,...params}),params:{},req:{headers:{}},operator:'op',path:'/vehicles'}) as unknown as RequestContext;
    const before=ctx.db.table('vehicles').findMany({group_id:dealer.group_id});
    const html=String(vehiclesPage(env,request({add_brand:'BMW',add_model:'Same',add_year:'2024'})).html);
    const form=html.match(/<details class="vehicle-adder"[\s\S]*?<\/details>/)?.[0] ?? '';
    assert.match(form,/ open/);
    assert.match(form,/name="model"[^>]*value="Same"/);
    assert.match(form,/name="model_year"[^>]*value="2024"/);
    assert.doesNotMatch(form,/name="(?:msrp|current_price|trim)"[^>]*value="[^\"]+"/);
    assert.doesNotMatch(form,/name="(?:stock|quantity)"/);
    assert.match(html,/已登记库存 · 暂无可售现车/);
    assert.match(html,/新建竞品寻客任务/);
    assert.deepEqual(ctx.db.table('vehicles').findMany({group_id:dealer.group_id}),before);
    const filtered=String(vehiclesPage(env,request({brand:'BMW',model:'Same',year:'2025'})).html);
    assert.match(filtered,/价格待补充/);
    assert.doesNotMatch(filtered,/veh-price">0/);
    const foreign=String(vehiclesPage(env,request({add_brand:'Audi',add_model:'Same',add_year:'2026'})).html);
    assert.doesNotMatch(foreign.match(/<details class="vehicle-adder"[^>]*>/)?.[0] ?? '',/ open/);
    const archived=String(vehiclesPage(env,request({archived:'1'})).html);
    assert.match(archived,/2024 年款 · 1 配置/);
    ctx.db.table('dealers').update(id,{brands:['宝马','Audi']});
    const multi=vehicleLineup(ctx,ctx.db.table('dealers').require(id));
    assert.equal(multi.models,2,'same model name in distinct operating brands stays distinct');
    assert.equal(multi.years,3);
    assert.equal(multi.imageModels,2);
    assert.equal(multi.imageYears,4);
  } finally {ctx.db.close();}
});

it('normalized material groups prefill the actual year identity across raw spelling differences', () => {
  const ctx = createTestContext();
  try {
    const id = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
    const dealer = ctx.db.table('dealers').require(id);
    for (const [key,brand,model,year] of [['upper','BMW','X5',2026],['lower','宝马','x5',2025]] as const) {
      ctx.db.run("INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES (?,?,?,?,?,'front','photo',?,'p','/tmp/a.jpg',?)",key,dealer.group_id,brand,model,year,key,ctx.clock.iso());
    }
    const env = {runtime:{ctx,config:{warnings:[]}},options:{auth_enabled:true}} as unknown as PageEnv;
    const count=ctx.db.table('vehicles').count();
    for (const [year,actual] of [['2026','X5'],['2025','x5']]) {
      const rc={query:new URLSearchParams({dealer:id,add_brand:'宝马',add_model:'x5',add_year:year}),params:{},req:{headers:{}},operator:'op',path:'/vehicles'} as unknown as RequestContext;
      const html=String(vehiclesPage(env,rc).html);
      const form=html.match(/<details class="vehicle-adder"[\s\S]*?<\/details>/)?.[0] ?? '';
      assert.match(form,/ open/);
      assert.ok(form.includes(`name="model" required maxlength="40" value="${actual}"`));
      assert.ok(form.includes(`name="model_year" value="${year}"`));
      assert.doesNotMatch(form,/name="(?:msrp|current_price|trim)"[^>]*value="[^\"]+"/);
      assert.doesNotMatch(form,/name="(?:stock|quantity)"/);
    }
    assert.equal(ctx.db.table('vehicles').count(),count);
  } finally {ctx.db.close();}
});
