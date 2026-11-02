# T10 — business run history

Implemented against HEAD 75ce0eb in the isolated remediation worktree.

- Added shared `business-history.ts`: validates dealer/type/outcome/attention/start-date/page filters; SQL dealer/date scope, evaluates authoritative T1 outcomes on every candidate, then filters/counts/pages. No latest-20/30/500 cap. T3 distinct lead evidence/results links reused by the extracted shared presenter.
- Added curated `/api/business-history`; React history and legacy `/system` both expose business type, outcome, needs attention and local start-date filters with true totals and pagination. Detail links preserve filters through a return URL. Current work retains its explicitly recent scope.
- Explicit workflow/worker/persisted goal classification includes other operations. Mixed daily work with acquisition steps is primarily prospecting; unknown workflows remain visible as other operations. No mutable goal specs are used for classification.
- Summary shows goal, T1 status, verified business outputs/new-repeat evidence, start/end time, next action. Missing historical counts stay missing. Long reasons and steps fold by default; list exceptions have one action. Unknown workflow/step labels no longer expose keys. Detail rejects an explicitly mismatched dealer.
- Documented the additive server contract in ARCHITECTURE.md.

Verification (all passed):

- `npm run typecheck`
- `node --test test/unit/server/business-history.test.ts test/unit/server/workspace-operations.test.ts test/unit/server/run-view.test.ts test/unit/server/no-internals.test.ts test/integration/lead-task-results.test.ts` — 31 tests, 0 failures.
- `npm run build:frontend`
- `git diff --check`

New fixtures cover 510 recent unrelated runs before 3 older matches, exact combined-filter totals and offset pages, foreign dealer exclusion, invalid filters, beyond-last-page, Shanghai midnight, New York's 25-hour DST day, persisted goal classification, zero-completed/zero-blocked/partial outcomes. Existing T3 integration verifies repeated lead provenance and exact run-scoped results.

Parent owns independent review and Computer Use acceptance. No real accounts, provider work or deployment performed. Parent-owned aggregate acceptance document left untouched.

Limitation: derived outcomes require scanning all dealer/date candidates before pagination; this prioritizes correct totals over a hidden cap. Large histories may later warrant batched evidence loading/index measurement without changing this contract.

## Independent review remediation

Addressed all three findings in task-10-review.md:

1. Added a shared principal `next_action`. Recorded skipped/failed auth or connection evidence routes to 检查账号连接, with an account anchor only when the recorded account belongs to this dealer. Both history surfaces use this action; detail shows that repair instead of resume/result navigation for that blocker. Output links remain business evidence and do not compete as a primary exception CTA.
2. Removed history's client cap of 20. The API owns history paging; only compact current work limits visible rows. Added an executable shared client row-selection function and a 75-run fixture proving supported limit=50 renders 50 first-page rows plus 25 second-page rows without skips or duplicates.
3. Removed summed per-query qualification-as-people fallback. Old overlapping query results now say historical customer deduplication was not recorded; public-note reads explicitly disclose cross-search repetition. Missing output fields continue to say result unrecorded.

Added regressions for recorded auth → dealer/account repair and a legacy two-query overlap with no distinct-person claim. Re-ran typecheck, frontend build, diff check, and all prior focused suites: **33 passed, 0 failed**. Parent retains Computer Use and independent review ownership.
