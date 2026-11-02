import { referenceLibrary, vehicleLineup, dealerCarries, brandKey, vehicleIdentity } from '../vehicle-reference-library.ts';
/**
 * 在售车型: the store's line-up the way a dealer looks at it — photo cards, not a table row per price-list line.
 *
 * The list is the product line-up at a glance (cover, price, what it is, how many are on the ground). The detail page
 * is the full card: gallery, price, specs, colours and stock, finance, and the AI-written material that content,
 * private messages and replies all pull from. Facts and material are visually separate, because only one of them may
 * appear as a number in customer-facing text. The page says that in one line; the reasoning sits behind a 「?」.
 */
import type { Dealer, Offer, Vehicle } from '../../core/types.ts';
import { vehicleImageSrc } from '../api/media.ts';
import { listVehicleCards, getVehicleCard, powertrainLabel, type VehicleCard } from '../../skills/operations/vehicle-brain/index.ts';
import type { Reply, RequestContext } from '../http.ts';
import { queryString } from '../http.ts';
import { hint } from '../hint.ts';
import { cny, emptyState, esc, fmtTime, href, pill, sectionHead } from '../render.ts';
import { dealerTz, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

const OFFER_TYPE: Record<Offer['type'], string> = {
  cash_discount: '现金优惠',
  finance: '金融方案',
  lease: '租赁方案',
  trade_in: '置换',
  gift: '赠品',
  campaign: '活动',
};

const SPEC_LABEL: { key: string; label: string; unit: string }[] = [
  { key: 'range_km', label: '纯电续航', unit: '公里' },
  { key: 'combined_range_km', label: '综合续航', unit: '公里' },
  { key: 'motor_kw', label: '电机功率', unit: 'kW' },
  { key: 'battery_kwh', label: '电池', unit: '度' },
  { key: 'horsepower', label: '马力', unit: 'Ps' },
  { key: 'torque_nm', label: '扭矩', unit: 'N·m' },
  { key: 'zero_to_100_s', label: '零百加速', unit: '秒' },
  { key: 'seats', label: '座位', unit: '座' },
  { key: 'length_mm', label: '车长', unit: 'mm' },
  { key: 'wheelbase_mm', label: '轴距', unit: 'mm' },
  { key: 'fuel_l_per_100km', label: '百公里油耗', unit: 'L' },
];

/** The cover: a real photo when the store gave one and it can be displayed, else the model name on a plate. */
function cover(card: VehicleCard, cls = 'veh-cover'): string {
  const first = (card.vehicle.images ?? []).map((i) => vehicleImageSrc(i)).find(Boolean);
  if (first) return `<div class="${cls}" data-image-preview><span data-image-fallback hidden>图片暂未加载，请检查素材链接</span><img src="${esc(first)}" alt="${esc(card.display_name)}" loading="lazy"></div>`;
  const local = (card.vehicle.images ?? []).length > 0;
  return `<div class="${cls} is-empty"><span class="veh-cover-text">${esc(card.vehicle.model_zh)}</span>${local ? '<span class="veh-cover-note">已配置图片，暂无法预览</span>' : '<span class="veh-cover-note">尚未添加车型图片</span>'}</div>`;
}

function priceTag(card: VehicleCard): string {
  if (card.price.current === null && !(card.price.msrp > 0)) return '<span class="veh-price-note">价格待补充</span>';
  if (card.price.current === null) return `<span class="veh-price">${esc(cny(card.price.msrp))}</span><span class="veh-price-note">指导价</span>`;
  return `<span class="veh-price">${esc(cny(card.price.current))}</span><span class="veh-price-was">${esc(cny(card.price.msrp))}</span>${
    card.price.price_cut ? `<span class="veh-cut">↓${esc(cny(card.price.price_cut))}</span>` : ''
  }`;
}

function stockLine(card: VehicleCard): string {
  if (card.in_stock > 0) return `<span class="veh-stock is-on">现车 ${esc(card.in_stock)} 台</span>${card.in_transit > 0 ? `<span class="veh-stock">在途 ${esc(card.in_transit)}</span>` : ''}`;
  if (card.in_transit > 0) return `<span class="veh-stock">在途 ${esc(card.in_transit)} 台</span>`;
  return `<span class="veh-stock is-off">${card.inventory_recorded ? '已登记库存 · 暂无可售现车' : '未登记车源'}</span>`;
}

function specChips(vehicle: Vehicle, max = 4): string {
  const chips: string[] = [];
  const power = powertrainLabel(vehicle);
  if (power) chips.push(power);
  for (const s of SPEC_LABEL) {
    const value = vehicle.specs[s.key];
    if (typeof value === 'number' && chips.length < max) chips.push(`${s.label} ${value}${s.unit}`);
  }
  return chips.map((c) => `<span class="chip-neutral">${esc(c)}</span>`).join('');
}

/**
 * Two specs on one line, always the same two slots. Four chips of different lengths wrap differently on every card
 * and make a catalogue look ragged; a fixed line keeps every card the same height and scannable down the column.
 */
function specLine(vehicle: Vehicle): string {
  const parts: string[] = [];
  const power = powertrainLabel(vehicle);
  if (power) parts.push(power);
  for (const s of SPEC_LABEL) {
    const value = vehicle.specs[s.key];
    if (typeof value === 'number' && parts.length < 2) parts.push(`${s.label} ${value}${s.unit}`);
  }
  return parts.join(' · ');
}

function card(card_: VehicleCard, dealerId: string, query = '', archived = false, filters: Record<string, string | undefined> = {}): string {
  const veh = card_.vehicle;
  const foot = [
    card_.offers.length > 0 ? `${card_.offers.length} 条政策` : '',
    veh.knowledge_generated_at ? 'Rovi 已生成 · 待人工核对' : '未添加介绍',
  ].filter(Boolean);
  return `<a class="veh${card_.archived ? ' is-archived' : ''}" href="${esc(href(`/vehicles/${veh.id}`, { dealer: dealerId, ...filters, q: query || undefined, archived: archived ? '1' : undefined }))}">
  ${cover(card_)}
  <div class="veh-body">
    <div class="veh-name">${esc(veh.brand_zh)}${esc(veh.model_zh)}<span class="veh-trim">${esc(veh.model_year)}款 ${esc(veh.trim)}</span></div>
    <div class="veh-price-row">${priceTag(card_)}</div>
    <div class="veh-spec-line">${esc(specLine(veh))}</div>
    <div class="veh-foot">${stockLine(card_)}${foot.map((x) => `<span>${esc(x)}</span>`).join('')}${card_.archived ? '<span class="status s-neutral">已归档</span>' : ''}</div>
  </div>
</a>`;
}

/** Keep configuration facts as leaves; a model/year heading never invents an aggregate quote. */
function modelCards(cards: VehicleCard[], dealerId: string, query: string, archived: boolean, filters: Record<string, string | undefined>): string {
  const models = new Map<string, VehicleCard[]>();
  for (const item of cards) {
    const key = vehicleIdentity(item.vehicle.brand, item.vehicle.model);
    models.set(key, [...(models.get(key) ?? []), item]);
  }
  return [...models.values()].map(group => {
    const vehicle = group[0]!.vehicle;
    const years = [...new Set(group.map(c => c.vehicle.model_year))];
    return `<section class="veh-model-group"><h2>${esc(vehicle.brand_zh)}${esc(vehicle.model_zh)}</h2>${years.map(year => {
      const trims = group.filter(c => c.vehicle.model_year === year);
      return `<h3>${year} 年款 · ${trims.length} 配置</h3><div class="veh-grid">${trims.map(c => card(c, dealerId, query, archived, filters)).join('')}</div>`;
    }).join('')}</section>`;
  }).join('');
}

/** Series is an optional extra level; unclassified cars keep the familiar model layout. */
function groupedCards(cards: VehicleCard[], dealerId: string, query: string, archived: boolean, filters: Record<string, string | undefined>): string {
  const groups = new Map<string, VehicleCard[]>();
  for (const item of cards) {
    const key = item.vehicle.series ? JSON.stringify([item.vehicle.brand, item.vehicle.series]) : '';
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].map(group => {
    const first = group[0]!.vehicle;
    const body = modelCards(group, dealerId, query, archived, filters);
    return first.series ? `<section class="veh-series-group">${sectionHead(`${first.brand_zh} · ${first.series}`)}${body}</section>` : body;
  }).join('');
}

// ── list ─────────────────────────────────────────────────────────────────────

const SOURCE_OF_TRUTH_HELP = [
  '写笔记、发私信、回客户时说的价格、参数、颜色和现车，都只从这一页取。',
  'Rovi 只会用你在这里填的数字。价格、参数、颜色、现车台数，它一个都不会自己编——没填的它就不说。',
  '所以这里改一次，写笔记、发私信、回评论的口径就一起改了；把一款车归档，它也会同时从所有内容里退场。',
];

/** 表头说明 belongs behind the 「?」: the box itself only has to say what to paste. */
const IMPORT_HELP = [
  '把 4S 店的价格表整列复制过来就行：第一行是表头，后面每行一款车。',
  '表头这样写都认：品牌、系列（选填）、车型、配置、年款、指导价、当前售价、动力形式、卖点、客户常用叫法、图片、描述。',
  '同一个品牌 + 车型 + 配置 + 年款已经在列表里时，这次导入会更新它，不会多出一条重复的。',
];

function importForm(dealer: Dealer): string {
  return `<details class="adder" id="import">
  <summary class="btn btn-ghost btn-sm">批量导入</summary>
  <form class="stack" data-api="/api/dealers/${esc(dealer.id)}/vehicles/import" data-success-detail="1" data-success="已导入">
    <label>把价格表粘到这里，第一行写表头${hint(IMPORT_HELP)}
      <textarea name="text" rows="8" required placeholder="品牌,车型,配置,年款,指导价,当前售价,动力形式,卖点&#10;小鹏,G6,580 Max,2026,209900,199900,纯电,城市智驾｜800V 快充"></textarea>
    </label>
    <div class="form-actions"><button class="btn btn-ink btn-sm" type="submit">导入</button></div>
  </form>
</details>`;
}

function addVehicleForm(dealer: Dealer, prefill?: {brand: string; model: string; year: number}): string {
  return `<details class="vehicle-adder" id="vehicle-add"${prefill ? ' open' : ''}><summary class="btn btn-ghost btn-sm">添加车型</summary><form class="stack" data-api="/api/dealers/${esc(dealer.id)}/vehicles" data-success="车型已添加"><div class="fields"><label>品牌<select name="brand">${dealer.brands.map(b=>`<option${prefill && brandKey(prefill.brand)===brandKey(b) ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label><label>系列<span class="opt">选填</span><input name="series" maxlength="40" placeholder="未分类"></label><label>车型<input name="model" required maxlength="40" value="${esc(prefill?.model ?? '')}"></label><label>配置 / 版本<input name="trim" required maxlength="60"></label><label>年款<input name="model_year" value="${prefill?.year ?? ''}" type="number" required min="1990" max="2100"></label><label>指导价（万元）<input name="msrp" type="number" data-type="wan" required min="0.0001" step="0.0001"></label><label>当前售价（万元）<input name="current_price" type="number" data-type="wan" data-optional min="0.0001" step="0.0001" placeholder="选填"></label></div><button class="btn btn-primary" type="submit">保存车型</button></form></details>`;
}

export function vehiclesPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  if (!dealer) return renderPage(env, rc, { title: '车型资料', active: 'vehicles', dealer: null, dealers, h1: '车型资料', subtitle: '尚未配置门店', body: noDealerBody() });

  const showArchived = queryString(rc.query, 'archived') === '1';
  const query = queryString(rc.query, 'q') ?? '';
  const brand = queryString(rc.query, 'brand') ?? '';
  const model = queryString(rc.query, 'model') ?? '';
  const series = queryString(rc.query, 'series') ?? '';
  const year = queryString(rc.query, 'year') ?? '';
  const scoped = (c: VehicleCard) => dealerCarries(dealer, c.vehicle.brand);
  const all = listVehicleCards(ctx, dealer.id, { include_archived: showArchived, query: query || undefined, series: series || undefined });
  // 「已归档」is a tab, not an addition: the archived view shows archived cards ONLY, never the live line-up again.
  const cards = (showArchived ? all.filter(c => c.archived) : all).filter(scoped).filter(c => (!brand || brandKey(c.vehicle.brand)===brandKey(brand)) && (!model || c.vehicle.model===model) && (!year || String(c.vehicle.model_year)===year));
  const choices = listVehicleCards(ctx, dealer.id, { include_archived: true }).filter(scoped);
  const archivedCount = choices.filter(c => c.archived).length;
  const lineup = vehicleLineup(ctx, dealer);
  const prefill = lineup.assets.find(a => vehicleIdentity(a.brand, a.model, a.model_year) === vehicleIdentity(queryString(rc.query, 'add_brand') ?? '', queryString(rc.query, 'add_model') ?? '', Number(queryString(rc.query, 'add_year'))));

  const tab = (label: string, on: boolean, params: Record<string, string | undefined>) =>
    `<a class="im-tab${on ? ' is-on' : ''}" href="${esc(href('/vehicles', { dealer: dealer.id, q: query || undefined, brand: brand || undefined, series: series || undefined, model: model || undefined, year: year || undefined, ...params }))}">${esc(label)}</a>`;

  const hasFilters = Boolean(query || brand || series || model || year);
  const empty = showArchived
    ? emptyState(hasFilters ? '归档里没有匹配的车型' : '还没有归档的车型。')
    : emptyState(hasFilters ? '没有匹配的车型' : '尚未登记车型的价格与库存资料。图片素材可独立用于内容生成。');

  // Everything that steers this page sits on one line: which list, how to narrow it, how to add to it.
  // The line-up is what this page is for, so it comes first; pictures for content generation follow it.
  const body = `<div class="toolbar">
  <div class="view-tabs">${tab('在售', !showArchived, {})}${tab(`已归档${archivedCount > 0 ? ` ${archivedCount}` : ''}`, showArchived, { archived: '1' })}</div>
  <form class="row vehicle-search" method="get" action="/vehicles">
    <input type="hidden" name="dealer" value="${esc(dealer.id)}">
    ${showArchived ? '<input type="hidden" name="archived" value="1">' : ''}
    <select name="brand" aria-label="品牌"><option value="">全部品牌</option>${dealer.brands.map(b=>`<option value="${esc(b)}"${brandKey(b)===brandKey(brand)?' selected':''}>${esc(b)}</option>`).join('')}</select>
    <select name="series" aria-label="系列"><option value="">全部系列</option>${[...new Set(choices.map(c => c.vehicle.series).filter((s): s is string => Boolean(s)))].map(s => `<option value="${esc(s)}"${series === s ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <select name="model" aria-label="车型"><option value="">全部车型</option>${[...new Set(choices.map(c=>c.vehicle.model))].map(m=>`<option${model===m?' selected':''}>${esc(m)}</option>`).join('')}</select>
    <select name="year" aria-label="年款"><option value="">全部年款</option>${[...new Set(choices.map(c=>c.vehicle.model_year))].map(y=>`<option${year===String(y)?' selected':''}>${y}</option>`).join('')}</select>
    <input type="search" name="q" value="${esc(query)}" placeholder="搜车型、配置、卖点" aria-label="搜车型">
    <button class="btn btn-ghost btn-sm" type="submit">搜索</button>
    ${hasFilters ? `<a class="btn btn-ghost btn-sm" href="${esc(href('/vehicles', { dealer: dealer.id, archived: showArchived ? '1' : undefined }))}">清除搜索</a>` : ''}
  </form>
  <span class="spacer"></span>
  <span class="veh-stat-row"><span class="veh-stat">已登记在售资料：<b>${lineup.models}</b> 车型 / ${lineup.years} 年款 / ${lineup.priced} 配置</span><span class="veh-stat">有图片素材：${lineup.imageModels} 车型 / ${lineup.imageYears} 年款</span><span class="veh-stat">待补价格 ${lineup.missingPrice} 配置 / 待补库存 ${lineup.missingInventory} 配置；仅有素材 ${lineup.assetOnly.length} 年款</span></span>
  ${addVehicleForm(dealer, prefill ? {brand:prefill.brand,model:prefill.model,year:prefill.model_year} : undefined)}
</div>
${hasFilters ? `<p role="status" class="small muted">匹配 ${cards.length} 条配置 · 门店总量不随搜索变化</p>` : ''}
<a class="link small" href="${esc(href('/operations',{dealer:dealer.id}))}#new-plan">新建竞品寻客任务</a>
${importForm(dealer)}
${cards.length === 0 ? empty : groupedCards(cards, dealer.id, query, showArchived, {brand: brand || undefined, series: series || undefined, model: model || undefined, year: year || undefined})}
<div class="veh-library">${referenceLibrary(ctx, dealer)}</div>`;

  return renderPage(env, rc, {
    title: '车型资料',
    active: 'vehicles',
    dealer,
    dealers,
    h1: '车型资料',
    help: SOURCE_OF_TRUTH_HELP,
    subtitle: dealer.name,
    body,
  });
}

// ── detail ───────────────────────────────────────────────────────────────────

const listBlock = (title: string, items: readonly string[], empty: string): string =>
  `<div class="veh-block"><h3>${esc(title)}</h3>${items.length > 0 ? `<ul class="veh-list">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="muted small">${esc(empty)}</p>`}</div>`;

function offerLine(o: Offer): string {
  const parts: string[] = [];
  if (o.amount !== null) parts.push(cny(o.amount));
  if (o.apr !== null) parts.push(`年化 ${(o.apr * 100).toFixed(2)}%`);
  if (o.term_months !== null) parts.push(`${o.term_months} 期`);
  if (o.down_payment_pct !== null) parts.push(`首付 ${Math.round(o.down_payment_pct * 100)}%`);
  return `<li><b>${esc(o.title)}</b> ${pill(OFFER_TYPE[o.type], o.type === 'finance' || o.type === 'lease' ? 'violet' : 'neutral')} ${esc(parts.join(' · '))}${
    o.conditions.trim() ? `<span class="muted small"> · ${esc(o.conditions.trim())}</span>` : ''
  }<span class="muted small"> · 截止 ${esc(o.valid_until)}</span></li>`;
}

function editForm(card_: VehicleCard): string {
  const veh = card_.vehicle;
  const specValue = (key: string) => {
    const value = veh.specs[key];
    return typeof value === 'number' ? String(value) : '';
  };
  return `<form class="stack" data-vehicle-editor data-api="/api/vehicles/${esc(veh.id)}" data-method="PATCH" data-success="车型已更新">
  <div class="fields">
    <label><span>系列<span class="opt">选填</span></span><input name="series" value="${esc(veh.series ?? '')}" maxlength="40" placeholder="未分类"></label>
    <label><span>配置/版本</span><input type="text" name="trim" value="${esc(veh.trim)}" maxlength="60"></label>
    <label><span>年款</span><input type="number" name="model_year" value="${esc(veh.model_year)}" min="1990" max="2100"></label>
    <label><span>厂商指导价（万元）</span><input type="number" name="msrp" data-type="wan" value="${esc(veh.msrp / 10000)}" min="0.0001" step="0.0001"></label>
    <label><span>当前售价（万元）<span class="opt">选填</span></span><input type="number" name="current_price" data-type="wan" value="${esc(veh.current_price == null ? '' : veh.current_price / 10000)}" min="0.0001" step="0.0001" data-optional placeholder="不填＝按指导价"></label>
    ${SPEC_LABEL.map((s) => `<label><span>${esc(s.label)}（${esc(s.unit)}）<span class="opt">选填</span></span><input type="number" step="any" name="specs.${esc(s.key)}" value="${esc(specValue(s.key))}" data-optional></label>`).join('')}
    <label class="wide"><span>客户常用叫法<span class="opt">选填</span></span><textarea name="aliases" data-type="lines" rows="2" placeholder="每行一个">${esc(veh.aliases.join('\n'))}</textarea></label>
    <label class="wide" id="vehicle-images"><span>图片${hint('每行放一张可访问的网页图片链接（https 开头），第一张用于车型卡片。需要上传图片时，请使用本页「车型素材」。')}<span class="opt">选填</span></span><textarea name="images" data-type="lines" rows="3">${esc((veh.images ?? []).join('\n'))}</textarea></label>
    <label class="wide"><span>核心卖点<span class="opt">选填</span></span><textarea name="highlights" data-type="lines" rows="3" placeholder="每行一条">${esc(veh.highlights.join('\n'))}</textarea></label>
    <label class="wide"><span>适合人群<span class="opt">选填</span></span><textarea name="target_customers" data-type="lines" rows="2" placeholder="每行一条">${esc((veh.target_customers ?? []).join('\n'))}</textarea></label>
    <label class="wide"><span>小红书选题角度<span class="opt">选填</span></span><textarea name="content_angles" data-type="lines" rows="2" placeholder="每行一条">${esc((veh.content_angles ?? []).join('\n'))}</textarea></label>
    ${veh.faqs?.length ? `<input type="hidden" name="faqs" data-type="json" value="${esc(JSON.stringify(veh.faqs))}"><fieldset class="wide stack"><legend>常见问题 · 校对与修正</legend>${veh.faqs.map((f, i) => `<div class="stack" data-vehicle-faq><label>问题 ${i + 1}<input data-vehicle-faq-question value="${esc(f.question)}" required maxlength="80"></label><label>回答 ${i + 1}<textarea data-vehicle-faq-answer required maxlength="400" rows="3">${esc(f.answer)}</textarea></label></div>`).join('')}</fieldset>` : ''}
    <label class="wide"><span>详细描述<span class="opt">选填</span></span><textarea name="description" rows="5" maxlength="2000">${esc(veh.description ?? '')}</textarea></label>
  </div>
  <div class="form-actions"><span class="st-help">价格、参数、现车只有人能改，Rovi 只写文字。</span><button class="btn btn-ink btn-sm" type="submit">保存</button></div>
</form>`;
}

export function vehicleDetailPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer: current, dealers } = resolveDealer(ctx, rc);
  const row = ctx.db.table('vehicles').get(rc.params.id);
  if (!row) return renderPage(env, rc, { title: '车型', active: 'vehicles', dealer: null, dealers, h1: '车型', subtitle: '', body: emptyState('这款车已经不在列表里了') });
  // The catalog belongs to the group, the stock and the offers belong to ONE store: show the store that was asked for.
  const dealer = current ? (current.group_id === row.group_id && dealerCarries(current, row.brand) ? current : null) : (dealers.find((d) => d.group_id === row.group_id && dealerCarries(d, row.brand)) ?? null);
  if (!dealer) return renderPage(env, rc, { title: '车型', active: 'vehicles', dealer: null, dealers, h1: '车型', subtitle: '', body: emptyState('该车型不属于当前门店') });

  const card_ = getVehicleCard(ctx, dealer.id, row.id);
  const veh = card_.vehicle;
  const tz = dealerTz(dealer);
  const gallery = (veh.images ?? []).map((i) => vehicleImageSrc(i)).filter(Boolean) as string[];
  const specs = SPEC_LABEL.map((s) => ({ ...s, value: veh.specs[s.key] })).filter((s) => typeof s.value === 'number');

  const colorRows = card_.colors.length
    ? `<ul class="veh-colors">${card_.colors
        .map(
          (c) =>
            `<li><span class="veh-color-name">${esc(c.exterior_color)}${c.interior_color ? ` / ${esc(c.interior_color)}` : ''}</span>${pill(c.status === 'in_stock' ? '现车' : '在途', c.status === 'in_stock' ? 'green' : 'amber')}<span class="num">${esc(c.quantity)} 台</span></li>`,
        )
        .join('')}</ul>`
    : `<p class="muted small">${card_.inventory_recorded ? '已登记库存，当前没有可售现车。' : '未登记现车库存。请先补充库存记录，内容生成不会据此声称有现车。'}</p>`;

  const body = `<nav class="toolbar" aria-label="车型导航"><a class="btn btn-ghost btn-sm" href="${esc(href('/vehicles', { dealer: dealer.id, brand: queryString(rc.query,'brand') ?? undefined, series: queryString(rc.query,'series') ?? undefined, model: queryString(rc.query,'model') ?? undefined, year: queryString(rc.query,'year') ?? undefined, q: queryString(rc.query, 'q') ?? undefined, archived: queryString(rc.query, 'archived') ?? undefined }))}">返回车型列表</a></nav><div class="veh-detail">
  <div class="veh-hero">
    ${cover(card_, 'veh-hero-cover')}
    <div class="veh-hero-body">
      <div class="row">${pill(`${veh.model_year}款`, 'neutral')}${card_.powertrain_label ? pill(card_.powertrain_label, 'violet') : ''}${card_.archived ? pill('已归档', 'red') : ''}</div>
      <h2 class="veh-hero-name">${esc(veh.brand_zh)}${esc(veh.model_zh)} ${esc(veh.trim)}</h2>
      <div class="veh-price-row veh-price-lg">${priceTag(card_)}</div>
      <div class="veh-foot">${stockLine(card_)}</div>
      <div class="chips">${specChips(veh, 6)}</div>
      <div class="row">
        <button class="btn btn-ink btn-sm" data-rovi="button" data-action="call" data-url="/api/vehicles/${esc(veh.id)}/generate" data-body='${esc(JSON.stringify({ dealer_id: dealer.id }))}' data-pending="正在写…" data-success-detail="1" data-success="介绍已写好">让 Rovi 写一份介绍</button>
        ${card_.archived
          ? `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/vehicles/${esc(veh.id)}/restore" data-success-detail="1" data-success="已恢复">恢复在售</button>`
          : `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/vehicles/${esc(veh.id)}/archive" data-confirm="归档后不再用于内容和回复，确认？" data-success-detail="1" data-success="已归档">归档</button>`}
      </div>
      <p class="tiny muted">资料更新于 ${esc(fmtTime(veh.updated_at, tz))} · ${
        veh.knowledge_generated_at ? `Rovi 介绍写于 ${esc(fmtTime(veh.knowledge_generated_at, tz))}` : 'Rovi 还没写介绍'
      }</p>
    </div>
  </div>

  ${referenceLibrary(ctx, dealer, veh.model, veh.model_year, veh.brand)}

  <div class="veh-cols">
    <div class="stack">
      <div class="panel stack">
        ${sectionHead('事实', {
          help: ['只有这一栏里的数字，才允许出现在给客户看的笔记、私信和评论里。', '右边那一栏是文字介绍，里面不会出现没在这里填过的价格和参数。'],
        })}
        <div class="veh-block"><h3>核心参数</h3>${
          specs.length > 0
            ? `<div class="veh-specs">${specs.map((s) => `<div><span class="veh-spec-label">${esc(s.label)}</span><span class="veh-spec-value">${esc(String(s.value))}<i>${esc(s.unit)}</i></span></div>`).join('')}</div>`
            : '<p class="muted small">还没有录入参数，可以在下面「编辑」里补充。</p>'
        }</div>
        <div class="veh-block"><h3>颜色与库存</h3>${colorRows}</div>
        <div class="veh-block"><h3>金融 / 租赁方案</h3>${
          card_.finance_offers.length > 0 ? `<ul class="veh-offers">${card_.finance_offers.map(offerLine).join('')}</ul>` : '<p class="muted small">还没有有效的金融或租赁方案。</p>'
        }</div>
        <div class="veh-block"><h3>其他优惠政策</h3>${
          card_.offers.filter((o) => o.type !== 'finance' && o.type !== 'lease').length > 0
            ? `<ul class="veh-offers">${card_.offers.filter((o) => o.type !== 'finance' && o.type !== 'lease').map(offerLine).join('')}</ul>`
            : '<p class="muted small">当前没有有效优惠。</p>'
        }</div>
      </div>
      <details class="panel stack" id="vehicle-edit"><summary class="panel-title">编辑车型资料与文案</summary>${gallery.length > 1 ? `<div class="veh-gallery">${gallery.map(g => `<img src="${esc(g)}" alt="${esc(card_.display_name)}" loading="lazy">`).join('')}</div>` : ''}${editForm(card_)}</details>
    </div>

    <div class="stack">
      <div class="panel stack">
        ${sectionHead('介绍文案', {
          help: ['这些话 Rovi 写、你随时可以改，是写笔记和回客户时的说法。', '里面出现的每个数字都要能在左边「事实」里找到，找不到的会被丢掉，不会发出去。'],
        })}
        <p class="small muted">${veh.knowledge_generated_at ? `介绍生成于 ${esc(fmtTime(veh.knowledge_generated_at, tz))}；` : ''}资料更新于 ${esc(fmtTime(veh.updated_at, tz))}。以下为已保存的介绍文案，请按当前库存与价格核对后使用；历史生成内容不会随资料变更自动改写。</p><div class="veh-block"><h3>车型描述</h3>${veh.description?.trim() ? `<p class="veh-desc">${esc(veh.description)}</p>` : '<p class="muted small">还没有描述。点上面的「让 Rovi 写一份介绍」，或者在左边自己写。</p>'}</div>
        ${listBlock('核心卖点', veh.highlights, '还没有卖点')}
        ${listBlock('适合人群', veh.target_customers ?? [], '还没有人群画像')}
        <div class="veh-block"><h3>竞品对比</h3>${
          (veh.competitors ?? []).length > 0
            ? `<ul class="veh-list">${(veh.competitors ?? []).map((c) => `<li><b>${esc(c.name)}</b>${c.note ? ` — ${esc(c.note)}` : ''}</li>`).join('')}</ul>`
            : '<p class="muted small">还没有竞品对比。</p>'
        }</div>
        <div class="veh-block"><h3>常见问题</h3>${
          (veh.faqs ?? []).length > 0
            ? `<dl class="veh-faq">${(veh.faqs ?? []).map((f) => `<dt>${esc(f.question)}</dt><dd>${esc(f.answer)}</dd>`).join('')}</dl>`
            : '<p class="muted small">还没有常见问题。</p>'
        }</div>
        ${listBlock('小红书选题角度', veh.content_angles ?? [], '还没有选题角度')}
      </div>
    </div>
  </div>
</div>`;

  return renderPage(env, rc, {
    title: `车型 ${card_.display_name}`,
    active: 'vehicles',
    dealer,
    dealers,
    h1: esc(card_.display_name),
    help: SOURCE_OF_TRUTH_HELP,
    subtitle: dealer.name,
    body,
  });
}
