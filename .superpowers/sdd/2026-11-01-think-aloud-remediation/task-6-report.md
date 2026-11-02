# T6 implementation report

Implemented locally reachable safeguards on top of 38b4de2. No real send, production configuration change, installation, or deployment. Live acceptance remains blocked on verifying deployed helper/config/account session and explicitly authorized recipient/text.

## Product behavior

- Sender parser no longer synthesizes receipt ids. One anchored SEND_OK verdict requires nonempty single-token receipt and exit 0. Bare success, contradictory verdicts/exit, or silent output is unknown.
- After capability awaits, approval and send reject changed outreach snapshots. Send guards use the current lead. A synchronous SQLite reservation precedes the external call; duplicate submissions for one outreach or concurrent submissions for the same account refuse. Approve/edit/cancel/manual registration cannot mutate an active reservation.
- Receipt-free provider success, thrown provider calls and REQUIRES_REVIEW outcomes persist unknown; approval/edit/resend cannot clear it. An already completed unknown attempt retains manual registration after verified delivery, or cancellation after confirmed non-delivery. Unknown alone is not permission to cancel and regenerate.
- Go DOM inspection did not establish remote acceptance. Removed the unsafe old-text/empty-composer/synthetic-id success path entirely. Bundled helper currently submits once then reports SEND_UNKNOWN; no speculative DOM protocol was introduced. External helper interface still supports genuinely confirmed receipt ids.
- Leads show current auth/unavailable/review separately from stale and never checked. Accounts expose receiving separately and use the same human capability copy. Conversation help does not promise sending or automatic inbox sync. In-progress UI hides conflicting actions; unknown UI keeps explicit verification/manual paths and suppresses manual sending instructions that might cause duplicate sends. SENT and SENT_MANUALLY remain distinct.
- Existing manual inbound entry and 聚光 webhook remain. No speculative receiving automation or batch send was added.

## Exact local QA state

Use a local fixture with an APPROVED outreach and a recent send_messages capability snapshot; no real customers.

- Active durable reservation, exact blocked_reason: `发送结果未知：正在提交，请等待结果` (export DM_SEND_IN_PROGRESS_MARK). Expect no send/approve/cancel/manual-register buttons; wait/contact administrator guidance.
- Completed unknown outcome example blocked_reason: `发送结果未知：发送接口未返回消息ID，无法确认已送达：请在小红书中核实后手动登记或取消`. Any blocked_reason containing `发送结果未知` blocks provider resend and approval/editing server-side. Manual registration and cancellation remain available once the reason is not the exact active reservation.
- Thrown-call example persisted reason: `发送结果未知：REQUIRES_REVIEW: 发送结果未知：发送过程被中断，请先在小红书核实`. Display is scrubbed through the existing humanizer.

## Explicit limitation

A crash during provider submission leaves the durable in-progress reservation locked after restart, conservatively preventing another send and conflicting mutations. There is no auto expiry/unlock or crash-recovery UI. An administrator must establish helper termination and inspect the actual conversation; only a separately audited repair may permit reconciliation. Do not clear the reservation or regenerate while delivery remains uncertain. This preserves fail-closed safety at the cost of administrative recovery.

Local helper eligibility does not prove delivery, receipt readback, or receiving. Bundled Go helper currently cannot return confirmed success. No upstream xiaohongshu-mcp Go module checkout was available in the project/Desktop search, so full Go build/test was not run. `gofmt` completed; no Go build success is claimed.

## Verification

- `npm run typecheck`: exit 0.
- `node --test test/unit/outreach/*.test.ts test/unit/server/dm-channel.test.ts test/unit/server/dm-send-outcome.test.ts test/unit/providers/xhs-mcp.test.ts test/unit/providers/xhs-mcp-auth.test.ts test/unit/server/no-internals.test.ts`: 126/126 pass, exit 0. Log `/tmp/xhs-t6-tests.log`.
- `git diff --check`: clean.
- `gofmt -w tools/xhs-dm-send/main.go`: completed.

Tests cover concurrent send/mutation protection, same-account exclusion, cancellation while capability is pending, thrown-call persistence and manual reconciliation, receipt-free and conflicting helper verdicts, capability status freshness, in-progress UI actions, and internal diagnostic scrubbing. No full repository build or live test is claimed.

Existing audit baseline is preserved and included as historical evidence, not promoted to live acceptance. Product commit hash is reported separately after committing.

## Review follow-up

Addressed both findings in task-6-review.md and the parent's local CU observation:

- Exact helper verdict token boundary: SEND_OKAY and SEND_OKgarbage remain unknown; supported colon/whitespace receipt protocol remains.
- Lead panel capability copy prioritizes unresolved delivery regardless of stale/missing/unavailable capability, and no longer recommends sending manually in that state. The lead header next action and status prioritize verify/never resend or wait. Unknown/in-progress outreach cards suppress copy/workbench controls and ordinary send-status badges.
- Conversation detail rechecks the persisted outreach blocked_reason and replaces the ordinary approved/send/copy/paste editor with an explicit warning. Completed unknown only offers verified manual registration or cancellation after verified non-delivery. Active submission offers no outreach actions and asks the operator to wait.
- Full queue classification remains T4 scope; no queue classifier or live channel was added.

Verification after follow-up: `npm run typecheck` exit 0; `node --test test/unit/server/dm-send-outcome.test.ts test/unit/server/conversations-page.test.ts test/unit/providers/xhs-mcp-auth.test.ts test/unit/server/no-internals.test.ts` passed 83/83, exit 0 (log `/tmp/xhs-t6-review-fix-tests.log`); `git diff --check` clean. The new render matrix combines unknown/in-progress with missing, stale and unavailable capability in both lead and conversation detail. No live sends/config/deployment performed.
