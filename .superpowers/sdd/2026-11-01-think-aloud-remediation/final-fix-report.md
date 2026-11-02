# Final review fix report

Status: implemented and locally verified; ready for the existing final reviewer and root Computer Use acceptance. Base `fcef18c`. Product commit: `3729d3627ef5bb3d5b8023ea8d9306f4783b033d` (`sales: separate reply review and guard durable delivery across message paths`). This report is committed separately.

## Changes against confirmed findings

1. Reply delivery now has a durable audit reservation before calling the provider. `sendReply` re-reads the draft, conversation, lead, account and exact-content/account approval after awaiting capabilities, then rechecks current ownership, suppression, health, duty and facts. Closed conversations are rejected. `requireAccountSendIdle` runs inside the synchronous reservation transaction for both reply and outreach, checks persisted active reservations, and survives a fresh runtime/process restart. In-progress replies reject another send, review/edit and manual registration. Exceptions, unknown responses, empty and whitespace-only receipts remain unsent and require manual reconciliation; they cannot be reviewed/edited/resubmitted. Only a real nonblank provider receipt finalizes sent. A completed unknown submission can be reconciled with guarded manual registration. The console also shows a submitting state and disables registration during active submission.
2. Reply approval always records review only, with exact saved content/account authority. It never probes capabilities or sends. The shared read model moves that message from review to ready for both available and unavailable providers. A new skill action `send_reply`, exported `sendReply`, POST `/api/messages/:id/send`, and independent confirmed console send action use the safety gate; the UI has no direct provider access. Legacy approvals without the new exact-content authority must be reviewed again before provider delivery. Architecture and module skills document the contract.
3. Goal-only discovery uses persisted `confirmed_search.queries` whenever present, including an empty collection. Default reconstruction remains only for legacy goals without confirmation. Dealer checks remain intact. Actual fake-provider search calls prove selected additions run and removed persisted defaults do not return.

The unfinished registry now describes dormant legacy analytics API links, explicitly distinguishing current shared queues/history.

## Verification and regression coverage

Fresh commands completed successfully:

- `npm run typecheck`: exit 0 (repeated after final restoration of the red/green check).
- `node --test test/unit/conversation/conversation.test.ts test/unit/outreach/outreach.test.ts test/unit/discovery/discovery.test.ts test/unit/server/conversations-page.test.ts test/unit/server/no-internals.test.ts test/unit/server/message-queue.test.ts test/unit/server/reply-state.test.ts test/integration/goal-query-scope.test.ts test/e2e/console.e2e.test.ts`: **137 tests passed, 0 failed**, including the six real-runtime simulation console E2E cases.
- `git diff --check`: clean.
- Direct-goal regression red/green: temporarily restored the old default-only membership expression and ran `node --test --test-name-pattern='goal-only discovery honors' test/integration/goal-query-scope.test.ts`: both new tests failed (exit 1). Restored the fix and reran the same command: **2 passed, 0 failed**.

Specific coverage:

| Required behavior | Evidence |
| --- | --- |
| Approval sends zero, review → ready | Available-provider approval stays draft, has no send-start event, enters ready, then explicit send alone obtains receipt; unavailable-provider test directly counts zero provider sends and verifies ready. |
| Receipt-free / whitespace / thrown / unknown | Four fake result cases each remain draft, invoke the provider once, reject repeat send and reapproval/edit, then allow human reconciliation. |
| Same-reply concurrent requests | Delayed fake submission rejects a second `sendReply`, review/edit and manual registration while active. |
| Reply/outreach same account | Both orderings tested with actual `sendReply` and `sendOutreach`; the second path rejects before its provider call, total calls = 1. |
| Fresh-runtime persisted reservation | Active in-memory database is copied using SQLite `VACUUM INTO` to a temporary disk database; fresh `createAppContext` opens it and rejects send/review/registration/account reuse. The persisted interrupted snapshot stays locked after the original runtime completes; the original runtime releases its own lock on receipt. |
| Async stale state | Reply text/reviewer changes while capability promise waits; submission rejects `reply_changed`, provider calls = 0. Existing outreach cancellation/capability race remains passing. |
| Direct goal-only membership | Old persisted default rows plus selected addition/removal; actual fake search arguments equal exactly confirmed terms. Empty confirmation searches nothing despite defaults. Existing foreign dealer goal/query tests remain passing. |
| UI/read model and internals | Conversation page, reply-state, queue and no-internals suites pass with independent approval/send copy and active submission evidence. |

## Self-review and scope decisions

Inspected the final skill/API/UI/queue path, transaction boundaries and cross-path reservation termination. Fixed a self-review catch where a broad textual edit initially touched the older outreach JavaScript approval branch; that branch was restored before the final 137-test run. No await is introduced inside SQLite transactions; no new schema migration or process-local lock is required. Uses ctx clock/audit and preserves CRM progression.

Root explicitly resolved the brief's AUTO wording: preserve the current baseline's prohibition on generation/polling/scheduled auto-send, and do not restore an automatic behavior. Every newly exposed reply submission is explicit and guarded.

No subagents were dispatched. No real sends, external configuration, deployment, root acceptance document, evidence screenshots, or QA database/fixtures were touched. Only test fakes and the existing labelled simulation E2E were used.

## Concerns / limits

No unresolved local product finding identified in this dispatch. Crash-interrupted active reservations intentionally remain fail-closed; they require audited administrator reconciliation, as with the existing outreach path. Automatic unlocking would risk duplicate sends and was not added. Real recipient delivery/readback, provider deployment eligibility and production migrations are not verified here. Root owns final all-suite gates, the existing reviewer follow-up, and Computer Use acceptance.

## Same-dispatch UI closure follow-up

Existing final reviewer/root requested three additional UI closures after `c5784ce`. Implemented in `5c63905ec780e61a2288d5ae155c5745a5f292d6` (`console: close reply uncertainty controls and explain capability refusals`):

- Unknown/submitting reply rendering hides copy and external paste controls. Active submission still disables manual registration; completed unknown results retain only reconciliation registration.
- A fetch interruption/incomplete/unknown request result freezes approval, explicit send, manual registration/confirmation and copy/paste, makes the text read-only, and retains a refresh link. The sticky client flag prevents subsequent handlers or sync from reopening delivery controls. Refresh reads authoritative server evidence.
- Explicit sending with a non-AVAILABLE capability now persists `reply.send_unavailable` with capability status, reason, checked time and `submitted:false`. The projection shows that no reply was submitted, safely humanizes login-required/temporarily-unavailable/review-required capability, and offers the responsible account link and an explicit “重新检测并尝试发送” action. Initial approval honestly says capability has not yet been checked. This evidence never replaces exact-content approval authority or creates uncertain delivery; a later explicit recheck can send when capability becomes available.

Verification after these product changes:

- `npm run typecheck`: exit 0.
- `node --test test/unit/conversation/conversation.test.ts test/unit/outreach/outreach.test.ts test/unit/discovery/discovery.test.ts test/unit/server/conversations-page.test.ts test/unit/server/no-internals.test.ts test/unit/server/message-queue.test.ts test/unit/server/reply-state.test.ts test/unit/server/outreach-batch-ui.test.ts test/integration/goal-query-scope.test.ts test/e2e/console.e2e.test.ts`: **146 passed, 0 failed**.
- `git diff --check`: clean.
- New tests execute the actual client JavaScript in a VM, trigger a network failure after explicit-send confirmation, attempt another click, and verify only one request plus frozen send/manual/copy/paste. Renderer tests cover submitting/unknown tool hiding and all three refusal statuses without raw internals or false unknown-delivery wording. Skill test verifies zero submission on capability refusal, persisted non-submitted evidence, ready classification, and successful later explicit capability recheck.

Self-review rechecked that capability refusals do not terminate/overwrite approval authority, and that unknown freezes run after control restoration/sync. No new unresolved concern, real send, QA data mutation, or root-owned acceptance/evidence edit. Root retains final reviewer/CUA/all-suite acceptance ownership.

## Final P3: retain persisted submission lock through batch refresh

After root acceptance/review commit `e1e2ede`, root dispatched the remaining P3 UI issue. Product fix: `556e8966499cea3738dec267c3b59d9e98ba7f25` (`console: retain reply submission lock after batch refresh`).

The renderer now emits `data-reply-submitting="true"` only for persisted active submissions and `false` for completed unknown outcomes. Client `sync` includes this flag when calculating manual registration's disabled state, so the batch-review detail replacement cannot enable registration for a still-running submission. The click entry independently rejects this flag, including a stale/programmatic handler invocation. Completed unknown outcomes remain eligible for the existing human verification/registration flow.

Verification:

- `npm run typecheck`: exit 0.
- `node --test test/unit/server/outreach-batch-ui.test.ts test/unit/server/conversations-page.test.ts test/unit/server/reply-state.test.ts test/unit/server/message-queue.test.ts test/unit/server/no-internals.test.ts`: **58 passed, 0 failed**.
- Actual client VM regression executes batch applied/blocked results, replaces the detail projection, and invokes its real `sync` path. Both persisted submitting and completed unknown variants are tested: submitting remains disabled and its forced click cannot open confirmation; completed unknown enables confirmation without sending a request.
- Renderer assertions verify the true/false marker and registration disabled state for persisted active versus completed unknown evidence.
- Red/green: temporarily removed only the new client flag guards; both submitting batch variants failed (exit 1), while restored code passed the focused suite above.
- `git diff --check`: clean. Self-review confirms only rendering/client guards and regression tests changed; server delivery policy and reconciliation semantics remain intact.

No agents, real sends, QA data or root-owned acceptance/evidence edits. No new concern; root retains final reviewer/CUA acceptance ownership.
