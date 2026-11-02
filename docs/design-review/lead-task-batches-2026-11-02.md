# Task-first lead page redesign — 2026-11-02

User decision: 按搜索任务组织：先选任务，再看这次找到的客户. Approved decision-board direction: batches; code-led HTML sketch, not an approved image comp.

## Delivered

- Default lead entry lists search executions with time, business title, customer count and truthful outcome. Latest task opens inline; other tasks remain collapsed.
- Selected task contains compact customer intent, exact query/source and follow-up action. Shared task context is not repeated per customer.
- Task name/state search is separate from customer filters. Native links preserve selected task through detail and return. All-customer view keeps historical/unassigned sources available.
- Empty and blocked tasks remain visible and offer distinct record/repair destinations. Filtered-empty recovery is separate.
- Bounded task queries avoid rendering full execution history. Legacy closed/filter URLs, cross-task pagination scope and displayed-title search have regression coverage.

## Verification

Implementation commits: 1fc0911, 9413a02. Independent code review: approved. Independent visual review: ship, after one combined repair and one confirmation pass. Static detector: zero findings (one run).

Final local checks: npm test — 1,730 passed, zero failed; npm run build and npm run build:frontend passed. Includes Node unit/integration/e2e suites; external provider capabilities are not certified by local suites.

Computer Use checked desktop 1800/1280, dark 1280 and mobile 390; mobile nested scrolling was captured in successive viewport images. Confirmed task switching with the same customer but different recorded queries, detail-return scope, all 18 fixture customers via all-customer view, task-name search, and distinct empty/blocked recovery. No real customer actions performed.

Design evidence uses simulation fixtures. Screenshot-based finish review does not assert numerical contrast or every historical row. Missing historical query data remains explicitly unknown; redesign does not add external sending/receiving capabilities.

## Release

Deployed product commit `9413a02034aead3270fc62c04936b3479257f97f` to https://yuke-ai.com on 2026-11-02 17:53 UTC. Clean source manifest: 643 files verified; remote frontend/build gates passed. Production readiness: ready, live provider, schema 21 with no pending migrations; SQLite quick/FK checks passed.

Database backup: `/var/lib/xhs-operator/backups/pre-9413a02-20261102-175352.db`.
Rollback code: `/opt/xhs-operator/rollback/pre-9413a02-20261102-175352`.

Post-deploy Computer Use confirmed 36 task batches, latest selected task with 15 customers, collapse to task-only register, and switch to the 惠州 task with 13 customers. Returned page to default latest-task view. Production screenshots remain local ignored evidence, not committed customer data.

Documentation commits follow the deployed product commit and do not change runtime code. Fast-forward integration targets original project branch `codex/workers-v1`; preserve existing untracked files.
