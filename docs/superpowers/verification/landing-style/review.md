# Landing page style review

Scope: public `/welcome` page only. No deployment or business-data changes.

Aligned the page with the console neutral/violet identity. Removed decorative rotation and perspective. Organized the introduction around goals, execution, and human decisions. Kept the existing anonymized historical images, dated customer results, login routes, and demo-request endpoint.

## Verification
- `npm run typecheck`: passed.
- `node --test test/unit/server/landing.test.ts`: 4 passed.
- Browser: desktop and narrow viewport inspected; narrow DOM viewport and document width both 354px (no horizontal overflow).
- Mobile menu opens, follows FAQ anchor and closes; FAQ expands.
- Empty demo submission focuses the required name field and leaves submit enabled; no real request submitted. Persistence and server error/success cases covered by existing tests.
- Temporary viewport restored. Local preview remains available at http://127.0.0.1:4173/welcome.

## Design detector review
Impeccable detector reported advisory differences from the console scale: larger landing-page heading sizes, screenshot/form radii, and selection/error colors. These are intentional public-page reading-scale choices; shared brand and control styling remains neutral/violet. No claim of dark-mode visual validation. Historical images remain visibly labeled rather than presented as the current console.

## Production release follow-up
- Reviewed and refined select chevron, FAQ disclosure indicator, control hover/pressed states, dark-theme action contrast and touch targets. Kept native select option picker and validation behavior.
- Local build: 1,441 tests passed. Server staging build against the existing production source plus the two landing files: 1,434 tests passed.
- Deployed only `src/server/pages/landing.ts` and `src/server/site-css.ts`; other application code and environment unchanged.
- Database and previous landing sources backed up to `/opt/xhs-operator/landing-backup-20261101-082716`. No running workflow at release precheck. Service restarted and readiness passed.
- Verified live `/welcome`: refreshed styling, all three images loaded, custom select and FAQ styles applied. Screenshot: production.png.
- The detector returned 22 advisory scale/color differences, no non-advisory findings. Native option pickers remain intentional for keyboard and mobile accessibility.

## Current product screenshots
Replaced all three historical screenshot assets with captures of the current real application: workspace, lead inbox, lead detail with score breakdown expanded. Browser capture at 1440×960, lossless WebP encoding. Exported DOM copies were rendered locally with scripts removed and customer identifiers, avatars, quotes/source content masked before capture; original data and app pages unchanged. Case statistics retain their historical dates; image captions describe current-version captures and point-in-time state.
Local and server typecheck plus 4 landing tests passed. Three production images loaded with content hash d4e6f68f68. Backup: /opt/xhs-operator/landing-images-backup-20261101-083103.
