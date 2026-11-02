# T11 implementation report

Implemented using the existing brand → model → model_year → trim facts; no series field or migration. Legacy arbitrary model names remain intact, with no inferred series.

- `/vehicles` distinguishes registered catalog models/years/configurations, image models/years, configurations missing usable price or inventory evidence, and asset-only years. Canonical dealer operating-brand scope applies to catalog and materials; same model name across brands/years stays separate.
- Configurations remain individual factual cards inside model/year groups. Added brand/model/year filters, preserved filters in tabs, details and return links, and retained an explicit empty-match recovery. Additive API model/year filters reject invalid years; unknown scope does not expand to all cars.
- Reference-library model selector retains brand identity; detail libraries retain selected brand. Each material year links to server-validated identity-only add prefill. Trim, price and inventory remain blank. Viewing material never creates or restores facts.
- `inventory_recorded` distinguishes missing inventory evidence from zero/reserved/sold rows. A valid MSRP remains a usable price when current_price is null. Legacy zero MSRP is displayed as missing and omitted from grounded zero-price references/context.
- Setup copy no longer implies saving a price form records stock. Its material-only action prefills the exact material identity. A direct competitor-plan link opens `/operations?dealer=…#new-plan`; competitor catalog registration and relaxed brand policies are unnecessary.
- Explicit cross-group/operating-brand detail selection no longer silently switches stores.

Verification:
- `npm run typecheck`: pass after final changes.
- `node --test test/unit/server/vehicles-page.test.ts test/unit/server/vehicle-lineup.test.ts test/unit/server/vehicle-references.test.ts test/unit/vehicle-brain/vehicle-brain.test.ts test/unit/server/no-internals.test.ts`: 33 pass, 0 fail after final changes.
- `npm run test:unit`: 1535 pass, 0 fail before final presentation grouping cleanup; focused suite/typecheck rerun after that cleanup.
- Added fixture-only coverage for multi-brand canonical aliases, same-name cross-brand/year/configuration records, archived-only material, absent/zero/reserved inventory evidence, valid MSRP with null current price, legacy zero price, identity-only scoped prefill and read-only rendering.

No production/provider actions, actual inventory changes, frontend bundle changes or deployment. Root owns browser acceptance/review. Root's untracked acceptance document was left untouched.

## Review follow-up

Addressed both P2 findings in `task-11-review.md`:
- Material image/read, replacement and upload authorize canonical dealer operating-brand aliases through the same `dealerCarries` rule used by material rendering. Group ownership remains required. Endpoint tests now read and replace a BMW asset after changing the operating-brand spelling to 宝马, and reject both operations for a genuinely foreign brand and cross-group access.
- Asset prefill validates the complete canonical brand/model/year identity, then prefills the actual matched year's stored brand/model/year. Added X5/2026 + x5/2025 with mixed BMW/宝马 regression coverage; both leave trim, prices and stock blank and preserve catalog count.

Fresh verification: `npm run typecheck` passes; the same five-file focused command above now passes 34 tests, 0 failures. No frontend change. Parent browser investigation confirmed the competitor link navigates normally; the observed prefill-page click was covered by the open add-form overlay, so no navigation interception change was made.

## Final suite compatibility and unfinished registry audit

Updated the onboarding E2E assertion from “1 款车型” to “1 条配置资料”, plus explicit catalog assertions for 1 model / 1 year / 1 configuration and its 2026 year subgroup. This checks the new count semantics rather than weakening the assertion.

Audited `exception_filters` and `lead_filters_more`: retained both entries and their corresponding placeholders because old overview links still use unsupported legacy filtering parameters, and direct brand/account/date picker controls remain absent. Removed the stale claim that no private-message review queue exists; clarified that current task/goal/date scope links work while direct selection controls remain unfinished. No new filtering implementation.

Fresh checks: `node --test test/e2e/console.e2e.test.ts test/unit/server/unfinished.test.ts` — 9 pass, 0 fail; `npm run typecheck` — pass. No production changes.
