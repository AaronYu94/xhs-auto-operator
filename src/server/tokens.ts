/**
 * The console's one set of design tokens (redesign step 1, 2026-11-01). Server pages, the React workspace, the shared
 * navigation and Rovi all read these and nothing else: 6 neutrals, 1 violet (Rovi and primary actions), 3 states,
 * 6 font sizes, 3 radii. Component CSS refers to tokens; it never defines its own palette.
 *
 * Theme: light by default; `[data-theme=dark]` (both shells set it, the React one also sets `.dark` for Tailwind) or,
 * with no explicit choice, the OS preference.
 *
 * The `--st-gold*` names are retired aliases of the violet so older rules keep rendering until they are rewritten.
 */
const LIGHT = `
 --st-canvas:#ffffff;--st-surface:#ffffff;--st-surface-2:#f7f7f9;--st-sunken:#efeef4;
 --st-line:#e6e5ed;--st-line-strong:#d7d6e0;--st-hover:#f2f1f6;--st-selected:#ebeaf2;
 --st-text:#1b1a22;--st-text-2:#4a4955;--st-muted:#73727e;
 --st-accent:#5a4fe3;--st-accent-ink:#4a3fd0;--st-accent-soft:#efedfd;--st-accent-line:#d9d5fb;--st-on-accent:#ffffff;
 --st-ok:#2f7a52;--st-ok-soft:#e8f3ec;--st-warn:#94600f;--st-warn-soft:#f8efdd;--st-bad:#b03e33;--st-bad-soft:#f8e8e5;
 --st-mark-a:#7b72ee;--st-mark-b:#5a4fe3;--st-mark-fold:#3f36b0;--st-mark-end:#2a2470;
 --st-lift:0 1px 2px rgba(27,26,34,.06);--st-float:0 18px 48px -18px rgba(42,36,112,.28),0 2px 8px rgba(27,26,34,.06);`;
const DARK = `
 --st-canvas:#18181d;--st-surface:#18181d;--st-surface-2:#121216;--st-sunken:#24242c;
 --st-line:#2a2a33;--st-line-strong:#3a3a45;--st-hover:#22222a;--st-selected:#2a2933;
 --st-text:#ecebf3;--st-text-2:#c3c2cf;--st-muted:#9a99a8;
 --st-accent:#8c84ff;--st-accent-ink:#a9a3ff;--st-accent-soft:#25223f;--st-accent-line:#3d3870;--st-on-accent:#141218;
 --st-ok:#7fcfa2;--st-ok-soft:#18281f;--st-warn:#e3b064;--st-warn-soft:#2c2418;--st-bad:#ee9284;--st-bad-soft:#2f1c1a;
 --st-mark-a:#b3adff;--st-mark-b:#8c84ff;--st-mark-fold:#6a62e0;--st-mark-end:#4a43b8;
 --st-lift:0 1px 2px rgba(0,0,0,.35);--st-float:0 18px 48px -18px rgba(0,0,0,.7),0 2px 8px rgba(0,0,0,.3);
 color-scheme:dark;`;

/** Names everything else derives from the palette above, so they follow the theme without being redefined. */
const DERIVED = `
 --primary:var(--st-accent);--st-primary-bg:var(--st-accent);--st-primary-fg:var(--st-on-accent);--st-primary-hover:var(--st-accent-ink);--st-primary:var(--st-accent);
 --st-gold:var(--st-accent);--st-gold-ink:var(--st-accent-ink);--st-gold-soft:var(--st-accent-soft);--st-gold-line:var(--st-accent-line);
 --st-fs-micro:12px;--st-fs-meta:12px;--st-fs-body:13px;--st-fs-item:14px;--st-fs-head:16px;--st-fs-page:20px;--st-fs-metric:24px;
 --st-r-tag:4px;--st-r-control:6px;--st-r-surface:12px;--st-r-pill:999px;
 --st-r-xl:var(--st-r-surface);--st-r-lg:var(--st-r-surface);--st-r-md:var(--st-r-control);--st-r-sm:var(--st-r-control);
 --st-ctl:32px;--st-ctl-sm:30px;--st-sidebar-w:224px;--st-sidebar-rail:60px;--st-rail-w:320px;
 --st-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC","Segoe UI",sans-serif;
 --st-font-num:"SF Pro Display",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;
 --st-font-mono:"SF Mono",ui-monospace,Menlo,Consolas,monospace;
 --st-ease:cubic-bezier(.2,.8,.2,1);--st-t-fast:150ms;--st-t-base:200ms;--st-t-slow:250ms;
 --border:var(--st-line);--amber:var(--st-warn);--red:var(--st-bad);--green:var(--st-ok);
 --nav-text:var(--st-text);--nav-muted:var(--st-muted);--nav-selected:var(--st-selected);
 --rv-surface:var(--st-surface);--rv-canvas:var(--st-surface-2);--rv-line:var(--st-line);--rv-line-2:var(--st-line-strong);
 --rv-ink:var(--st-text);--rv-muted:var(--st-muted);--rv-primary:var(--st-accent);--rv-primary-2:var(--st-accent-ink);
 --rv-soft:var(--st-accent-soft);--rv-soft-ink:var(--st-accent-ink);--rv-ok:var(--st-ok);--rv-warn:var(--st-warn);--rv-err:var(--st-bad);
 --rv-shadow:var(--st-float);
 --radius:8px;
 --background:var(--st-canvas);--foreground:var(--st-text);--card:var(--st-surface);--card-foreground:var(--st-text);
 --popover:var(--st-surface);--popover-foreground:var(--st-text);--primary-foreground:var(--st-on-accent);
 --secondary:var(--st-surface-2);--secondary-foreground:var(--st-text);--muted:var(--st-surface-2);--muted-foreground:var(--st-muted);
 --accent:var(--st-hover);--accent-foreground:var(--st-text);--destructive:var(--st-bad);
 --input:var(--st-line-strong);--ring:var(--st-accent);
 --chart-1:var(--st-accent);--chart-2:var(--st-ok);--chart-3:var(--st-warn);--chart-4:var(--st-text-2);--chart-5:var(--st-bad);
 --sidebar:var(--st-surface-2);--sidebar-foreground:var(--st-text);--sidebar-primary:var(--st-accent);--sidebar-primary-foreground:var(--st-on-accent);
 --sidebar-accent:var(--st-selected);--sidebar-accent-foreground:var(--st-text);--sidebar-border:var(--st-line);--sidebar-ring:var(--st-accent);`;

export const TOKENS_CSS = `:root{${LIGHT}${DERIVED}}
:root[data-theme=dark],:root.dark{${DARK}}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]):not(.light){${DARK}}}
`;
