# Task 13 corrective implementation report

Status: implemented; local verification passed. Browser QA and release remain owned by the root agent. No deployment, production mutation, or message sending was performed by this task.

## Behavior

Default `/leads` visibly offers dealer-owned source tasks with human title and dealer-local execution time, plus search terms scoped to the current task/goal. Options include discovery runs, other runs with retained hits, and the selected run; unrelated operational runs do not fill the selector. Changing a task clears the dependent search term and submits the existing GET form. Existing filters survive task selection, status toggles, pagination, and detail return links. Clear returns to the dealer pool; remove-scope clears task/goal/search/discovery dates while keeping other predicates.

The list now has three regions: customer and intent, search/task origin, and follow-up/action. Identity, a two-line quote preview, contact facts, real stage/status, owner and next action stay available. Full raw quote and evidence disclose inline; full signals remain available in detail. The source region never disappears at a breakpoint: mobile stacks all three regions. Additional observed matches disclose progressively. Task heading, current-range feedback and exact result counts distinguish task results from the full pool. Task titles include local date/time with year.

## Provenance

Migration 21 adds `workflow_signal_searches`, keyed by task/signal/query. The dedup transaction snapshots query text on every observed hit, including repeated identical signals and multiple queries in one task. Existing first-touch signal/query fields and creation-attribution behavior remain untouched.

The new read-only origin projection joins dealer-validated task hits and durable signal evidence. A legacy signal query is usable for a hit only when that signal's own retained search run belongs to that task. A later task hitting the same signal cannot borrow its first-touch query. Historical rows are not backfilled from current scope or guessed dates. Query-less evidence reads 未记录搜索词; task-less evidence reads 未记录任务. Historical touched-ID membership without signal evidence remains a task result with unknown source and no invented scoped quote.

The additive inbox `search_term` predicate is an exact retained query-text match in the same task/goal scope, before count and pagination. `LeadCardView.origins` exposes matching signal/task/query evidence; displayed quote and reasons align with the chosen origin rather than an unrelated primary signal.

## Verification

Fresh command passed, 42 tests, 0 failures:

`node --test test/integration/lead-task-results.test.ts test/unit/server/lead-row.test.ts test/unit/server/lead-scope-navigation.test.ts test/unit/server/leads-inbox.test.ts test/unit/server/no-internals.test.ts test/unit/server/lead-avatar.test.ts test/unit/server/navigation-context.test.ts test/unit/operator/workers.test.ts`

Also passed: `npm run typecheck`; `git diff --check`.

Tests cover the same customer/signal hit by two tasks with different query snapshots, several queries in one task, matching scoped signal quote/reasons, unknown historical query, exact counts before offset, cross-dealer exclusion, immutable first-touch provenance, filter/reset preservation, full-quote access, owner avatars, customer accessible label, and no internal diagnostic leaks.

An earlier full unit run found two failures: hardcoded latest migration 20 and the replaced identity link missing its accessible 查看 label. Both are corrected and their tests pass in the fresh focused command. Root separately reported the broader suite had exactly those two failures (1721 total), plus successful frontend build and initial CUA verification of task selection, second-query provenance, detail-return scope, and source visibility at 1280/390. Those root results are coordination evidence, not a fresh full-suite success claim by this implementation task.

## Self-review

Reviewed migration safety, synchronous capture, duplicate-hit branch, dealer checks, parameter binding, task/search intersection, unknown legacy fallback, pagination count predicates, URL preservation, semantic disclosures, escaped text, source visibility overrides, status/suppression behavior, and existing avatar/accessibility contracts. No unresolved correctness defect found in this bounded review. Repository contract and UI design documentation updated with the final model and layout. The already-appended Task 13 plan entry is included in this commit as requested.

## Limits / handoff

Migration 21 is required before running the new reader. It intentionally cannot reconstruct previously unrecorded per-task search terms. A no-JavaScript form still submits normally; changing the task without JS requires choosing 全部搜索词 or correcting the visible retained term. Task selector population is restricted to relevant dealer tasks but currently unbounded within that category. Root owns final browser QA, screenshots, final full-suite rerun, and any authorized release. Root-owned screenshot files are excluded from this implementation commit.

## Review fix round 1 — hidden goal intersection

Confirmed and fixed the review finding: changing source tasks retained the previous hidden `goal_id`, which could intersect the selected task with an unrelated goal and incorrectly produce no results. The shipped task-change handler now clears both `goal_id` and `search_term`, including when selecting the all-task pool, before submitting. Dealer, tier, closed status, contact, brand, discovery date, and page-size predicates remain unchanged. Extracted the handler into `lead-filters-js.ts`, embedded directly in the workspace bundle, so its behavior can be executed without a full browser fixture.

Regression executes the exact embedded handler in a VM, verifies unrelated change events do not submit, and inspects the request-submit payload for both another-goal-task and all-task selection. Fresh focused run: 9 tests passed (`lead-filters-js`, `lead-scope-navigation`, `navigation-context`, and integration `lead-task-results`). Typecheck and diff check passed. Root reported the preceding complete suite had 1721 passing tests and build passed; this follow-up has its own focused evidence above.
