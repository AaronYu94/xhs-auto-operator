# T4 implementation report

Baseline: `fadfbac`. Implemented in the isolated remediation worktree. No live customer operations, sends, production configuration changes or deployments.

## Result

- Added read-only `message-queue.ts` with the specified filter/bucket API and a shared projection of every eligible outbound message. Review and ready are distinct. Unresolved submissions override ready/failed and stay human-only. Cancellation and confirmed terminal sends are resolved before stale unknown markers.
- Reply drafts use latest approval/failure audit evidence: fresh draft → review, approved manual draft → ready, confirmed retryable failure → failed, unconfirmed submission → needs human. Closed/suppressed work is excluded. Every draft participates, rather than only the newest draft.
- Work queue, sidebar counts, workspace and Rovi now consume this projection through `workQueue`. Added failed/uncertain work categories, retained compatible review/send ids, and updated the React workspace's grouping/actions/badges. Backend work totals remain explicitly **待办项**, including separate handoffs; inbox tabs, header, footer and position explicitly count **会话**.
- Inbox supports review/ready/sent/failed/needs_human/all. Removed newest-only outreach selection and inbox conversation caps that could make counted work unreachable. Every unsent outreach is visible in the workbench. Review approval uses the existing guarded action, then follows next; with multiple review messages in the same thread, it returns to that thread.
- Account (`account_id`) and task (`workflow_run_id`) scope validate dealer ownership. Task matching reuses T3's `getTaskLeadResults` attribution, including historical reported IDs. Tabs, rows, back and next preserve scope; stale scope produces zero matches with recovery text, invalid filter produces an error instead of widening. Account scoping applies before selecting conversations/outreach/history rows.
- Preserved T6 unknown/in-progress controls. Active submission has no mutation controls; settled unknown has only human reconciliation. Cancelled stale unknown evidence does not reappear in active human queues or display as an unresolved lead-detail send. Capability labels distinguish manual-only, unchecked, stale, authentication and review requirements.
- Updated architecture and conversation module documentation. `workspace-operations.ts` historical results and `rovi-js.ts` generic backend rendering needed no source changes: their shared current-queue inputs now carry the corrected classification, and historical output retains its original meaning.

## Verification

Passed `npm run typecheck`, `npm run build:frontend`, and `git diff --check`.

Passed **47 tests, zero failures**:

```
node --test test/unit/server/message-queue.test.ts test/unit/server/work-queue.test.ts test/unit/server/conversations-page.test.ts test/unit/server/workspace-operations.test.ts test/unit/server/no-internals.test.ts test/unit/server/dm-send-outcome.test.ts test/unit/server/work-queue-inline.test.ts test/unit/server/rovi.test.ts test/unit/server/workspace-app.test.ts
```

New regressions cover the full outreach mapping, cancelled unknown precedence, both active reservation and settled uncertainty, reply audit buckets, all drafts in one conversation, count/item agreement, closed/suppressed exclusion, older outreach visibility, account/task next/back preservation and stale/invalid scopes. Existing unknown-send, no-internals, Rovi and workspace tests also pass.

Browser/CUA review and independent code review are delegated to the root task per the execution assignment; not claimed in this implementation report. No tests use real customers.

## Independent review corrections

Addressed all three P2 findings in `task-4-review.md`:

1. Ready/failed landing panes now receive only matching conversations. Their primary link preserves the selected queue and scope; empty queues state that no conversation matches and never suggest opening unrelated work. Intake/back/recovery links preserve that queue, and account-scoped intake offers only the selected account.
2. Sent-only eligibility checks inbound messages on the same sender account, and history loads sent outreach only for the selected conversation/person account. A customer's reply on B no longer hides A's sent-only row or relabels A's sent text as B's. Tests verify the inbound form's account for both views.
3. Each outreach editor resolves its sender from that persisted outreach's account. Both ordinary manual-send confirmation and settled-unknown reconciliation name this sender, even when the containing conversation belongs to another account.

Verification after correction: `npm run typecheck`, `git diff --check`, and the same focused test command above: **49 tests passed, zero failures**. Added regressions for ready/failed empty and nonempty landing, customer account transfer, sent history isolation, inbound account selection, scoped intake/back links and cross-account outreach sender identity. No frontend assets changed in this correction. Root continues CUA/review independently; no live sends/deployment.
