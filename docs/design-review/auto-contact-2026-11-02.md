# Automatic contact workflow acceptance
Status: implementation and independent review complete at aec4028; production release pending below. Base21eff01.

## Gates
- Pending publication: deferred request + acknowledgement toggles/clicks cannot create second request; failure restores usable controls.
- Automatic mode: audited machine authorization, actual receipt, no operator review; periodic runtime handles fresh eligible outreach/replies.
- Fixed cutover: existing seven pending production outreach records must not be automatically replayed.
- Missing/conflict/complaint/contact ambiguity/unknown delivery remain explicit exceptions. Disabledpolicy/DNC/ownership/duty/facts/reservations preserved.
- Multi-turn genuine simulated inbound → grounded reply → contact invitation → actual customer contact extraction, including postcontact questions. No generated message can fabricate contact.
- UI: 跟进中/已留资/需要人工, actualphone/WeChat fields; no ordinary approve/copy/manual-send workflow inenabledmode. Workspace/Rovi count humanexceptions only.
- Local Computer Use: outcomes, knowledge confirmation, desktop/mobile.
- Full test/build, independent review, tracked-only release, DB/code backup, schema/readiness, correct activationepoch and durable audit, production Computer Use.

## Read-only production baseline
- xhs-operator and xhs-dm-agent active.
- Schema23; 0 draft conversation replies,7 pending outreach records.
- General scheduler disabled, inbox polling60000ms; active sales account is existing 小鹏汽车-77.
- Account-specific capabilities report send_messages and receive_messages AVAILABLE; this configuration check does not prove an actual new send or receipt.
- Current production page shows manual review/approval/copy controls, confirming need for new outcome-focused UI.

## Local acceptance — initial candidate efb4c97
- Full `npm test`: 1,890 passed, zero failed (log `/tmp/xhs-auto-contact-all-tests.log`).
- Computer Use verified default following list, actual captured WeChat customer, actual multi-turn inbound/outbound history, missing-warranty handoff without review controls, workspace contact metrics.
- Local slow proxy delayed knowledge POSTs by 15 seconds. Browser observed acknowledgement, submit and cancel all disabled while publishing; archive confirm/cancel also disabled while pending. Both transitions completed. Deferred-fetch unit tests additionally cover synthetic toggles/repeated clicks and failure recovery.
- Visual feedback: same handoff appeared twice in workspace; follow-up count/list disagreed; narrow mobile header overlapped. Sent for Task2 fix before release.
- Local fixture only; no synthetic messages or knowledge seeded to production.

## Reviewed UI candidate a7197f8
- Task2 independent rereview approved both fixes: shared pending-follow-up membership and deduplication of ordinary handoffs. Unknown-send reconciliation stays a separate intervention.
- Computer Use at390×844 confirmed title and task summary no longer overlap; one handoff produces one workspace/nav item. Desktop dark-mode contact list is legible. Screenshots stored outside the repo (`/tmp/xhs-auto-contact-mobile.png`, `/tmp/xhs-auto-knowledge-pending.png`).
- `npm run build` passed: typecheck,1,720 unit tests, migration24 build diagnostic. Full-suite rerun belongs to final amended commit.
- Code+env+database rollback snapshot prepared server-side at `/opt/xhs-operator/rollback/pre-auto-contact-20261102`; no credentials copied locally.

## Decisions retained from implementation
1. The user's explicit request enables automatic private-message handling despite the earlier mandatory human-review rule. Actual missing/conflicting facts, unknown delivery, DNC and ownership protections remain. Disabling automation can stop future sends; already-sent messages cannot be recalled.
2. A fixed activation timestamp excludes historical unsent messages and old inbound. Old drafts remain visible as historical rather than being automatically followed up.

## Evidence boundaries
Local simulation receipts prove the application flow and contact extraction, not a new live production send. The previously authorized186700960 test conversation already contains a real captured `test_wx_2026`; this prior result is not evidence of this release's automatic roundtrip. A fresh provider-delivered inbound after activation is needed for that separate claim. The existing inbox reader covers known customers; broad unsolicited inbox discovery is not added by this release.

## Final candidate aec4028
- First fresh provider inbound now establishes exclusive audited receiving-account ownership within ingestion, without replacing existing owners. Provider calls remain after commit.
- Final independent scoped rereview: approved, zero remaining findings.
- Full `npm test`:1,899 passed,0 failed; focused ingress/fleet/memory147 passed; typecheck passed. No source edits after these checks.
