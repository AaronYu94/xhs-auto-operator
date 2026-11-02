/** Rovi, the console's AI companion: mascot geometry (mock/rovi-fold.html), topbar trigger, assistant panel and notices. */
export const ROVI_CSS = String.raw`
:root{--rv-ease:cubic-bezier(.2,.8,.2,1)}

/* mascot */
.rv-mascot{display:block;overflow:visible;width:100%;height:100%}
.rv-mascot .rv-rig,.rv-mascot .rv-body,.rv-mascot .rv-wl,.rv-mascot .rv-wr,.rv-mascot .rv-face,.rv-mascot .rv-shadow{transform-box:view-box}
.rv-mascot .rv-rig{transform-origin:150px 160px;animation:rv-float 3.8s ease-in-out infinite}
.rv-mascot .rv-wl{transform-origin:112px 161px}.rv-mascot .rv-wr{transform-origin:224px 189px}
.rv-mascot .rv-shadow{transform-origin:155px 252px;animation:rv-shadow 3.8s ease-in-out infinite}
.rv-mascot .rv-eye{display:none}
.rv-mascot .rv-eye-default{animation:rv-blink 6.4s ease-in-out infinite;transform-origin:151px 175px;transform-box:view-box}
.rv-mascot[data-expression=default] .rv-eye-default,.rv-mascot[data-expression=thinking] .rv-eye-thinking,.rv-mascot[data-expression=happy] .rv-eye-happy,.rv-mascot[data-expression=focused] .rv-eye-focused,.rv-mascot[data-expression=confused] .rv-eye-confused,.rv-mascot[data-expression=sleeping] .rv-eye-sleeping{display:inline}
.rv-mascot .rv-sym{display:none}
.rv-mascot[data-state=thinking] .rv-wl{animation:rv-think-l 2.4s ease-in-out infinite}
.rv-mascot[data-state=thinking] .rv-wr{animation:rv-think-r 2.4s ease-in-out infinite}
.rv-mascot[data-state=thinking] .rv-rig{animation:rv-ponder 2.4s ease-in-out infinite}
.rv-mascot[data-state=working] .rv-rig{animation:rv-working .46s ease-in-out infinite}
.rv-mascot[data-state=working] .rv-wl{animation:rv-flap-l .23s ease-in-out infinite alternate}
.rv-mascot[data-state=working] .rv-wr{animation:rv-flap-r .23s ease-in-out infinite alternate}
.rv-mascot[data-state=working] .rv-speed{display:inline}
.rv-mascot[data-state=success] .rv-rig{animation:rv-celebrate 2.6s var(--rv-ease) infinite}
.rv-mascot[data-state=success] .rv-wl{animation:rv-open-l 2.6s var(--rv-ease) infinite}
.rv-mascot[data-state=success] .rv-wr{animation:rv-open-r 2.6s var(--rv-ease) infinite}
.rv-mascot[data-state=success] .rv-rays{display:inline;animation:rv-rays 2.6s ease-out infinite}
.rv-mascot[data-state=alert] .rv-wl{animation:rv-alert-l 2.1s ease-in-out infinite}
.rv-mascot[data-state=alert] .rv-alert{display:inline;animation:rv-attention 2.1s ease-in-out infinite}
.rv-mascot[data-state=waiting] .rv-rig{animation:rv-breathe 3.3s ease-in-out infinite}
.rv-mascot[data-state=waiting] .rv-clock{display:inline}
.rv-mascot .rv-hand{transform-origin:245px 48px;transform-box:view-box;animation:rv-turn 5s linear infinite}
.rv-mascot[data-state=sleeping] .rv-rig{animation:rv-sleep 4.5s ease-in-out infinite}
.rv-mascot[data-state=sleeping] .rv-wl{transform:translate(18px,27px) rotate(-14deg)}
.rv-mascot[data-state=sleeping] .rv-wr{transform:translate(-13px,28px) rotate(15deg)}
.rv-mascot[data-state=sleeping] .rv-zz{display:inline;animation:rv-zzz 3s ease-in-out infinite}
.rv-mascot.is-still .rv-rig,.rv-mascot.is-still .rv-shadow,.rv-mascot.is-still .rv-wl,.rv-mascot.is-still .rv-wr{animation:none}
.rv-mascot.is-tiny .rv-shadow,.rv-mascot.is-tiny .rv-sym{display:none!important}
html.rv-paused .rv-mascot *{animation-play-state:paused!important}
@keyframes rv-float{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-7px) rotate(1deg)}}
@keyframes rv-shadow{0%,100%{transform:scaleX(1);opacity:.8}50%{transform:scaleX(.86);opacity:.55}}
@keyframes rv-blink{0%,43%,47%,100%{transform:scaleY(1)}45%{transform:scaleY(.08)}}
@keyframes rv-think-l{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(9deg)}}
@keyframes rv-think-r{0%,100%{transform:rotate(7deg)}50%{transform:rotate(-9deg)}}
@keyframes rv-ponder{0%,100%{transform:translateY(2px) rotate(-4deg)}50%{transform:translateY(-3px) rotate(4deg)}}
@keyframes rv-working{0%,100%{transform:translate(-5px,1px) rotate(-6deg)}50%{transform:translate(5px,-2px) rotate(-2deg)}}
@keyframes rv-flap-l{to{transform:rotate(12deg) scaleX(.94)}}
@keyframes rv-flap-r{to{transform:rotate(-12deg) scaleX(.94)}}
@keyframes rv-celebrate{0%,65%,100%{transform:translateY(0) rotate(0)}18%{transform:translateY(-18px) rotate(-5deg)}34%{transform:translateY(2px) rotate(3deg)}46%{transform:translateY(-5px)}}
@keyframes rv-open-l{0%,65%,100%{transform:rotate(0)}18%,34%{transform:rotate(-14deg)}}
@keyframes rv-open-r{0%,65%,100%{transform:rotate(0)}18%,34%{transform:rotate(13deg)}}
@keyframes rv-rays{0%,65%,100%{opacity:.15}15%,35%{opacity:1}}
@keyframes rv-alert-l{0%,100%,50%{transform:rotate(0)}15%,35%{transform:rotate(17deg)}25%{transform:rotate(10deg)}}
@keyframes rv-attention{0%,50%,100%{transform:translateY(0)}25%{transform:translateY(-8px)}}
@keyframes rv-breathe{0%,100%{transform:scale(1) translateY(0)}50%{transform:scale(1.025) translateY(-3px)}}
@keyframes rv-turn{to{transform:rotate(360deg)}}
@keyframes rv-sleep{0%,100%{transform:translateY(11px) scaleY(.87)}50%{transform:translateY(8px) scaleY(.9)}}
@keyframes rv-zzz{0%,100%{opacity:.4;transform:translateY(2px)}50%{opacity:1;transform:translateY(-7px)}}

/* absorbed page actions live in the panel; the work tray and footer agent line are Rovi's now */
.rv-absorbed,html.rv-on .global-tasks,html.rv-on .workspace-status .agent-now{display:none!important}

/* topbar trigger */
.rv-trigger{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 10px 0 4px;border:1px solid var(--rv-line-2);border-radius:999px;background:var(--rv-surface);color:var(--rv-ink);font:600 12px/1 inherit;cursor:pointer;position:relative;flex:none;transition:border-color .15s,box-shadow .15s}
.rv-trigger:hover{border-color:color-mix(in srgb,var(--rv-primary) 45%,var(--rv-line-2));box-shadow:0 0 0 3px color-mix(in srgb,var(--rv-primary) 10%,transparent)}
.rv-trigger[aria-expanded=true]{border-color:var(--rv-primary);background:var(--rv-soft)}
.rv-trigger:focus-visible{outline:2px solid var(--rv-primary);outline-offset:2px}
.rv-trigger-pet{width:30px;height:28px;margin:-2px 0 0}
.rv-trigger-text{display:flex;flex-direction:column;gap:2px;line-height:1}
.rv-trigger-name{font-size:var(--st-fs-micro);font-weight:650;letter-spacing:.01em}
.rv-trigger-state{font-size:var(--st-fs-micro);font-weight:500;color:var(--rv-muted);white-space:nowrap}
.rv-trigger[data-state=working] .rv-trigger-state,.rv-trigger[data-state=thinking] .rv-trigger-state,.rv-trigger[data-state=waiting] .rv-trigger-state{color:var(--rv-soft-ink)}
.rv-trigger[data-state=success] .rv-trigger-state{color:var(--rv-ok)}
.rv-trigger[data-state=alert] .rv-trigger-state{color:var(--rv-warn)}
.rv-trigger-badge{position:absolute;top:-5px;right:-5px;min-width:17px;height:17px;padding:0 5px;border-radius:var(--st-r-surface);background:var(--rv-primary);color:var(--st-on-accent);font:600 10.5px/17px inherit;text-align:center;box-shadow:0 0 0 2px var(--rv-surface)}
.rv-trigger-badge[hidden]{display:none}
@media (max-width:900px){.rv-trigger{height:36px}.rv-trigger-text{display:none}.rv-trigger{padding:0 4px}}

/* panel */
.rv-panel{position:fixed;z-index:60;top:10px;right:10px;bottom:auto;max-height:calc(100dvh - 20px);width:min(404px,calc(100vw - 20px));display:flex;flex-direction:column;background:var(--rv-surface);color:var(--rv-ink);border:1px solid var(--rv-line);border-radius:var(--st-r-surface);box-shadow:var(--rv-shadow);font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;font-size:var(--st-fs-body);transform:translateX(calc(100% + 24px));opacity:0;visibility:hidden;transition:transform .32s var(--rv-ease),opacity .2s,visibility 0s .32s}
.rv-panel.is-open{transform:none;opacity:1;visibility:visible;transition:transform .32s var(--rv-ease),opacity .2s}
@media (max-width:640px){.rv-form textarea{font-size:var(--st-fs-head)}.rv-panel{top:auto;right:0;bottom:0;left:0;width:auto;height:min(86vh,720px);border-radius:var(--st-r-surface) var(--st-r-surface) 0 0;transform:translateY(104%)}}
.rv-head{display:flex;align-items:center;gap:12px;padding:14px 12px 12px 14px;border-bottom:1px solid var(--rv-line)}
.rv-head-pet{width:58px;height:54px;flex:none}
.rv-head-copy{flex:1;min-width:0}
.rv-head-copy strong{display:block;font-size:var(--st-fs-head);font-weight:650;letter-spacing:.01em}
.rv-status{display:flex;align-items:center;gap:6px;margin-top:5px;font-size:var(--st-fs-micro);color:var(--rv-muted);min-width:0}
.rv-status span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-dot{width:7px;height:7px;border-radius:50%;background:var(--st-ok);flex:none}
.rv-panel[data-state=working] .rv-dot,.rv-panel[data-state=thinking] .rv-dot,.rv-panel[data-state=waiting] .rv-dot{background:var(--rv-primary);animation:rv-pulse 1.2s ease-in-out infinite}
.rv-panel[data-state=alert] .rv-dot{background:var(--st-warn)}
.rv-panel[data-state=sleeping] .rv-dot{background:var(--st-muted)}
@keyframes rv-pulse{50%{opacity:.35}}
.rv-icon-btn{width:30px;height:30px;display:grid;place-items:center;border:0;border-radius:var(--st-r-control);background:transparent;color:var(--rv-muted);cursor:pointer;flex:none}
.rv-icon-btn:hover{background:var(--rv-soft);color:var(--rv-ink)}
.rv-icon-btn:focus-visible,.rv-item:focus-visible,.rv-send:focus-visible{outline:2px solid var(--rv-primary);outline-offset:1px}
.rv-icon{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.rv-scroll{flex:0 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:14px 14px 4px}
.rv-log{display:flex;flex-direction:column;gap:8px;margin:14px 0 8px}.rv-log:empty{display:none}.rv-greet{margin-bottom:2px}
.rv-msg{max-width:92%;padding:10px 13px;border-radius:var(--st-r-surface);line-height:1.65;font-size:var(--st-fs-body);white-space:pre-line;word-break:break-word}
.rv-msg.is-rovi{align-self:flex-start;background:var(--rv-canvas);border:1px solid var(--rv-line);border-top-left-radius:4px}
.rv-msg.is-user{align-self:flex-end;background:var(--rv-primary);color:var(--st-on-accent);border-top-right-radius:4px}
.rv-msg.is-ok{border-color:color-mix(in srgb,var(--rv-ok) 30%,var(--rv-line))}
.rv-msg.is-err{border-color:color-mix(in srgb,var(--rv-err) 35%,var(--rv-line));color:var(--rv-ink)}
.rv-msg a{display:inline-flex;align-items:center;gap:3px;margin-top:6px;color:var(--rv-soft-ink);font-weight:600;text-decoration:none}
.rv-msg a:hover{text-decoration:underline}
.rv-sec{margin:18px 0 4px}
.rv-sec[hidden]{display:none}
.rv-sec h3{display:flex;align-items:baseline;gap:6px;margin:0 0 4px;font-size:var(--st-fs-meta);font-weight:600;color:var(--rv-muted)}
.rv-sec-n{font-family:var(--st-font-num);font-variant-numeric:tabular-nums;color:var(--rv-ink)}
.rv-list{display:flex;flex-direction:column}
.rv-todo{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:9px 2px;border-bottom:1px solid var(--rv-line);color:var(--rv-ink);text-decoration:none;font-size:var(--st-fs-item)}
.rv-todo:hover .rv-todo-label{text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--rv-line-2)}
.rv-todo-n{font-family:var(--st-font-num);font-variant-numeric:tabular-nums;font-weight:650;font-size:var(--st-fs-head)}
.rv-work{display:flex;flex-direction:column;gap:2px;padding:9px 2px;border-bottom:1px solid var(--rv-line);color:var(--rv-ink);text-decoration:none}
.rv-work:hover b{text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--rv-line-2)}
.rv-work-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.rv-work-head b{font-weight:600;font-size:var(--st-fs-body)}
.rv-work-meta{flex:none;font-size:var(--st-fs-micro);color:var(--rv-muted);font-family:var(--st-font-num);font-variant-numeric:tabular-nums}
.rv-work[data-state=running] .rv-work-meta{color:var(--rv-soft-ink)}
.rv-work[data-state=failed] .rv-work-meta{color:var(--rv-err)}
.rv-work-detail{font-size:var(--st-fs-meta);line-height:1.55;color:var(--rv-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rv-dock{flex:none;border-top:1px solid var(--rv-line);padding-top:10px}
.rv-suggest{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px;max-height:144px;overflow:auto;scrollbar-width:thin}
.rv-suggest::-webkit-scrollbar{display:none}
.rv-suggest[hidden]{display:none}
.rv-chip{flex:none;min-height:36px;height:auto;padding:0 10px;border:1px solid var(--rv-line-2);border-radius:var(--st-r-pill);background:var(--rv-surface);color:var(--rv-ink);font:inherit;font-size:var(--st-fs-meta);cursor:pointer;white-space:nowrap}
.rv-chip:hover{border-color:var(--rv-primary);color:var(--rv-soft-ink)}
.rv-chip[aria-disabled=true]{opacity:.6;cursor:progress}
.rv-chip:focus-visible{outline:2px solid var(--rv-primary);outline-offset:1px}
.rv-bar{height:3px;border-radius:var(--st-r-tag);background:var(--rv-line);overflow:hidden;margin-top:4px}
.rv-bar i{display:block;height:100%;width:40%;border-radius:var(--st-r-tag);background:linear-gradient(90deg,var(--st-accent-line),var(--rv-primary));animation:rv-indet 1.4s ease-in-out infinite}
@keyframes rv-indet{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}
.rv-form{display:flex;gap:8px;padding:10px 14px 14px}
.rv-form textarea{flex:1;min-width:0;height:42px;max-height:120px;resize:none;border:1px solid var(--rv-line-2);border-radius:var(--st-r-surface);padding:11px 12px;background:var(--rv-surface);color:var(--rv-ink);font:inherit;font-size:var(--st-fs-body);line-height:1.45;caret-color:var(--rv-primary)}
.rv-form textarea::placeholder{color:var(--rv-muted)}
.rv-form textarea:focus{outline:none;border-color:var(--rv-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--rv-primary) 14%,transparent)}
.rv-send{width:42px;height:42px;border:0;border-radius:var(--st-r-surface);background:var(--rv-primary);color:var(--st-on-accent);display:grid;place-items:center;cursor:pointer;flex:none}
.rv-send:hover{background:var(--rv-primary-2)}
.rv-send[disabled]{opacity:.55;cursor:progress}
.rv-send .rv-icon{width:18px;height:18px}

/* notice (bottom-right) */
.rv-notice{position:fixed;z-index:61;right:18px;bottom:18px;width:min(340px,calc(100vw - 36px));display:flex;align-items:center;gap:12px;padding:10px 36px 10px 8px;background:var(--rv-surface);color:var(--rv-ink);border:1px solid var(--rv-line);border-radius:var(--st-r-surface);box-shadow:var(--rv-shadow);font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;cursor:pointer;transform:translateY(16px);opacity:0;transition:transform .3s var(--rv-ease),opacity .2s}
.rv-notice.is-in{transform:none;opacity:1}
.rv-notice-pet{width:56px;height:50px;flex:none}
.rv-notice strong{display:block;font-size:var(--st-fs-body);margin-bottom:3px}
.rv-notice p{margin:0;font-size:var(--st-fs-micro);line-height:1.55;color:var(--rv-muted)}
.rv-notice .rv-icon-btn{position:absolute;top:6px;right:6px;width:24px;height:24px}
html.rv-open .rv-notice{display:none}
html.rv-on #toast{visibility:hidden!important}
@media(max-width:640px){.rv-scroll{flex:1}.rv-chip{min-height:44px}.rv-icon-btn{width:44px;height:44px}.rv-suggest{max-height:144px}}

/* Rovi on a page. One rule: the character marks what Rovi did or is doing, and stands still unless its state is news. */
.rv-art{display:inline-block;flex:none;line-height:0;vertical-align:middle}
.rv-art>.rv-mascot{width:100%;height:100%}
.rv-btn-pet{display:inline-block;width:20px;height:18px;margin:-3px 3px -3px -4px;vertical-align:middle;flex:none}
[aria-busy=true] .rv-btn-pet .rv-rig{animation:rv-working .46s ease-in-out infinite}
[aria-busy=true] .rv-btn-pet .rv-wl{animation:rv-flap-l .23s ease-in-out infinite alternate}
[aria-busy=true] .rv-btn-pet .rv-wr{animation:rv-flap-r .23s ease-in-out infinite alternate}
.rv-empty{display:flex;align-items:center;gap:14px}
.rv-empty-pet{width:46px;height:42px;opacity:.92}
.rv-tag{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px 0 3px;border-radius:var(--st-r-control);background:var(--rv-soft);color:var(--rv-soft-ink);font-size:var(--st-fs-micro);font-weight:550;line-height:1;white-space:nowrap;vertical-align:middle}
.rv-tag-pet{width:19px;height:17px}
.rv-title-pet{width:24px;height:22px;margin:-5px 5px -5px 0}
summary.rv-titled{display:list-item}
.rv-command{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;align-items:start}
.rv-command-pet{width:76px;height:70px;margin-top:-4px}
.rv-command form{min-width:0}
.rv-bubble{position:relative;display:block;margin:0;padding:10px 14px;border:1px solid var(--rv-line);border-radius:var(--st-r-surface);border-top-left-radius:4px;background:var(--rv-canvas);color:var(--rv-muted);font-size:var(--st-fs-body);line-height:1.6;font-weight:400;max-width:62ch}
.rv-bubble b{display:block;margin-bottom:2px;color:var(--rv-ink);font-size:var(--st-fs-item);font-weight:600}
.rv-command>div>.btn{margin-top:10px}
@media (max-width:640px){.rv-command{grid-template-columns:1fr}.rv-command-pet{width:56px;height:52px}}
.rv-run-pet{width:64px;height:58px;margin:-6px -4px -6px -6px}
.rv-studio-pet{width:52px;height:48px;flex:none}
.studio-progress:not([hidden]){display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.studio-progress progress{flex:1;min-width:140px}
.studio-progress [data-studio-phase]{flex-basis:100%;margin:0}
.rv-studio-empty-pet{display:block;width:96px;height:88px;margin:0 auto 10px}
.rv-greeting{align-items:center!important;gap:16px}
.rv-greeting>div{flex:1;min-width:0}
.rv-greeting-pet{width:78px;height:72px;margin:-8px -4px -8px -8px}
@media (max-width:640px){.rv-greeting{flex-wrap:wrap}.rv-greeting-pet{width:56px;height:52px}}
.rv-run-icon{width:24px;height:22px}
.rv-note{display:flex;align-items:center;gap:12px;margin:0 0 16px;padding:10px 12px 10px 8px;border:1px solid var(--st-line);border-radius:var(--st-r-surface);background:var(--st-surface)}
.rv-note-pet{width:34px;height:32px}
.rv-note p{flex:1;min-width:0;margin:0;font-size:var(--st-fs-body);color:var(--st-text-2);line-height:1.55}
.rv-note .btn{flex:none}
@media (max-width:640px){.rv-note{flex-wrap:wrap}.rv-note .btn{margin-left:46px}}
.rv-cv-pet{display:block;width:72px;height:66px;margin-bottom:8px}
@media (prefers-reduced-motion:reduce){.rv-mascot *,.rv-panel,.rv-notice{animation:none!important;transition:none!important}.rv-mascot[data-state=success] .rv-wl{transform:rotate(-12deg)}.rv-mascot[data-state=success] .rv-wr{transform:rotate(12deg)}}
`;

