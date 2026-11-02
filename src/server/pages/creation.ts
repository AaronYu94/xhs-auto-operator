import type { PageEnv } from './shell.ts';
import { renderPage, resolveDealer, noDealerBody } from './shell.ts';
import type { RequestContext, Reply } from '../http.ts';
import { esc, href, rovi } from '../render.ts';
import { REFERENCE_ANGLES } from '../vehicle-reference-library.ts';
import type { ReferenceAsset } from '../../skills/content/post-generation/visuals.ts';
import { CREATION_CSS } from '../creation-css.ts';
export function creationPage(env: PageEnv, rc: RequestContext): Reply {
  const { dealer, dealers } = resolveDealer(env.runtime.ctx, rc),
    ctx = env.runtime.ctx;
  if (!dealer)
    return renderPage(env, rc, {
      title: '内容创作',
      active: 'content',
      dealer,
      dealers,
      h1: '内容创作',
      subtitle: '尚未配置门店',
      body: noDealerBody(),
    });
  const refs = ctx.db
    .all<ReferenceAsset>(
      'SELECT * FROM vehicle_reference_assets WHERE group_id=? ORDER BY model,model_year DESC,angle',
      dealer.group_id,
    )
    .filter((r) => dealer.brands.includes(r.brand))
    .map((a) => ({
      id: a.id,
      brand: a.brand,
      model: a.model,
      year: a.model_year,
      angle: a.angle,
      label: (REFERENCE_ANGLES[a.angle] ?? '其他角度') + (a.color ? ' · ' + a.color : ''),
      color: a.color ?? '',
      kind: a.kind,
    }));
  const accounts = ctx.db
    .table('xhs_accounts')
    .findMany({ dealer_id: dealer.id })
    .filter((a) => a.status === 'active')
    .map((a) => ({ id: a.id, name: a.nickname }));
  const bootstrap = {
    dealer: dealer.id,
    refs,
    accounts,
    image_ready: !!ctx.sceneImages,
    copy_ready: (ctx.creationLlm ?? ctx.llm).status().status === 'AVAILABLE',
  };
  const body = `<div class="studio" data-studio data-bootstrap="${esc(JSON.stringify(bootstrap))}">
 <header class="studio-head"><div><a class="link" href="${esc(href('/content', { dealer: dealer.id }))}">返回内容日历</a></div><button class="btn btn-ghost" data-studio-new type="button">新建创作</button></header>
 <div class="studio-layout"><aside class="studio-controls">
 <form data-studio-form class="stack"><label>今天想做什么<textarea name="brief" rows="5" required minlength="3" maxlength="1500" placeholder="描述主题、场景和语气，例如：给这款车做一篇周末出游的图文，画面自然一点。"></textarea></label>
 <div class="studio-fields"><label>创作形式<select name="mode"><option value="full">完整图文</option><option value="images">仅生成图片</option></select></label><label>图片数量<select name="count"><option value="1">1 张</option><option value="2">2 张</option><option value="3">3 张</option></select></label></div>
 <label>车型与年款<select name="pack" required></select></label><label>文案所属账号<select name="account"><option value="">请选择账号</option>${accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>
 <fieldset class="studio-refs"><legend>参考图 <span class="tiny muted">选择 1–3 张</span></legend><div data-studio-refs></div></fieldset>
 <a class="small link" href="${esc(href('/vehicles', { dealer: dealer.id }))}#reference-library">管理车型素材</a>
 <p class="tiny muted">默认竖版 2:3。每次生成都会调用生图服务；旧版本会保留。</p>
 <button class="btn btn-primary" type="submit" data-studio-start>${rovi('idle', { tiny: true, cls: 'rv-btn-pet' })}让 Rovi 生成</button></form>
 <details class="studio-history"><summary>最近创作</summary><div data-studio-history></div></details>
 </aside><section class="studio-output" aria-label="创作结果">
 <div class="studio-progress" data-studio-progress hidden>${rovi('working', { cls: 'rv-studio-pet', still: false })}<progress max="100" aria-label="创作进度"></progress><p data-studio-phase role="status" aria-live="polite"></p></div>
 <p data-studio-feedback role="status" aria-live="polite"></p>
 <div data-studio-empty class="studio-empty">${rovi('idle', { cls: 'rv-studio-empty-pet' })}<h3>先选车型，再描述你的想法</h3><p>这里会逐张展示生成结果。可以离开页面，稍后从最近创作继续。</p></div>
 <div data-studio-results hidden><div data-studio-images class="studio-images"></div>
 <section class="studio-copy"><h3>文案</h3><p data-studio-copy-note class="small muted"></p><button type="button" class="btn btn-ghost" data-studio-retry-copy hidden>重新生成文案</button><label>标题<input type="text" data-studio-title maxlength="80"></label><label>正文<textarea data-studio-body rows="10" maxlength="3000"></textarea></label><button type="button" class="btn btn-ghost" data-studio-save-copy>保存文字修改</button></section>
 <div class="studio-save"><span class="small muted">图片及各版本已自动保存。保存为内容草稿后仍需审核。</span><button class="btn btn-primary" type="button" data-studio-save>保存为内容草稿</button><a data-studio-post class="link" hidden>查看内容草稿</a></div></div>
 </section></div>
 <dialog data-studio-dialog><div class="row"><h3 data-studio-dialog-title>图片版本</h3><span class="spacer"></span><button type="button" class="btn btn-ghost" data-studio-close>关闭</button></div><div data-studio-dialog-body></div></dialog>
 </div><style>${CREATION_CSS}</style><script src="/assets/creation.js" defer></script>`;
  return renderPage(env, rc, {
    title: '内容创作',
    active: 'content',
    dealer,
    dealers,
    h1: '内容创作',
    help: ['参考真实车型的图片创作图文：先选车型，再说想法，Rovi 逐张生成。', '结果自动保留，审核前不会发布。'],
    subtitle: dealer.name,
    body,
  });
}
