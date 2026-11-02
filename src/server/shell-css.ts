/**
 * The one topbar both shells draw (server pages and the React workspace): page title on the left, then the demo
 * tag, search, store, Rovi and the theme switch. Loaded last among the shell styles, and into the workspace head.
 */
export const SHELL_CSS = `
.app .topbar,.workspace-topbar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:12px;height:56px;min-height:56px;padding:0 20px;background:var(--st-surface);border-bottom:1px solid var(--st-line);flex-wrap:nowrap}
.workspace-heading{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.topbar-title{display:flex;align-items:center;gap:6px;margin:0;font-size:var(--st-fs-head);font-weight:650;line-height:1.3;color:var(--st-text);white-space:nowrap;min-width:0;letter-spacing:0}
.topbar-title .hint{font-size:var(--st-fs-body);font-weight:400}
.topbar-title a{color:inherit;text-decoration:none}
.workspace-heading .subtitle{font-size:var(--st-fs-meta);color:var(--st-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:280px;padding-left:10px;border-left:1px solid var(--st-line)}
.topbar-right{margin-left:auto;display:flex;align-items:center;gap:8px;flex:none}
.app .topbar .mode-pill,.workspace-topbar .mode-pill{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:var(--st-r-tag);font-size:var(--st-fs-micro);font-weight:600;white-space:nowrap}
.mode-simulation{background:var(--st-warn-soft);color:var(--st-warn)}
.mode-none{background:var(--st-bad-soft);color:var(--st-bad)}
.topbar .search,.workspace-topbar .search{display:flex;align-items:center;gap:6px;width:200px;height:30px;padding:0 10px;border:1px solid var(--st-line);border-radius:var(--st-r-control);background:var(--st-surface);color:var(--st-muted)}
.topbar .search input,.workspace-topbar .search input{flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;font-size:var(--st-fs-meta);color:var(--st-text);padding:0;box-shadow:none}
.topbar .search svg,.workspace-topbar .search svg{width:14px;height:14px;flex:none}
.topbar .store-pill,.workspace-topbar .store-pill{display:inline-flex;align-items:center;height:var(--st-ctl);padding:0 2px 0 10px;border:1px solid var(--st-line);border-radius:var(--st-r-control);background:var(--st-surface)}
.topbar .store-select,.workspace-topbar .store-select{border:0;background:transparent;font-size:var(--st-fs-meta);height:calc(var(--st-ctl) - 2px);padding:0 4px 0 0;max-width:160px;color:var(--st-text);cursor:pointer;min-height:0}
.sub-links{display:flex;gap:18px;margin:0 0 20px;border-bottom:1px solid var(--st-line);font-size:var(--st-fs-body);overflow-x:auto;scrollbar-width:none}
.sub-links a{padding:0 0 9px;color:var(--st-muted);text-decoration:none;white-space:nowrap}.sub-links a:hover{color:var(--st-text)}
.sub-links a.is-on{color:var(--st-text);font-weight:600;box-shadow:inset 0 -2px 0 var(--st-text)}
.ops-heading-links{display:inline-flex;gap:14px}
@media (max-width:900px){.app .topbar,.workspace-topbar{padding:0 12px;gap:8px}.topbar .search,.workspace-topbar .search,.workspace-heading .subtitle{display:none}.topbar-title{font-size:var(--st-fs-item)}}
@media (max-width:520px){
.app .topbar,.workspace-topbar{height:auto;min-height:96px;flex-wrap:wrap;padding-block:8px;gap:6px 10px;align-content:center}
.topbar-right{display:contents}.workspace-heading{flex:1}.topbar .store-pill,.workspace-topbar .store-pill{display:inline-flex;order:5;flex:1 1 190px;min-width:0;height:32px}
.topbar .store-select,.workspace-topbar .store-select{max-width:100%;width:100%}
.app .topbar .mode-pill,.workspace-topbar .mode-pill{display:inline-flex;order:6;max-width:100%;height:28px}
.topbar .icon-btn,.workspace-topbar [data-slot=button],.topbar .hint>summary,.workspace-topbar .hint>summary{min-width:44px;min-height:44px}
.topbar .rv-trigger,.workspace-topbar .rv-trigger{margin-left:auto}
.workspace-topbar .workspace-heading{flex:0 0 auto}
.workspace-topbar>.global-tasks{flex:1 1 100px;margin-left:0}
.workspace-topbar>.global-tasks>summary{max-width:100%;min-width:0}
.hint[open] .hint-body{position:fixed;left:16px;right:16px;top:104px;width:auto;max-width:none;max-height:calc(100dvh - 128px);overflow:auto}
}
.nav-glyph svg,[data-slot=sidebar-menu-button]>svg,.search svg,.st-icon,.rv-icon,.btn svg:not(.rv-mascot){stroke-width:1.75}
.btn svg:not(.rv-mascot){width:16px;height:16px}
.reference-model>summary::before{display:none!important}
.empty.rv-empty{display:flex;align-items:center;gap:16px;padding:24px 0;border:0;background:transparent;border-radius:0;color:var(--st-muted)}
.empty.rv-empty .rv-empty-pet{width:56px;height:52px;flex:none}

`;
