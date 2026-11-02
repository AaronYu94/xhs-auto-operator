import type { AppContext } from '../app/context.ts';
import { getBrandInfo, getModelInfo } from '../domain/automotive-lexicon.ts';
import { listVehicleCards } from '../skills/operations/vehicle-brain/index.ts';
import type { Dealer } from '../core/types.ts';
import type { ReferenceAsset } from '../skills/content/post-generation/visuals.ts';
import { createHash } from 'node:crypto';
import { esc, href } from './render.ts';

export const REFERENCE_ANGLES: Record<string,string> = {
  front_three_quarter:'前侧', front:'正前', side:'侧面', right_side:'右侧', rear_three_quarter:'后侧',
  rear_three_quarter_right:'右后侧', rear:'正后', top:'俯视', side_detail:'车侧细节', front_detail:'前脸细节', rear_detail:'车尾细节',
  cockpit:'座舱', rear_seats:'后排', cabin_space:'车内空间', trunk:'后备厢', wheels:'轮毂', detail:'其他细节',
};
/**
 * What the store has told us about its cars, in the two places it can: priced trims (车型资料, what Rovi may quote) and
 * models that only have pictures so far (车型素材). A model with pictures but no price is a car Rovi cannot talk about.
 */
export const brandKey = (brand: string): string => (getBrandInfo(brand)?.brand ?? brand).toLowerCase().trim();
export const dealerCarries = (dealer: Dealer, brand: string): boolean => dealer.brands.some(b => brandKey(b) === brandKey(brand));
export const vehicleIdentity = (brand: string, model: string, year?: number): string => {
  const info = getModelInfo(model);
  const name = info && brandKey(info.brand) === brandKey(brand) ? info.model : model;
  return JSON.stringify([brandKey(brand), name.toLowerCase().trim(), ...(year === undefined ? [] : [year])]);
};
export function vehicleLineup(ctx: AppContext, dealer: Dealer) {
  const cards = listVehicleCards(ctx, dealer.id).filter(c => dealerCarries(dealer, c.vehicle.brand));
  const assets = ctx.db.all<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE group_id=?', dealer.group_id).filter(a => dealerCarries(dealer, a.brand));
  const key = (v: {brand: string; model: string; model_year: number}) => vehicleIdentity(v.brand, v.model, v.model_year);
  const catalog = new Set(cards.map(c => key(c.vehicle)));
  const material = new Map(assets.map(a => [key(a), a]));
  const assetOnly = [...material.values()].filter(a => !catalog.has(key(a)));
  const inventory = new Set(ctx.db.table('inventory').findMany({dealer_id: dealer.id}).map(i => i.vehicle_id));
  return {
    priced: cards.length,
    pictured: assetOnly.map(a => `${a.brand} ${a.model} · ${a.model_year}`),
    models: new Set(cards.map(c => vehicleIdentity(c.vehicle.brand, c.vehicle.model))).size,
    years: catalog.size,
    imageModels: new Set(assets.map(a => vehicleIdentity(a.brand, a.model))).size,
    imageYears: material.size,
    missingPrice: cards.filter(c => !(c.price.current !== null || c.price.msrp > 0)).length,
    missingInventory: cards.filter(c => !inventory.has(c.vehicle.id)).length,
    assetOnly,
    assets,
  };
}
export const referenceVersion = (asset: ReferenceAsset): string => createHash('sha256').update(asset.local_path).digest('hex').slice(0,24);
export function referenceLibrary(ctx: AppContext, dealer: Dealer, model?: string, year?: number, brand?: string): string {
  const rows=ctx.db.all<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE group_id=? ORDER BY brand,model,model_year DESC,angle,id',dealer.group_id)
    .filter(a=>dealerCarries(dealer, a.brand) && (!brand || brandKey(a.brand)===brandKey(brand)) && (!model || a.model===model) && (!year || a.model_year===year));
  rows.sort((a,b)=>a.brand.localeCompare(b.brand)||a.model.localeCompare(b.model)||b.model_year-a.model_year||Object.keys(REFERENCE_ANGLES).indexOf(a.angle)-Object.keys(REFERENCE_ANGLES).indexOf(b.angle));
  const groups=new Map<string,ReferenceAsset[]>();
  for(const row of rows){const key=vehicleIdentity(row.brand,row.model);groups.set(key,[...(groups.get(key)??[]),row]);}
  const models=[...new Set([...rows.map(a=>a.model),...ctx.db.table('vehicles').query('group_id=?',[dealer.group_id]).filter(v=>!v.archived_at && dealerCarries(dealer,v.brand)).map(v=>v.model)])];
  const endpoint='/api/vehicle-references';
  return `<section class="reference-library" data-reference-library data-dealer="${esc(dealer.id)}" id="reference-library">
  <div class="row"><h2>车型素材</h2><span class="small muted">${groups.size ? `${groups.size} 款车有图片 · 共 ${rows.length} 张` : '还没有车型图片'}</span><span class="spacer"></span><a class="btn btn-ghost btn-sm" href="#reference-upload" data-reference-add>上传素材</a></div>

  <details id="reference-upload" class="reference-upload"><summary>添加一张车型图片</summary>
  <form data-reference-upload class="form-grid">
    <label>品牌<select name="brand" required>${dealer.brands.map(b=>`<option${brand && brandKey(b)===brandKey(brand)?' selected':''}>${esc(b)}</option>`).join('')}</select></label>
    <label>车型<input name="model" required maxlength="60" list="reference-models" value="${esc(model??'')}" placeholder="填写车型名称"><datalist id="reference-models">${models.map(m=>`<option value="${esc(m)}"></option>`).join('')}</datalist></label>
    <label>年款<input name="year" required type="number" min="1990" max="2100" value="${year??''}" placeholder="例如 2026"></label>
    <label>角度<select name="angle" required>${Object.entries(REFERENCE_ANGLES).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label>
    <label>图片<span class="btn btn-ghost reference-file">选择图片<input name="image" type="file" accept="image/png,image/jpeg" required></span><span data-reference-filename class="tiny muted">尚未选择图片</span></label>
    <p class="tiny muted">上传同一车型、同一年款的实拍或获准使用的图片。PNG / JPEG，单张不超过 2 MB。</p>
    <button class="btn btn-ink btn-sm" type="submit">保存素材</button>
  </form></details>
  <div class="reference-feedback"><div data-reference-status role="status" aria-live="polite"></div><progress data-reference-progress hidden aria-label="素材上传进度"></progress></div>
  ${groups.size ? `<div class="row reference-filters"><label>车型<select data-reference-model><option value="">全部车型</option>${[...groups.entries()].map(([k,a])=>`<option value="${esc(k)}">${esc(a[0]!.brand+' '+a[0]!.model)}</option>`).join('')}</select></label><label>年款<select data-reference-year><option value="">全部年款</option>${[...new Set(rows.map(a=>a.model_year))].sort((a,b)=>b-a).map(y=>`<option>${y}</option>`).join('')}</select></label><label>角度<select data-reference-angle><option value="">全部角度</option>${Object.entries(REFERENCE_ANGLES).map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></label></div>`:''}
  <p data-reference-empty class="small muted" ${groups.size?'hidden':''}>上传车型的实拍图后，Rovi 创作图文时会参考它们。</p>
  <div class="reference-models">${[...groups.entries()].sort((a,b)=>Math.max(...b[1].map(r=>r.model_year))-Math.max(...a[1].map(r=>r.model_year))).map(([key,assets])=>{
    const cover=assets[0]!;const brand=cover.brand,m=cover.model;
    const years=[...new Set(assets.map(a=>a.model_year))];
    const url=(a:ReferenceAsset)=>href(endpoint+'/'+a.id+'/image',{dealer:dealer.id,v:referenceVersion(a)});
    return `<details class="reference-model" data-reference-group data-model="${esc(key)}">
      <summary><img class="reference-model-cover" data-reference-cover src="${esc(url(cover))}" loading="lazy" alt="${esc(m+' '+(REFERENCE_ANGLES[cover.angle]??'图片'))}">
      <span class="reference-model-heading"><strong>${esc(m)}</strong><span class="small muted">${esc(brand)} · ${years.map(y=>y+' 款').join(' / ')}</span><span class="small muted" data-reference-count>${assets.length} 张素材 · ${new Set(assets.map(a=>a.angle)).size} 个角度</span></span>
      <span class="reference-model-toggle"><span class="reference-when-closed">查看素材</span><span class="reference-when-open">收起素材</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></summary>
      <div class="reference-model-materials">${years.map(y=>`<section data-reference-year-group="${y}"><div class="reference-year-head"><h3>${esc(m)} · ${y} 款</h3><a class="link small" href="${esc(href('/content/create',{dealer:dealer.id,model:m,year:String(y)}))}">用这款车创作</a><a class="link small" href="${esc(href('/vehicles',{dealer:dealer.id,add_brand:brand,add_model:m,add_year:String(y)}))}#vehicle-add">补充在售资料</a></div><div class="reference-grid">${assets.filter(a=>a.model_year===y).map(a=>{
        const caption=m+' · '+y+' 款 · '+(REFERENCE_ANGLES[a.angle]??'其他角度');
        return `<figure data-reference-angle-item="${esc(a.angle)}" data-year="${y}"><button type="button" class="reference-preview" data-reference-preview="${esc(url(a))}" data-caption="${esc(caption)}" aria-label="查看${esc(caption)}"><img data-reference-src="${esc(url(a))}" loading="lazy" alt="${esc(m+' '+(REFERENCE_ANGLES[a.angle]??'图片'))}"></button><figcaption><div><b>${esc(REFERENCE_ANGLES[a.angle]??'其他角度')}</b><span class="small muted">${esc(a.caption || (a.kind==='official'?'官网素材':'用户上传'))}</span></div><label class="btn btn-ghost btn-sm reference-replace">替换<input type="file" accept="image/png,image/jpeg" data-reference-replace="${esc(a.id)}" data-version="${referenceVersion(a)}" aria-label="替换${esc(m+' '+(REFERENCE_ANGLES[a.angle]??'图片'))}"></label></figcaption>${a.kind==='official'?`<a class="reference-source small link" href="${esc(a.source_page)}" target="_blank" rel="noopener noreferrer">官方来源</a>`:''}</figure>`;
      }).join('')}</div></section>`).join('')}</div></details>`;
  }).join('')}</div>
  <dialog data-reference-dialog><div class="row"><strong data-reference-caption></strong><span class="spacer"></span><button class="btn btn-ghost" type="button" data-reference-close>关闭</button></div><img data-reference-large alt="车型素材预览"></dialog>
  </section><style>
.reference-library{margin-bottom:36px}.reference-models{border-top:1px solid var(--st-line)}.reference-model{border-bottom:1px solid var(--st-line)}.reference-model>summary{display:grid;grid-template-columns:160px minmax(0,1fr) auto;align-items:center;gap:24px;padding:18px 0;cursor:pointer;list-style:none}.reference-model>summary::-webkit-details-marker{display:none}.reference-model>summary:hover .reference-model-toggle{color:var(--st-primary)}.reference-model>summary:focus-visible{outline:2px solid var(--st-primary);outline-offset:3px}.reference-model-cover{width:160px;height:100px;object-fit:contain;background:var(--st-surface-2)}.reference-model-heading{display:grid;gap:6px}.reference-model-heading>strong{font-size:var(--st-fs-head);line-height:1.3}.reference-model-toggle{display:flex;align-items:center;gap:10px;font-size:var(--st-fs-body);color:var(--st-text-2)}.reference-when-open,.reference-model[open] .reference-when-closed{display:none}.reference-model[open] .reference-when-open{display:inline}.reference-model[open] .reference-model-toggle svg{transform:rotate(180deg)}.reference-model-materials{padding:0 0 24px}.reference-year-head{display:flex;justify-content:space-between;gap:16px;align-items:center;border-top:1px solid var(--st-line);padding:20px 0 16px}.reference-library .reference-year-head h3{margin:0}.reference-grid{padding-bottom:16px}@media(max-width:540px){.reference-model>summary{grid-template-columns:96px minmax(0,1fr) 16px;gap:12px;padding:16px 0}.reference-model-cover{width:96px;height:76px}.reference-model-heading>strong{font-size:var(--st-fs-item)}.reference-model-toggle>span{display:none!important}.reference-year-head{align-items:start}.reference-year-head a{white-space:nowrap}}.reference-library h2{font-size:var(--st-fs-head);margin:0}.reference-library h3{font-size:var(--st-fs-item);margin:28px 0 14px}.reference-filters{gap:16px;margin:20px 0}.reference-filters label{display:flex;align-items:center;gap:8px;white-space:nowrap;flex:0 1 190px;width:auto}.reference-filters select{width:auto;min-width:110px;flex:1}.reference-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px 16px}.reference-grid figure{margin:0;min-width:0}.reference-preview{display:block;width:100%;padding:0;border:0;background:var(--st-surface-2);cursor:zoom-in}.reference-preview img{display:block;width:100%;height:180px;object-fit:contain}.reference-grid figcaption{display:flex;align-items:flex-start;gap:8px;padding:10px 0 4px}.reference-grid figcaption>div{display:grid;gap:4px;min-width:0}.reference-grid figcaption .muted{font-size:var(--st-fs-micro);line-height:1.5}.reference-source{display:inline-block;margin-bottom:8px}.reference-replace{margin-left:auto;position:relative;cursor:pointer}.reference-replace input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.reference-upload{margin:18px 0;padding:14px 0;border-block:1px solid var(--st-line)}.reference-upload .form-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;align-items:start;margin-top:16px}.reference-upload label{display:flex;flex-direction:column;align-items:stretch;gap:8px;min-width:0}.reference-upload label:has(input[type=file]){grid-column:1 / span 2}.reference-upload p{grid-column:3 / -1;margin:0}.reference-upload button[type=submit]{justify-self:start;width:auto;min-width:110px}.reference-file{position:relative;align-self:start;cursor:pointer}.reference-file input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.reference-file:focus-within{outline:2px solid var(--st-primary);outline-offset:3px}.reference-feedback{position:fixed;right:24px;bottom:60px;z-index:40;max-width:min(460px,calc(100vw - 40px));padding:12px 16px;background:var(--st-surface);border:1px solid var(--st-line);border-radius:var(--st-r-control);box-shadow:var(--st-float);font-size:var(--st-fs-body)}.reference-feedback:not(:has([data-reference-status]:not(:empty))){display:none}.reference-library progress{width:100%;height:5px;accent-color:var(--st-primary)}.reference-library dialog{max-width:min(1100px,94vw);max-height:90vh;background:var(--st-surface);color:var(--st-text);border:1px solid var(--st-line);border-radius:var(--st-r-surface);padding:20px}.reference-library dialog::backdrop{background:color-mix(in srgb,var(--st-text) 45%,transparent)}.reference-library dialog img{display:block;max-width:100%;max-height:75vh;margin:16px auto 0;object-fit:contain}.reference-library [hidden]{display:none!important}.reference-preview:focus-visible,.reference-replace:focus-within{outline:2px solid var(--st-primary);outline-offset:3px}@media(max-width:850px){.reference-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.reference-filters{flex-wrap:wrap}}@media(max-width:540px){.reference-upload .form-grid{grid-template-columns:1fr}.reference-upload label:has(input[type=file]),.reference-upload p{grid-column:1}.reference-filters label{flex:1 1 140px}.reference-grid{grid-template-columns:1fr}.reference-preview img{height:220px}}
</style><script src="/assets/vehicle-references.js" defer></script>`;
}
