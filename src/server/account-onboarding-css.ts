export const ACCOUNT_ONBOARDING_CSS = `
.onboard-dialog{width:min(480px,calc(100vw - 32px));max-height:calc(100dvh - 40px);padding:0;border:1px solid var(--st-line);border-radius:var(--st-r-surface);background:var(--st-surface);color:var(--st-text);overflow:auto}
.onboard-dialog::backdrop{background:#0008}
.onboard-dialog [hidden]{display:none!important}
.onboard-heading{display:flex;align-items:center;justify-content:space-between;padding:20px 24px;border-bottom:1px solid var(--st-line);gap:16px}
.onboard-heading h2{font-size:var(--st-fs-head);margin:0}.onboard-body{padding:24px;display:flex;flex-direction:column;gap:16px}.onboard-body p{margin:0;line-height:1.65}
.onboard-status{font-weight:600}.onboard-qr{width:224px;height:224px;object-fit:contain;align-self:center;background:#ffffff;padding:12px;border-radius:var(--st-r-control)}.onboard-qr[hidden]{display:none}
.onboard-progress{display:flex;flex-direction:column;gap:12px}.onboard-progress progress{display:block;width:100%;height:4px;border:0;border-radius:var(--st-r-tag);overflow:hidden;accent-color:var(--st-primary-bg);background:var(--st-line)}.onboard-progress progress::-webkit-progress-bar{background:var(--st-line);border-radius:var(--st-r-tag)}.onboard-progress progress::-webkit-progress-value{background:var(--st-primary-bg);border-radius:var(--st-r-tag)}.onboard-progress progress::-moz-progress-bar{background:var(--st-primary-bg)}.onboard-progress progress:indeterminate{background:var(--st-line)}.onboard-progress progress:indeterminate::-webkit-progress-bar{background:linear-gradient(90deg,var(--st-line) 0%,var(--st-primary-bg) 50%,var(--st-line) 100%);background-size:200% 100%;animation:onboard-loading 1.8s ease-in-out infinite}.onboard-progress .onboard-status{font-size:var(--st-fs-body);font-weight:500;color:var(--st-text-2)}@keyframes onboard-loading{from{background-position:100% 0}to{background-position:-100% 0}}@media(prefers-reduced-motion:reduce){.onboard-progress progress:indeterminate::-webkit-progress-bar{animation:none}}
.onboard-actions{display:flex;flex-wrap:wrap;gap:8px}.onboard-actions:empty{display:none}
.onboard-error{color:var(--red);font-size:var(--st-fs-body)}.onboard-error:empty{display:none}
.onboard-profile{display:flex;gap:14px;align-items:center;padding:16px 0;border-bottom:1px solid var(--st-line)}.onboard-profile img{width:52px;height:52px;border-radius:50%;object-fit:cover}.onboard-profile h3{margin:0 0 4px}
@media(max-width:540px){.onboard-heading,.onboard-body{padding:18px}.onboard-body input:not([type=checkbox]){font-size:var(--st-fs-head)}}
`;
