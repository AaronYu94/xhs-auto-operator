import { FAVICON_LINKS } from '../favicon.ts';
/**
 * Public product introduction with the approved Rovi artwork and privacy-reviewed application captures.
 * No invented performance figures, external assets or dependencies. Navigation, image enlargement and the
 * demo-request form remain usable without JavaScript; the script enhances the product walkthrough, menu and form feedback.
 */
import { steerWordmark } from '../brand-wordmark.ts';
import { ASSET_VERSION } from '../assets.ts';
import { BRAND, SVG_DEFS, esc, markSvg } from '../render.ts';
import { siteImageUrl } from '../site-images.ts';
import { ROVI_DEFS, roviSvg } from '../rovi-art.ts';

export interface LandingState {
  /** the demo request was stored */
  sent?: boolean;
  /** what went wrong with the submitted form, in the visitor's language */
  error?: string | null;
  /** the visitor's own input, echoed back when the form is shown again */
  values?: Record<string, string>;
}

const FAQ: [string, string][] = [
  ['适合哪些门店使用？', '适合正在通过小红书开展内容运营和客户开发的汽车门店。可以先接入一个账号，也可以集中管理门店号与多个销售号。'],
  ['驭客会自动发送小红书私信吗？', '目前私信需要销售在小红书 App 内手动发送。驭客帮助准备沟通草稿，并记录销售的跟进情况。'],
  ['能自动读取客户的私信回复吗？', '目前不能自动收取小红书私信。销售录入客户回复后，可以使用驭客辅助准备后续沟通内容。'],
  ['生成的内容可以直接发布吗？', '图文先保存为草稿，由门店核对车型、价格、优惠和图片。确认后，再根据账号支持的能力安排发布。'],
  ['可以保证线索量和成交效果吗？', '无法承诺固定的线索量或成交结果。驭客提供线索发现、内容创作和跟进辅助，实际效果与市场需求、账号运营及销售跟进有关。'],
  ['能保证账号不被限流吗？', '不能保证。账号使用和内容发布仍须遵守小红书规则，驭客无法替平台承诺流量或账号安全。'],
  ['如何开始使用？', '可以先预约演示，了解产品是否适合门店当前的业务。开始使用时，需要完善门店资料并连接小红书账号。'],
];

const ACCOUNT_OPTIONS = ['1 个', '2-4 个', '5-9 个', '10 个以上', '暂未开设'];

function demoForm(state: LandingState): string {
  const v = state.values ?? {};
  const val = (k: string) => esc(v[k] ?? '');
  if (state.sent) {
    return `<div class="form-done" role="status"><h3>提交成功</h3><p>预约已收到，我们将通过电话与你确认演示时间。</p></div>`;
  }
  return `<form class="demo-form" method="post" action="/demo-request" novalidate>
  ${state.error ? `<p class="form-error" role="alert">${esc(state.error)}</p>` : ''}
  <div class="field-row">
    <label class="field"><span class="field-label">姓名</span><input name="name" required maxlength="40" autocomplete="name" placeholder="请输入姓名" value="${val('name')}"></label>
    <label class="field"><span class="field-label">联系电话</span><input name="phone" required maxlength="24" inputmode="tel" autocomplete="tel" placeholder="请输入手机号" value="${val('phone')}"></label>
  </div>
  <label class="field"><span class="field-label">门店 / 公司名称</span><input name="company" required maxlength="80" autocomplete="organization" placeholder="请输入门店或公司名称" value="${val('company')}"></label>
  <div class="field-row">
    <label class="field"><span class="field-label">所在城市<span class="opt">选填</span></span><input name="city" maxlength="30" placeholder="请输入城市" value="${val('city')}"></label>
    <label class="field"><span class="field-label">小红书账号数量<span class="opt">选填</span></span><select name="accounts"><option value="">请选择</option>${ACCOUNT_OPTIONS.map((o) => `<option${v.accounts === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
  </div>
  <label class="field"><span class="field-label">希望了解的内容<span class="opt">选填</span></span><textarea name="message" rows="3" maxlength="500" placeholder="例如：车型图文创作、多账号运营、购车线索发现">${val('message')}</textarea></label>
  <button class="btn btn-primary btn-block" type="submit">预约演示</button>
  <p class="form-note">所填信息仅用于联系你和安排产品演示。</p>
</form>`;
}

function lockup(mark: string): string {
  return `<a class="lockup" href="/" aria-label="${BRAND} 首页">${mark}${steerWordmark()}<span class="lockup-zh">驭客</span></a>`;
}

/** Full-resolution captures remain available directly; responsive assets preserve text on retina displays. */
function screen(name: 'workspace' | 'leads' | 'content', alt: string, eager = false): string {
  const src = siteImageUrl(`${name}-current.webp`);
  const hd = siteImageUrl(`${name}-current-2x.webp`);
  return `<figure class="product-screen screen-${name}"><a href="${hd}" target="_blank" rel="noopener" aria-label="查看大图：${esc(alt)}"><img src="${src}" srcset="${src} 1600w, ${hd} 3200w" sizes="(max-width: 720px) calc(100vw - 32px), calc(100vw - 64px)" alt="${esc(alt)}" width="1600" height="1000" decoding="async" ${eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'}></a><figcaption><a href="${hd}" target="_blank" rel="noopener">查看完整界面 ${arrow()}</a></figcaption></figure>`;
}

const arrow = (): string => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>';

const VIEWS = [
  { key: 'workspace', label: '工作台', alt: 'Steer 工作台：待审核事项与运营进展', icon: '<path d="M3 4h18v16H3zM8 4v16"/>' },
  { key: 'leads', label: '客户线索', alt: '客户线索收件箱：客户与跟进状态（已脱敏）', icon: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>' },
  { key: 'content', label: '图文草稿', alt: '内容草稿：G6 文案、AI 配图与审核状态', icon: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6"/>' },
] as const;

function leadEvidence(): string {
  const src = siteImageUrl('leads-current.webp');
  const hd = siteImageUrl('leads-current-2x.webp');
  return `<figure class="lead-evidence"><div class="lead-inspection" tabindex="0" role="region" aria-label="客户线索界面，小屏幕可左右滚动"><a class="lead-table-crop" href="${hd}" target="_blank" rel="noopener" aria-label="查看大图：客户需求、依据、来源与负责账号"><img src="${src}" srcset="${src} 1600w, ${hd} 3200w" sizes="(max-width:760px) 1000px, calc(100vw - 180px)" width="1600" height="1000" alt="真实线索列表：跟进建议、客户需求、原文来源、负责账号与下一步" loading="lazy" decoding="async"><span class="evidence-marker" id="lead-source-reason" aria-hidden="true"></span></a></div><figcaption><span class="inspection-hint">左右滑动查看线索</span><a href="${hd}" target="_blank" rel="noopener">查看完整界面 ${arrow()}</a></figcaption></figure>`;
}

export function landingPage(state: LandingState = {}): string {
  const mark = markSvg('site-mark');
  const links = '<a href="#features">产品功能</a><a href="#how">工作方式</a><a href="#faq">常见问题</a>';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>驭客 Steer｜汽车门店的小红书 AI 运营助手</title>
${FAVICON_LINKS}
<meta name="description" content="驭客 Steer 集购车线索发现、车型图文创作与多账号管理于一体，帮助汽车门店开展小红书日常运营。预约产品演示。">
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_VERSION}"><script src="/assets/site.js?v=${ASSET_VERSION}" defer></script>
</head><body class="site screenshot-led">${SVG_DEFS}${ROVI_DEFS}
<a class="skip-link" href="#main">跳至主要内容</a>
<header class="site-nav"><div class="nav-inner">${lockup(mark)}<nav class="nav-links" aria-label="页面导航">${links}</nav><div class="nav-cta"><a class="login-link" href="/login">客户登录</a><a class="btn btn-primary" href="#demo">预约演示</a></div><details class="nav-menu"><summary aria-label="打开菜单">菜单</summary><div class="nav-menu-body">${links}<a href="/login">客户登录</a><a href="#demo">预约演示</a></div></details></div></header>
<main id="main">
<section class="hero screenshot-hero"><div class="hero-content"><h1>小红书运营，从容驾驭</h1><p class="hero-positioning">汽车门店的小红书 AI 运营助手</p><p class="hero-description">发现购车线索，创作车型图文，集中管理门店号与销售号。</p><a class="btn btn-primary btn-large" href="#demo">预约演示 ${arrow()}</a></div><section class="video-demo" id="product-film" aria-label="产品演示视频"><div class="hero-media"><video data-hero-video data-src="${siteImageUrl('hero-showcase.mp4')}" controls src="${siteImageUrl('hero-showcase.mp4')}" poster="${siteImageUrl('hero-video-poster.webp')}" muted playsinline loop preload="metadata" aria-label="Steer 产品展示：车型图文与运营工作台"></video><button class="video-toggle" type="button" data-video-toggle aria-label="播放产品演示动画" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg><span>播放动画</span></button><button class="video-fullscreen" type="button" data-video-fullscreen aria-label="全屏查看产品演示" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg><span>全屏查看</span></button></div></section><section class="product-tour" id="product" data-product-tour aria-label="产品实拍"><nav class="view-nav" data-view-nav aria-label="选择要查看的产品界面">${VIEWS.map((view)=>`<a href="#view-${view.key}" id="tab-${view.key}" data-view-link="${view.key}"><svg viewBox="0 0 24 24" aria-hidden="true">${view.icon}</svg>${view.label}</a>`).join('')}</nav><div class="view-panels">${VIEWS.map((view)=>`<section class="view-panel" id="view-${view.key}" data-view-panel="${view.key}" aria-labelledby="tab-${view.key}"><div class="view-image"><p class="view-image-status" data-image-status role="status" hidden></p>${screen(view.key, view.alt, view.key === 'workspace')}</div></section>`).join('')}</div><p class="capture-note">产品界面 · 客户信息已脱敏</p></section>
</section>
<div id="features"><section class="draft-feature section" id="content"><div class="draft-copy"><h2>用门店资料，<br>创作车型内容。</h2><p>从车型介绍到购车建议，结合实车图片与门店资料，一起准备标题、正文和配图。</p><p>草稿集中预览，车型、价格和优惠由门店核对，修改后再安排发布。</p><div class="rovi-review"><span class="landing-rovi" data-rovi-presence aria-hidden="true">${roviSvg('idle')}</span><p>Rovi 准备图文，你来审核。</p></div><p class="image-disclosure">配图为 AI 场景示意，尚未发布。车型细节以实车和官方资料为准。</p></div><div class="draft-proof">${screen('content','真实 G6 草稿：汽车图片、标题、正文与审核区域')}</div></section>
<section class="lead-feature section" id="leads"><div class="feature-heading"><h2>发现潜在购车客户</h2><p>从公开笔记和评论里整理购车需求。保留原文、来源与判断依据，为销售提供跟进参考。</p></div><div class="lead-visual"><div class="lead-proof">${leadEvidence()}</div><figure class="lead-zoom"><div class="reason-crop"><img src="${siteImageUrl('leads-current-2x.webp')}" width="1600" height="1000" alt="原截图首条线索的判断依据：提及车型 P7+" loading="lazy" decoding="async"></div><figcaption><span>首条线索 · 原因列（原图放大）</span><a class="quiet-link" href="#lead-source-reason" data-reveal-source>在原图中定位 ${arrow()}</a></figcaption></figure></div></section>
<section class="accounts-feature section" id="accounts"><div class="accounts-proof"><figure class="account-evidence"><a class="account-crop" href="${siteImageUrl('leads-current-2x.webp')}" target="_blank" rel="noopener" aria-label="查看大图：负责账号与下一步跟进"><img src="${siteImageUrl('leads-current-2x.webp')}" width="1600" height="1000" alt="真实线索中的负责账号及已发送、待审核等跟进状态" loading="lazy" decoding="async"></a><figcaption><a href="${siteImageUrl('leads-current-2x.webp')}" target="_blank" rel="noopener">查看完整界面 ${arrow()}</a></figcaption></figure></div><div class="accounts-copy"><h2>多个账号，<br>一处管理。</h2><p>门店号与销售号独立登录，负责账号与下一步跟进集中查看。</p><p>沟通与处理记录随客户保留，方便团队协作和人员交接。</p></div></section></div>
<section class="how section" id="how"><h2>从资料配置到日常运营</h2><ol class="how-steps"><li><span class="step-number">01</span><h3>完善门店资料</h3><p>填写城市、在售车型、价格与优惠，上传车辆图片，为线索查找和内容创作提供依据。</p></li><li><span class="step-number">02</span><h3>连接账号，安排任务</h3><p>扫码连接小红书账号，安排查找购车线索或创作车型图文。</p></li><li><span class="step-number">03</span><h3>审核内容，开展跟进</h3><p>核对线索与图文草稿，完成修改。销售联系客户后，记录后续进展。</p></li></ol></section>
<section class="trust section" id="trust"><h2>内容可审核，<br>操作有记录</h2><dl class="trust-details"><div><dt>对外内容由门店确认</dt><dd>图文和沟通草稿支持预览、修改与审核，方便门店把关价格信息和对外表达。</dd></div><div><dt>线索保留来源</dt><dd>回到对应的公开内容，了解判断依据和上下文。</dd></div><div><dt>工作记录便于交接</dt><dd>客户跟进、账号任务和处理记录集中保存，方便回顾与协作。</dd></div><div><dt>支持私有化部署</dt><dd>根据门店需求，安排部署环境、访问权限和模型服务。</dd></div></dl></section>
<section class="faq-section section" id="faq"><h2>常见问题</h2><div class="faq">${FAQ.map(([q,a])=>`<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></section>
<section class="demo section" id="demo"><div class="demo-copy"><h2>预约驭客产品演示</h2><p>结合你的主营车型和运营需求，了解线索发现、图文创作与多账号管理的实际使用方式。</p></div><div class="demo-card">${demoForm(state)}</div></section>
</main><footer class="site-foot">${lockup(mark)}<nav aria-label="页脚"><a href="#features">产品功能</a><a href="#faq">常见问题</a><a href="#demo">预约演示</a><a href="/login">客户登录</a></nav><p>汽车门店的小红书 AI 运营助手<span>车型影像：小鹏汽车官方素材<br>© 2026 驭客 Steer</span></p></footer>
</body></html>`;
}
