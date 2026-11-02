import { TOKENS_CSS } from './tokens.ts';
import { ROVI_CSS } from './rovi-css.ts';
import { siteImageUrl } from './site-images.ts';

/** Automotive campaign imagery, real product proof and one bounded entrance. */
export const SITE_CSS = TOKENS_CSS + ROVI_CSS.split('/* absorbed page actions')[0] + String.raw`
@font-face{font-family:Steer Display;src:url('${siteImageUrl('steer-display.woff2')}') format('woff2');font-weight:600;font-style:normal;font-display:swap}
:root{--canvas:#fff;--surface:#fff;--tint:#e9edf0;--line:#dce1e5;--line-strong:#c5ced5;--text:#17202a;--text-2:#4d5b66;--muted:#62717c;--primary:#5a4fe3;--primary-hover:#493bc9;--font:var(--st-font);--display:'Steer Display',var(--st-font);--g:clamp(20px,4vw,80px);--ease-out:cubic-bezier(.23,1,.32,1);color-scheme:light}
*,*::before,*::after{box-sizing:border-box}html{scroll-padding-top:24px;scrollbar-color:#9daab4 #edf0f2}body.site{margin:0;background:var(--canvas);color:var(--text);font:16px/1.75 var(--font);-webkit-font-smoothing:antialiased}h1,h2,h3,p,ul,ol,figure,dl,dd{margin:0}ul,ol{list-style:none;padding:0}h1,h2,h3{font-family:var(--display);font-weight:600;text-wrap:balance;letter-spacing:-.025em;line-height:1.3}h2{font-size:clamp(32px,4.2vw,64px)}h3{font-size:20px}a{color:inherit;text-decoration:none;text-underline-offset:5px}img{display:block;max-width:100%}button,input,textarea,select{font:inherit}button{cursor:pointer}[hidden]{display:none!important}::selection{background:#d9d4ff;color:#22195f}:focus-visible{outline:2px solid var(--primary);outline-offset:5px}.hero :focus-visible,.site-nav :focus-visible,.creation-feature :focus-visible{outline-color:#c5bcff}.sr-only,.skip-link:not(:focus){position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)}.skip-link:focus{position:fixed;top:10px;left:20px;background:white;padding:8px 16px;z-index:50}.section{padding:100px var(--g)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:28px;min-height:44px;padding:12px 22px;border:1px solid transparent;border-radius:3px;font-size:14px;font-weight:550;line-height:1.5;position:relative;isolation:isolate;overflow:hidden;transition:transform 140ms var(--ease-out),background-color 180ms ease}.btn-primary{background:var(--primary);color:#fff}.btn-primary::before{content:'';position:absolute;inset:0;background:var(--primary-hover);z-index:-1;transform:translateX(-101%);transition:transform 220ms var(--ease-out)}.btn-large{min-height:52px;padding:14px 24px}.btn-block{width:100%}.btn:active{transform:scale(.98)}.btn:disabled{opacity:.65;cursor:wait}.btn svg,.quiet-link svg,.product-screen figcaption svg,.hero-chapters svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;transition:transform 180ms var(--ease-out)}.quiet-link{display:inline-flex;gap:20px;align-items:center;min-height:44px;font-size:14px;text-decoration:underline;text-decoration-color:var(--line-strong)}
.site-nav{position:absolute;inset:0 0 auto;z-index:20;color:var(--text)}.nav-inner{display:flex;align-items:center;gap:28px;height:92px;padding:0 var(--g);border-bottom:1px solid var(--line)}.lockup{display:inline-flex;align-items:center;gap:10px;line-height:1;flex-shrink:0}.site-mark{width:23px;height:33px}.steer-wordmark{width:112px;height:24px;flex-shrink:0}.lockup-zh{font-size:13px;margin-left:3px;border-left:1px solid currentColor;padding-left:12px}.nav-links{display:flex;gap:32px;margin-inline:auto;font-size:13px}.nav-cta{display:flex;align-items:center;gap:28px;margin-left:auto}.login-link{font-size:13px}.site-nav .btn{color:white;background:var(--primary);min-height:40px;padding:9px 20px}.site-nav .btn::before{background:var(--primary-hover)}.nav-menu{display:none;position:relative}.nav-menu summary{cursor:pointer;list-style:none;padding:10px;border:1px solid var(--line-strong);border-radius:3px;font-size:13px}.nav-menu summary::-webkit-details-marker{display:none}.nav-menu-body{position:absolute;right:0;top:50px;width:220px;padding:10px;background:#fff;color:var(--text);border-radius:6px;box-shadow:0 14px 40px #00152426}.nav-menu-body a{display:block;padding:12px;font-size:14px}
.hero{position:relative;isolation:isolate;background:#fff;overflow:clip;padding:142px 0 76px}.hero-content{display:flex;flex-direction:column;align-items:center;text-align:center;gap:14px;padding:0 var(--g);max-width:1000px;margin:0 auto}.hero h1{font-size:clamp(38px,4.6vw,68px);line-height:1.25;letter-spacing:-.03em}.hero-positioning{font-size:20px;color:var(--text);line-height:1.5}.hero-description{text-wrap:balance;font-size:16px;color:var(--text-2);line-height:1.9;max-width:42em}.hero-content>.btn{margin-top:8px}.hero-media{position:relative;width:100%;aspect-ratio:16/9;background:#f6f7f9}.hero-media video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.video-demo{margin-top:30px}.video-demo>summary{display:flex;align-items:center;justify-content:center;gap:12px;cursor:pointer;list-style:none;min-height:44px;font-size:14px;color:var(--text-2)}.video-demo>summary::-webkit-details-marker{display:none}.video-demo>summary svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;transition:transform 180ms var(--ease-out)}.video-demo[open]>summary svg{transform:rotate(90deg)}.video-demo .hero-media{margin-top:18px}.video-toggle,.video-fullscreen{position:absolute;bottom:14px;right:var(--g);z-index:2;display:inline-flex;gap:8px;align-items:center;padding:8px 12px;color:var(--text-2);background:#fff;border:1px solid var(--line);border-radius:3px;font-size:12px;min-height:40px}.video-toggle{right:calc(var(--g) + 120px)}.video-toggle svg,.video-fullscreen svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.5}.hero :focus-visible,.site-nav :focus-visible{outline-color:var(--primary)}
@keyframes interface-arrive{from{opacity:.55;transform:perspective(1600px) translateY(28px) rotateX(6deg) scale(.97)}to{opacity:1;transform:none}}
.product-tour{position:relative;width:min(90vw,1680px);margin:42px auto 0;padding:0}.product-tour::before{content:'';position:absolute;inset:-32px -3vw;z-index:-1;background:radial-gradient(ellipse at center,rgba(90,79,227,.065),transparent 70%);pointer-events:none}.view-nav{display:flex;align-items:center;gap:32px;border-bottom:1px solid var(--line-strong)}.view-nav>a{position:relative;display:flex;gap:9px;align-items:center;padding:18px 0;color:var(--muted);font-size:14px;min-height:56px;white-space:nowrap}.view-nav>a::after{content:'';position:absolute;bottom:-1px;left:0;right:0;height:2px;background:var(--primary);transform:scaleX(0);transform-origin:left;transition:transform 180ms var(--ease-out)}.view-nav>a[aria-selected=true]{color:var(--text);font-weight:550}.view-nav>a[aria-selected=true]::after{transform:none}.view-nav svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}.view-panels{padding:0;background:transparent;margin-top:18px;overflow:visible;animation:interface-arrive 800ms var(--ease-out) both;transform-origin:center top}.view-panel:not(:last-child){margin-bottom:40px}.is-enhanced .view-panel{margin-bottom:0}.view-image{position:relative}.product-screen>a{display:block;position:relative;background:#fff;overflow:hidden;aspect-ratio:8/5;border:1px solid #e5e2ed;border-radius:12px;box-shadow:0 28px 80px rgba(34,26,70,.10)}.product-tour .product-screen>a{aspect-ratio:8/5}.product-screen img{width:100%;height:auto}.product-screen figcaption{display:flex;justify-content:flex-end;margin-top:10px;color:var(--text-2);font-size:11px}.product-screen figcaption>a{display:inline-flex;align-items:center;gap:10px;min-height:28px}.view-image-status{position:absolute;inset:0 0 40px;z-index:1;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--tint);font-size:14px;text-align:center}.view-panel[data-image-state=error] .view-image-status{position:static;min-height:200px}.view-panel[data-image-state=error] .product-screen>a{display:none}.capture-note{font-size:11px;color:var(--muted);margin-top:10px}
.draft-feature{display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1.5fr);gap:64px;align-items:center;background:#fff}.draft-copy h2,.accounts-copy h2{font-size:clamp(32px,3.8vw,56px)}.draft-copy>p,.accounts-copy>p{font-size:15px;color:var(--text-2);line-height:1.95;margin-top:24px;max-width:32em}.draft-copy .image-disclosure{font-size:11px;margin-top:24px;max-width:38em}.draft-copy .rovi-review{margin-top:28px}.rovi-review p{font-size:14px;line-height:1.9}.draft-proof{min-width:0}.draft-proof .product-screen>a{aspect-ratio:1334/855}.draft-proof img{position:absolute;max-width:none;width:119.94%;height:auto;left:-16.867%;top:-16.959%}
.lead-feature{background:#faf9fe}.feature-heading{display:grid;grid-template-columns:1fr 1fr;gap:80px;align-items:end;margin-bottom:44px}.feature-heading h2{font-size:clamp(32px,3.8vw,56px)}.feature-heading>p{font-size:15px;color:var(--text-2);line-height:1.95;max-width:36em}.lead-visual{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:30px;align-items:center}.lead-proof{min-width:0}.lead-inspection{overflow:auto;scrollbar-width:thin;scrollbar-color:#a29bb8 #e7e3f1;overscroll-behavior-x:contain}.lead-table-crop{display:block;position:relative;overflow:hidden;aspect-ratio:1334/456;background:#fff;border:1px solid #e5e2ed;border-radius:12px;box-shadow:0 28px 80px rgba(34,26,70,.10)}.lead-table-crop img{position:absolute;max-width:none;width:119.94%;height:auto;left:-16.867%;top:-53.509%}.evidence-marker{position:absolute;left:38.306%;top:18.86%;width:20.99%;height:14.254%;border:1px solid var(--primary);border-radius:4px;pointer-events:none}.lead-evidence figcaption,.account-evidence figcaption{display:flex;align-items:center;justify-content:flex-end;gap:16px;font-size:11px;color:var(--text-2);margin-top:14px}.lead-evidence figcaption a,.account-evidence figcaption a{display:inline-flex;align-items:center;gap:10px;min-height:32px}.lead-evidence figcaption svg,.account-evidence figcaption svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5}.inspection-hint{display:none}.lead-zoom{min-width:0}.reason-crop{position:relative;overflow:hidden;width:100%;aspect-ratio:280/65;background:#fff;border:1px solid var(--primary);border-radius:12px;box-shadow:0 28px 80px rgba(34,26,70,.10)}.reason-crop img{position:absolute;width:571.429%;height:auto;max-width:none;left:-262.857%;top:-507.692%}.lead-zoom figcaption{display:flex;flex-direction:column;gap:6px;font-size:11px;color:var(--text-2);line-height:1.8;margin-top:12px}.lead-zoom .quiet-link{font-size:12px;gap:12px}.evidence-marker{scroll-margin:24px}
.accounts-feature{display:grid;grid-template-columns:1fr 1fr;gap:100px;align-items:center;background:#fff}.accounts-proof{width:100%;max-width:340px;justify-self:center}.account-crop{display:block;position:relative;overflow:hidden;aspect-ratio:260/456;background:#fff;border:1px solid #e5e2ed;border-radius:12px;box-shadow:0 28px 80px rgba(34,26,70,.10)}.account-crop img{position:absolute;width:615.385%;height:auto;max-width:none;left:-500%;top:-53.509%}
.how{border-top:1px solid var(--line-strong);background:#fff}.how h2{font-size:clamp(32px,3.5vw,52px)}.how-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:48px;margin-top:48px}.how-steps>li{border-top:1px solid var(--line-strong);padding-top:22px}.step-number{color:var(--primary);font-size:13px;font-variant-numeric:tabular-nums;margin-bottom:20px;display:block}.how-steps h3{font-size:19px;margin-bottom:14px;line-height:1.65}.how-steps p{font-size:14px;line-height:1.95;color:var(--text-2)}
.trust{display:grid;grid-template-columns:1fr 1fr;gap:88px;background:#e8edf0}.trust h2{font-size:clamp(32px,3.8vw,58px)}.trust-details{display:grid;grid-template-columns:1fr 1fr;gap:34px}.trust-details dt{font-size:15px;font-weight:550;margin-bottom:10px}.trust-details dd{font-size:14px;color:var(--text-2);line-height:1.9}.faq-section{display:grid;grid-template-columns:.7fr 1.3fr;gap:80px;background:#fff}.faq-section h2{font-size:clamp(32px,3.5vw,52px)}.faq details{border-bottom:1px solid var(--line)}.faq summary{position:relative;cursor:pointer;list-style:none;padding:22px 30px 22px 0;font-size:15px;font-weight:500;line-height:1.8}.faq summary::-webkit-details-marker{display:none}.faq summary::after{content:'';position:absolute;right:4px;top:29px;width:7px;height:7px;border:solid var(--muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}.faq details[open] summary::after{transform:rotate(225deg)}.faq p{font-size:14px;color:var(--text-2);line-height:1.95;padding:0 26px 22px 0;max-width:65ch}
.demo{display:grid;grid-template-columns:1fr 1fr;gap:100px;align-items:start;background:#edf0f4}.demo-copy{padding-top:12px}.demo-copy h2{font-size:clamp(36px,4vw,60px)}.demo-copy>p{font-size:15px;line-height:1.95;color:var(--text-2);max-width:28em;margin-top:26px}.demo-card{background:#fff;padding:32px;border-radius:4px}.demo-form{display:grid;gap:20px}.field-row{display:grid;grid-template-columns:1fr 1fr;gap:18px}.field{display:grid;gap:8px;font-size:13px;font-weight:500}.field-label{display:flex;gap:8px;flex-wrap:wrap}.opt{font-size:12px;color:var(--muted);font-weight:400}.field input,.field select,.field textarea{width:100%;min-width:0;min-height:44px;border:1px solid var(--line-strong);border-radius:3px;background:white;color:var(--text);padding:10px 11px;font-size:16px;line-height:1.5;caret-color:var(--primary)}.field input::placeholder,.field textarea::placeholder{color:#66747f;opacity:1}.field textarea{resize:vertical}.field input:focus-visible,.field select:focus-visible,.field textarea:focus-visible{border-color:var(--primary)}.form-note{font-size:12px;color:var(--muted);line-height:1.8}.form-error{padding:12px;background:#fff0ee;color:#a2382c;border-radius:3px;font-size:14px}.form-done h3{font-size:23px}.form-done p{color:var(--text-2);margin-top:16px;font-size:15px}.site-foot{background:#fff;color:var(--text);border-top:1px solid var(--line);padding:42px var(--g);display:flex;gap:30px;align-items:center;flex-wrap:wrap}.site-foot nav{display:flex;gap:28px;font-size:13px;margin-left:auto}.site-foot>p{display:flex;justify-content:space-between;gap:20px;width:100%;font-size:12px;color:var(--text-2);padding-top:22px;border-top:1px solid var(--line)}.site-foot>p>span{text-align:right;font-size:11px}
.rovi-review{display:flex;align-items:center;gap:18px;min-width:0}.landing-rovi{display:block;flex:0 0 64px;width:64px;height:64px}.landing-rovi .rv-rig,.landing-rovi .rv-shadow{animation-iteration-count:1;animation-play-state:paused}.landing-rovi .rv-eye-default{animation:none}.landing-rovi.is-in-view .rv-rig,.landing-rovi.is-in-view .rv-shadow{animation-play-state:running}
@media(max-width:480px){.landing-rovi{flex-basis:48px;width:48px;height:48px}.rovi-review{gap:12px;align-items:flex-start}}
@media(hover:hover) and (pointer:fine){.btn-primary:hover::before{transform:none}.btn-primary:hover svg,.quiet-link:hover svg,.hero-chapters a:hover svg{transform:translateX(4px)}.quiet-link:hover,.view-nav>a:hover,.product-screen figcaption>a:hover,.faq summary:hover{color:var(--primary)}.nav-links a:hover,.hero-chapters a:hover,.login-link:hover,.site-foot a:hover{text-decoration:underline}.generated-work>a:hover{transform:translateY(-4px)}.creation-close .quiet-link:hover{color:white}.nav-menu-body a:hover{background:var(--tint)}.field input:hover,.field select:hover,.field textarea:hover{border-color:var(--muted)}}
@media(min-width:1600px){.section{padding-block:120px}}
@media(max-width:1100px){.nav-links{display:none}.nav-menu{display:block}.nav-inner{gap:20px}.trust,.faq-section,.demo{gap:48px}.how-steps{gap:32px}}
@media(max-width:760px){.section{padding-block:64px}.nav-inner{height:76px;gap:14px}.nav-cta{gap:16px}.view-nav{gap:24px}.view-nav>a{font-size:13px}.feature-heading h2 br{display:none}.trust,.faq-section,.demo{grid-template-columns:1fr;gap:34px}.how-steps{grid-template-columns:1fr;gap:26px;margin-top:34px}.how-steps>li{display:grid;grid-template-columns:28px minmax(0,1fr);gap:0 16px}.step-number{grid-row:1/3;margin:0;padding-top:3px}.how-steps h3{margin-bottom:8px}.trust-details{gap:30px}.demo-card{padding:24px}.site-foot nav{margin-left:0;flex-wrap:wrap;gap:18px 24px}.site-foot>p{display:block}.site-foot>p>span{display:block;text-align:left;margin-top:18px}}
@media(max-width:480px){.lockup-zh{display:none}.site-mark{width:20px;height:29px}.steer-wordmark{width:96px;height:22px}.nav-cta .login-link{display:none}.site-nav .btn{padding:9px 13px;font-size:13px}.nav-menu summary{padding:8px 10px}.view-nav{gap:20px}.view-nav svg{width:16px;height:16px}.view-nav>a{gap:7px}.product-screen figcaption{font-size:10px}.feature-heading h2,.trust-details{grid-template-columns:1fr}.field-row{grid-template-columns:1fr}.demo-card{padding:22px 18px}}
@media(max-width:760px){}
@media(max-width:1100px){.draft-feature{gap:36px;grid-template-columns:minmax(0,.8fr) minmax(0,1.4fr)}.lead-visual{grid-template-columns:minmax(0,1fr) 240px;gap:24px}.accounts-feature{gap:56px}}
@media(max-width:760px){.hero{padding-top:112px;padding-bottom:48px}.hero-content{gap:12px}.hero h1{font-size:clamp(30px,6.7vw,44px)}.hero-positioning{font-size:17px}.hero-description{font-size:14px;max-width:30em}.hero-content>.btn{display:inline-flex;margin-top:6px}.product-tour{width:calc(100% - 32px);margin-top:32px}.view-panels{margin-top:14px}.product-tour .product-screen>a{aspect-ratio:1.2}.product-tour .screen-workspace>a{aspect-ratio:600/270}.product-tour .screen-workspace img{position:absolute;max-width:none;width:266.667%;height:auto;left:-37.5%;top:-33.333%}.product-tour .screen-leads img{position:absolute;max-width:none;width:220%;height:auto;left:-30%;top:-10%}.product-tour .screen-content img{position:absolute;max-width:none;width:220%;height:auto;left:-35%;top:-10%}.draft-feature{grid-template-columns:1fr;gap:32px}.draft-copy>p{max-width:100%}.draft-proof .product-screen>a{aspect-ratio:375/795}.draft-proof img{width:426.667%;left:-105.333%;top:-25.786%}.feature-heading{grid-template-columns:1fr;gap:22px;margin-bottom:30px}.feature-heading>p{max-width:100%}.lead-visual{display:flex;flex-direction:column;align-items:stretch;gap:26px}.lead-zoom{max-width:320px;order:0}.lead-proof{order:1}.lead-table-crop{width:1000px}.lead-evidence figcaption{justify-content:space-between;font-size:10px}.inspection-hint{display:inline}.accounts-feature{display:flex;flex-direction:column;gap:32px}.accounts-copy{order:0;width:100%}.accounts-proof{order:1;max-width:300px}.accounts-copy>p{max-width:100%}.video-toggle,.video-fullscreen{bottom:8px;font-size:11px;min-height:36px;padding:7px 9px}.video-toggle{right:calc(var(--g) + 106px)}}
@media(pointer:coarse){.view-nav>a,.quiet-link,.login-link,.product-screen figcaption>a,.nav-menu-body a{min-height:44px}}
html[data-input=keyboard] .btn,html[data-input=keyboard] .btn::before,html[data-input=keyboard] svg,html[data-input=keyboard] .view-nav>a::after{transition:none}
@media(prefers-reduced-motion:reduce){.site *, .site *::before,.site *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

/** Product tabs enhance real anchors; all screens remain readable if JavaScript is unavailable. */
export const SITE_JS = `(() => {
  const root = document.documentElement;
  document.addEventListener('pointerdown', () => root.dataset.input = 'pointer', { passive: true });
  document.addEventListener('keydown', () => root.dataset.input = 'keyboard');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const tour = document.querySelector('[data-product-tour]');
  let viewAnimation;
  if (tour) {
    const nav = tour.querySelector('[data-view-nav]');
    const links = [...tour.querySelectorAll('[data-view-link]')];
    const panels = [...tour.querySelectorAll('[data-view-panel]')];
    let selected = -1;
    function imageState(panel) {
      const img = panel.querySelector('img');
      const status = panel.querySelector('[data-image-status]');
      const state = img.complete ? (img.naturalWidth ? 'ready' : 'error') : 'loading';
      panel.dataset.imageState = state;
      status.hidden = state === 'ready';
      status.textContent = state === 'error' ? '图片暂时没打开，可以通过下方链接查看高清原图。' : '正在打开高清界面…';
    }
    function selectView(index, animate = false, focus = false) {
      if (index < 0 || index >= panels.length || index === selected) return;
      viewAnimation?.cancel(); selected = index;
      links.forEach((link, i) => { link.setAttribute('aria-selected', String(i === index)); link.tabIndex = i === index ? 0 : -1; });
      panels.forEach((panel, i) => panel.hidden = i !== index);
      imageState(panels[index]);
      if (focus) links[index].focus();
      if (animate && !reducedMotion.matches && typeof panels[index].animate === 'function') {
        viewAnimation = panels[index].animate([{ opacity: .25, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' });
      }
    }
    tour.classList.add('is-enhanced'); nav.setAttribute('role', 'tablist');
    links.forEach((link, index) => {
      link.setAttribute('role', 'tab'); link.setAttribute('aria-controls', panels[index].id);
      panels[index].setAttribute('role', 'tabpanel'); panels[index].tabIndex = 0;
      const img = panels[index].querySelector('img');
      img.addEventListener('load', () => imageState(panels[index]));
      img.addEventListener('error', () => imageState(panels[index]));
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); selectView(index, event.detail !== 0);
      });
      link.addEventListener('keydown', event => {
        const moves = { ArrowRight: (index + 1) % links.length, ArrowLeft: (index + links.length - 1) % links.length, Home: 0, End: links.length - 1 };
        if (event.key in moves) { event.preventDefault(); selectView(moves[event.key], false, true); }
      });
    });
    const initial = panels.findIndex(panel => '#' + panel.id === location.hash);
    selectView(initial >= 0 ? initial : 0);
    document.querySelectorAll('[data-tour-open]').forEach(link => link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectView(links.findIndex(item => item.dataset.viewLink === link.dataset.tourOpen), event.detail !== 0);
      nav.scrollIntoView({ block: 'start', behavior: reducedMotion.matches || event.detail === 0 ? 'auto' : 'smooth' });
      if (event.detail === 0) links[selected].focus({ preventScroll: true });
    }));
    reducedMotion.addEventListener('change', () => viewAnimation?.cancel());
  }

  const heroVideo = document.querySelector('[data-hero-video]');
  const videoToggle = document.querySelector('[data-video-toggle]');
  if (heroVideo && videoToggle) {
    let userPaused = false;
    let inView = true;
    const syncVideo = () => {
      const playing = !heroVideo.paused;
      videoToggle.setAttribute('aria-label', playing ? '暂停产品演示动画' : '播放产品演示动画');
      videoToggle.querySelector('span').textContent = playing ? '暂停动画' : '播放动画';
      videoToggle.querySelector('path').setAttribute('d', playing ? 'M8 5v14M16 5v14' : 'M8 5l11 7-11 7z');
    };
    async function playHero(explicit = false) {
      if (!explicit && (userPaused || !inView || document.hidden || reducedMotion.matches)) return;
      if (!heroVideo.hasAttribute('src')) heroVideo.src = heroVideo.dataset.src;
      heroVideo.loop = !reducedMotion.matches;
      try { await heroVideo.play(); } catch { syncVideo(); }
    }
    const fullscreen = document.querySelector('[data-video-fullscreen]');
    if (fullscreen && (heroVideo.requestFullscreen || heroVideo.webkitEnterFullscreen)) {
      fullscreen.hidden = false;
      fullscreen.addEventListener('click', () => {
        if (heroVideo.requestFullscreen) heroVideo.requestFullscreen().catch(() => {});
        else heroVideo.webkitEnterFullscreen();
      });
      document.addEventListener('fullscreenchange', () => { heroVideo.controls = document.fullscreenElement === heroVideo; });
    }
    videoToggle.hidden = false;
    heroVideo.addEventListener('play', syncVideo);
    heroVideo.addEventListener('pause', syncVideo);
    heroVideo.addEventListener('ended', syncVideo);
    heroVideo.addEventListener('error', () => {
      heroVideo.removeAttribute('src'); heroVideo.load(); videoToggle.hidden = true;
    });
    videoToggle.addEventListener('click', () => {
      if (!heroVideo.paused) { userPaused = true; heroVideo.pause(); }
      else { userPaused = false; playHero(true); }
    });
    reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) heroVideo.pause(); else playHero(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) heroVideo.pause(); else playHero(); });
    if ('IntersectionObserver' in window) new IntersectionObserver(entries => {
      inView = entries[0].isIntersecting;
      if (!inView) heroVideo.pause(); else playHero();
    }, {threshold: .15}).observe(heroVideo);
    else playHero();
    syncVideo();
  }
  const roviPresence = document.querySelector('[data-rovi-presence]');
  if (roviPresence && 'IntersectionObserver' in window && !reducedMotion.matches) {
    const roviObserver = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) { roviPresence.classList.add('is-in-view'); roviObserver.disconnect(); }
    }, {threshold:.5});
    roviObserver.observe(roviPresence);
  }
  document.querySelector('[data-reveal-source]')?.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const region = document.querySelector('.lead-inspection');
    const marker = region?.querySelector('.evidence-marker');
    if (!region || !marker) return;
    event.preventDefault();
    const behavior = reducedMotion.matches || event.detail === 0 ? 'auto' : 'smooth';
    region.scrollTo({ left: Math.max(0, marker.offsetLeft - (region.clientWidth - marker.offsetWidth) / 2), behavior });
    region.scrollIntoView({ block:'center', behavior });
    if (event.detail === 0) region.focus({ preventScroll:true });
  });
  const menu = document.querySelector('.nav-menu');
  menu?.addEventListener('click', event => { if (event.target.closest('a')) menu.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && menu?.open) { menu.open = false; menu.querySelector('summary').focus(); } });
  const form = document.querySelector('.demo-form');
  form?.addEventListener('submit', event => {
    if (!form.checkValidity()) {
      event.preventDefault();
      let notice = form.querySelector('.form-error');
      if (!notice) { notice = document.createElement('p'); notice.className = 'form-error'; notice.setAttribute('role','alert'); form.prepend(notice); }
      notice.textContent = '请补全姓名、联系电话和门店名称。'; form.querySelector(':invalid')?.focus(); return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true; button.textContent = '正在提交…'; form.setAttribute('aria-busy', 'true');
  });
  window.addEventListener('pageshow', () => {
    const button = form?.querySelector('button[type="submit"]');
    if (button) { button.disabled = false; button.textContent = '预约演示'; form.removeAttribute('aria-busy'); }
  });
  const error = document.querySelector('.form-error');
  if (error) { error.tabIndex = -1; error.focus(); }
})();`;
