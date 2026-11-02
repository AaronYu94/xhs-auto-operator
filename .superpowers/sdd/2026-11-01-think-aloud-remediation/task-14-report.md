# Task 14 report — task-first lead batches

## Status
Implementation and focused verification complete. Browser QA, independent review, full gate, DESIGN.md/sidecar and any deployment remain root-owned; this report does not claim those have happened.

## Behavior delivered
- `/leads` defaults to acquisition executions, ten per page, newest relevant execution initially expanded. Each compact header identifies the real task, dealer-local start time, distinct associated customers and `presentBusinessRun` outcome/summary. Native GET links select/collapse tasks and page the list.
- Selection is URL-addressable with `workflow_run_id`. Only selected customers are rendered; other task rows remain compact. Task metadata is omitted from each scoped customer row. The register retains identity/avatar, primary need, scoped search evidence, contact facts, stage, responsible account and existing next action. Full unmodified quote/evidence remains disclosed. Mobile retains all regions; shared shell/theme/navigation are unchanged.
- Task search and execution-state filtering use independent `task_q` / `task_state` keys. Persisted success is labelled 执行结束 rather than promising business completion. Truthful business outcomes remain in headers. Relevant zero-hit and blocked goal executions are selected by acquisition goal type or retained discover step/hits; maintenance is excluded.
- Explicit 全部客户（含历史来源） retains unassociated customer access. Legacy customer/goal/date query links enter all-customer mode unless task browsing is explicit. Task selection clears dependent scope, while result filters retain their scope. Details continue carrying complete return URLs. Removing task/goal/date/search scope explicitly returns to all customers while preserving other predicates.
- Result filtering discloses inside the selected task; total-associated header count is separate from filtered/open customer counts. Empty-task and filtered-empty states offer recovery. Requested date/goal scope stays visible. New-search CTA links `/operations?dealer=…#new-plan`; browsing performs no provider request or customer mutation.

## Data and performance
`lead-task-batches.ts` first filters and counts relevant executions in SQL, selects at most ten IDs, and only then calls existing business presentation/customer membership helpers. It never maps all 2,703 historical runs into business views. Customer counts use the unchanged `getTaskLeadResults` membership model, including dealer-owned legacy touched IDs and uncertainty. Customer rendering still calls unchanged durable observation selection in `leadInbox`; no migration or inferred historical association was added.

Customer query-term choices are bounded to 100 plus any explicitly requested choice. All-customer source-task options are the latest 50 eligible runs plus an explicitly requested run; the paginated task view remains the complete task navigation. Other filters and detail sibling behavior retain existing semantics.

## Verification
Commands executed successfully:

```
node --test test/unit/server/lead-task-batches.test.ts test/unit/server/lead-scope-navigation.test.ts test/unit/server/lead-row.test.ts test/unit/server/lead-avatar.test.ts test/unit/server/leads-inbox.test.ts test/integration/lead-task-results.test.ts test/integration/goal-progress-attribution.test.ts
npm run typecheck
git diff --check
```

22 tests passed. New coverage verifies bounded task pagination, empty acquisition goals versus maintenance, legacy distinct membership and cross-dealer exclusion, default/explicit/collapsed selection, historical customer escape, task search versus customer predicates, and recovery. Existing integration coverage verifies two tasks sharing the same signal with distinct query snapshots, unknown legacy attribution, filter-before-pagination counts and dealer-local dates. Existing avatar, status, legend and return-scope coverage remains passing after explicit all-customer tests were updated for the new default.

Mechanical Impeccable detector ran once over both changed production targets and returned `[]`. Result saved at `.impeccable/review/detector.json` (ignored review artifact). No detector rerun is claimed after the material requested-scope visibility correction.

## Self-review
Reviewed source diff against the approved batches direction and task-14 requirements. Corrected a material visibility issue found during self-review: requested date/goal scope must remain visible inside expanded results. Also prevented source-task links retaining an incompatible goal, ensured scope removal reaches the all-customer view, and normalized fractional task offsets. Reviewed all generated routes against the existing workspace `/operations#new-plan` CTA.

No browser, production environment, messaging, deployment or customer mutations were used by this implementation worker. No QA database/fictional customers are included. Root-owned mock/question/screenshot artifacts are excluded from the implementation commit.

## Remaining acceptance work / limitations
Root must perform the agreed bounded desktop/mobile/light/dark capture and independent finish review, full repository gate and final DESIGN documentation. Task name search uses goal text or the standard acquisition label; it does not search customer text. Task state filtering is intentionally persisted execution state, with the existing business outcome shown separately. Query-term/task dropdown bounds are documented and do not limit direct bookmarked scopes.
