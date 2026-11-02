/**
 * 在售车型 page: the line-up as photo cards, and one card page where facts and AI-written prose stay visibly apart.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RequestContext } from '../../../src/server/http.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import { vehicleDetailPage, vehiclesPage } from '../../../src/server/pages/vehicles.ts';
import { archiveVehicle, updateVehicle } from '../../../src/skills/operations/vehicle-brain/index.ts';
import { createTestContext, type TestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, vehicleIdByKey } from '../../helpers/fixtures.ts';

const env = (ctx: TestContext) => ({ runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } }) as unknown as PageEnv;
const rc = (query: Record<string, string>, params: Record<string, string> = {}) =>
  ({ query: new URLSearchParams(query), params, req: { headers: {} }, operator: 'op' }) as unknown as RequestContext;

function setup(): { ctx: TestContext; hz: string; i3: string } {
  const ctx = createTestContext();
  const summary = loadDealerFixture(ctx);
  return { ctx, hz: dealerIdByKey(summary, 'hz-bmw'), i3: vehicleIdByKey(summary, 'i3-edrive35l') };
}

describe('在售车型 page', () => {
  it('lists the line-up with real prices, stock and what still needs AI material', () => {
    const { ctx, hz } = setup();
    const html = String(vehiclesPage(env(ctx), rc({ dealer: hz })).html);
    assert.match(html, /宝马i3/);
    assert.match(html, /35\.39万/);
    assert.match(html, /现车 3 台/);
    assert.match(html, /未添加介绍/);
    assert.match(html, /批量导入/);
    assert.doesNotMatch(html, /检索/, '页面上不出现「检索」这类技术词');
    assert.doesNotMatch(html.split('veh-grid')[1] ?? '', /已归档/, '没有归档车型时卡片上不显示归档标记');
  });

  it('keeps store totals and recovery when a search matches nothing', () => {
    const { ctx, hz } = setup();
    const full = String(vehiclesPage(env(ctx), rc({ dealer: hz })).html);
    const empty = String(vehiclesPage(env(ctx), rc({ dealer: hz, q: 'no-such-car' })).html);
    const total = full.match(/class="veh-stat-row">([\s\S]*?)<\/span><\/span>/)?.[0];
    assert.ok(total);
    assert.equal(empty.match(/class="veh-stat-row">([\s\S]*?)<\/span><\/span>/)?.[0], total);
    assert.match(empty, /匹配 0 条配置/);
    assert.match(empty, /清除搜索/);
  });

  it('preserves search context in a card and exposes an initially closed editor', () => {
    const { ctx, hz, i3 } = setup();
    const list = String(vehiclesPage(env(ctx), rc({ dealer: hz, q: 'i3' })).html);
    assert.match(list, /q=i3/);
    const detail = String(vehicleDetailPage(env(ctx), rc({ dealer: hz, q: 'i3' }, { id: i3 })).html);
    assert.match(detail, /返回车型列表/);
    assert.match(detail, /q=i3/);
    assert.match(detail, /<details class="panel stack" id="vehicle-edit">/);
  });

  it('an archived trim moves to its own tab instead of disappearing', () => {
    const { ctx, hz, i3 } = setup();
    archiveVehicle(ctx, i3, 'operator:li');
    const live = String(vehiclesPage(env(ctx), rc({ dealer: hz })).html);
    assert.doesNotMatch(live.split('veh-grid')[1] ?? '', /eDrive35L/);
    const archived = String(vehiclesPage(env(ctx), rc({ dealer: hz, archived: '1' })).html);
    assert.match(archived, /eDrive35L/);
    assert.match(archived, /已归档/);
    assert.doesNotMatch(archived.split('veh-grid')[1] ?? '', /530Li/, '归档页只显示归档车型，不再混进在售车型');
  });

  it('the card page separates 事实 from 介绍文案 and offers the AI button', () => {
    const { ctx, hz, i3 } = setup();
    updateVehicle(
      ctx,
      i3,
      {
        current_price: 333_900,
        description: '城市通勤的纯电轿车',
        target_customers: ['第一次买电车的家庭'],
        faqs: [{ question: '充电方便吗？', answer: '支持快充。' }],
        competitors: [{ name: '特斯拉 Model 3', note: '内饰更传统' }],
        content_angles: ['通勤党的一周'],
      },
      'operator:li',
    );
    const html = String(vehicleDetailPage(env(ctx), rc({ dealer: hz }, { id: i3 })).html);
    assert.match(html, /事实/);
    assert.match(html, /介绍文案/);
    assert.match(html, /33\.39万/);
    assert.match(html, /35\.39万/, '指导价仍然显示');
    assert.match(html, /续航/);
    assert.match(html, /白 \/ 红/);
    assert.match(html, /i3 36期0息/);
    assert.match(html, /第一次买电车的家庭/);
    assert.match(html, /充电方便吗？/);
    assert.match(html, /特斯拉 Model 3/);
    assert.match(html, /data-rovi="button"[^>]*data-url="\/api\/vehicles\/[^"]+\/generate"[^>]*>让 Rovi 写一份介绍/);
    assert.match(html, /\/api\/vehicles\/[^"]+\/archive/);
  });

  it('a trim with no stock says so on its card', () => {
    const ctx = createTestContext();
    const summary = loadDealerFixture(ctx);
    const hz = dealerIdByKey(summary, 'hz-bmw');
    const html = String(vehicleDetailPage(env(ctx), rc({ dealer: hz }, { id: vehicleIdByKey(summary, '5series-530li') })).html);
    assert.match(html, /未登记车源/);
    assert.match(html, /未登记现车库存/);
  });
});

it('edits guide and sale prices in ten-thousands while preserving yuan-valued records', () => {
  const {ctx,hz,i3}=setup();
  try {
    updateVehicle(ctx,i3,{current_price:333900},'test');
    const html=String(vehicleDetailPage(env(ctx),rc({dealer:hz},{id:i3})).html);
    assert.match(html,/厂商指导价（万元）/);
    assert.match(html,/name="msrp" data-type="wan" value="35.39"/);
    assert.match(html,/name="current_price" data-type="wan" value="33.39"/);
    assert.equal(ctx.db.table('vehicles').require(i3).current_price,333900);
    assert.doesNotMatch(html,/这台电脑上的图片文件位置/);
  } finally {ctx.db.close();}
});

it('adds a priced trim in place and keeps one edit and one shared material section', () => {
  const {ctx,hz,i3}=setup();
  try {
    const list=String(vehiclesPage(env(ctx),rc({dealer:hz})).html);
    assert.match(list,/details class="vehicle-adder" id="vehicle-add"/);
    assert.match(list,new RegExp('data-api="/api/dealers/'+hz+'/vehicles"'));
    assert.match(list,/name="current_price"[^>]*data-type="wan"/);
    assert.doesNotMatch(list,/href="[^\"]*setup[^\"]*#vehicle-add"/);
    const detail=String(vehicleDetailPage(env(ctx),rc({dealer:hz},{id:i3})).html);
    assert.equal((detail.match(/id="vehicle-edit"/g)||[]).length,1);
    assert.equal((detail.match(/href="#vehicle-edit"/g)||[]).length,0);
    assert.equal((detail.match(/id="reference-library"/g)||[]).length,1);
    assert.doesNotMatch(detail,/车型图片素材 ·/);
  } finally {ctx.db.close();}
});


it('groups explicit series above model/year/trims and retains series navigation', () => {
  const {ctx,hz,i3}=setup();
  try {
    const before=String(vehiclesPage(env(ctx),rc({dealer:hz})).html);
    assert.doesNotMatch(before,/veh-series-group/);
    updateVehicle(ctx,i3,{series:'A 系列'},'test');
    const list=String(vehiclesPage(env(ctx),rc({dealer:hz,series:'A 系列'})).html);
    assert.match(list,/veh-series-group/);
    assert.match(list,/宝马 · A 系列/);
    assert.match(list,/veh-model-group/);
    assert.match(list,/年款 · 1 配置/);
    assert.match(list,/name="series"/);
    assert.doesNotMatch(list.split('veh-series-group')[1] ?? '',/530Li/);
    const detail=String(vehicleDetailPage(env(ctx),rc({dealer:hz,series:'A 系列'},{id:i3})).html);
    assert.match(detail,/series=A/);
    assert.match(detail,/name="series" value="A 系列"/);
    const missing=String(vehiclesPage(env(ctx),rc({dealer:hz,series:'不存在'})).html);
    assert.match(missing,/没有匹配的车型/);
    assert.match(missing,/清除搜索/);
  } finally {ctx.db.close();}
});
