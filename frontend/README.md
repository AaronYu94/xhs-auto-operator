# Steer live workspace

React/Tailwind client using Shadcn Admin UI components and theme (MIT; upstream attribution in LICENSE). This package is a build-time dependency only; the TypeScript server serves compiled assets and remains dependency-free at runtime.

Build: `npm ci --prefix frontend && npm run build:frontend` from the repository root. The authenticated `/workspace` route and `/` serve the client once built. `/operations` retains the established goal-management page. Without a built client, `/` retains the previous console.

The client reads `/api/workspace?dealer=…` through the existing session. Loading/refreshing is read-only, scoped to the selected dealer, bounded to 200 content records / 50 goals / 20 runs, and excludes account connection secrets. It does not enable a scheduler or call sending/publishing APIs. Operational links preserve the dealer and lead into established approval, binding, editing, and Worker workflows. Existing server-rendered controls receive matching theme tokens; they are not all rewritten as React forms.

No snapshot files or production credentials belong in this package. `dist/` must be built before a release; `mock/` is excluded from deployment.

Business pages share the same navigation groups, inset shell, typography and control tokens through `BUSINESS_SHELL_CSS`. Their existing routes, action attributes, validation and forms remain authoritative.

The live work queue separates content approval, outreach review and reply review from handoff, appointment confirmation, publishing and sending. Counts and sidebar badges use `src/server/work-queue.ts`; every query is dealer-scoped. Each category returns its oldest 200 records with direct record links; totals count all eligible records. A customer may have separate draft and handoff items. Browsing never approves, sends or publishes.
