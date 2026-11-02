# Automatic contact workflow acceptance
Status: release5109ee2 deployed and automatic mode enabled; code, UI and runtime acceptance recorded below. New postactivation live reply remains a separate pending acceptance. Base21eff01.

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

## Production release and Computer Use
- Original `codex/workers-v1` fast-forwarded to release5109ee26e2c0b31a56334833e6ffa144d45ca449. Merged fullsuite1,899passed,0failed.
- Tracked-only git archive deployed; server frontend build/typecheck/1,727unit tests/build doctor passed. `/readyz` reports production/live, migration24, no pending migrations. Both app and DMagent active. Server RELEASE_SHA exactly matches5109ee2.
- Fresh release DB backup: `/var/lib/xhs-operator/backups/xhs-operator-20261103-062335.db`; prior code/config/DB rollback snapshot retained.
- Explicit activation: cutover `2026-11-02T22:24:08.067Z`, persisted `automatic.activated` at `2026-11-02T22:24:15.266Z`. General discovery scheduler unchanged/off, existing60s private-message polling remains.
- Computer Use on production confirms following/contact/human tabs, test customer's real saved WeChat, workspace1captured/1WeChat/0phone, no ordinary message review queue, historical7 drafts explicitly excluded, brand/store knowledge entry. No synthetic production records created.
- Compared7 preactivation pending outreach IDs/status/sent_at: zero changes, zero automatic authorizations or sends for this backlog.
- Production screenshot `/tmp/xhs-auto-contact-production.png` (authorized test conversation only); no real customer screenshot committed.
- Knowledge library currently has0brand/0store documents; missing factual answers continue to require verified materials. No price/inventory/address fabricated.

## Production connector correction
- First automated poll returned REQUIRES_AUTH. A read-only diagnostic isolated the cause: login check AVAILABLE and correct own nickname, but the legacy connector exposed only get_my_profile without an own UID or note-feed UID. This was identity evidence missing, not proven logout.
- Switched only slot3 via `/etc/systemd/system/xhs-mcp@slot3.service.d/identity.conf` to the already installed project `session-continuation-mcp`; same service user, cookie path, loopback port and sandbox. No credential copying, account change, domain change or guard bypass. Actual-site remains mainland-default.
- Connector SHA256 `46d88cb0888a591cb96514e9215915e3d33369b74ec7682bc6a6b3dd45e878bb`. Drop-in sets only ExecStart to `/opt/xhs-mcp/bin/session-continuation-mcp -port 127.0.0.1:${XHS_MCP_PORT} -headless=true`; remove this task's drop-in, daemon-reload/restart slot3 to roll back.
- Ruling: switch this one existing account to the existing identity-capable connector because the legacy profile cannot reliably establish sender UID without notes. Cost if wrong: a brief selected-account interruption; reverting the drop-in restores the original connector without changing cookies.
- Fresh connector probe returned authenticated own userId for小鹏汽车-77; a same-session agent read verified the scoped test conversation and returned1message. One separate intermediate legacy login probe transiently returned auth-required; the following fresh check and helper read both succeeded. Application restarted after connector switch to discard its old tool/login caches; fixed activation epoch preserved.

- Background application `inbox.polled` succeeded at2026-11-02T22:32:43.937Z after connector correction: fetched1, processed0, failures0. Existing test message replay was deduplicated; historical7outreach unchanged and zero postactivation sends. This is genuine periodic collection evidence, not a new automatic reply.

## Additional runtime acceptance finding (in progress)
After the connector switch, periodic receipt succeeded once, but subsequent restarted polls returned REQUIRES_AUTH and UNAVAILABLE. The legacy CSS-based login probe intermittently disagrees with authenticated own-profile identity and successful direct helper reads. A separate provider follow-up is required before claiming stable automatic reception; the successful one-shot read above is not sufficient. This was discovered during production acceptance, after the earlier ownership finding was closed.
- Transport follow-up code53f068d makes authenticated own-identity verification authoritative for DM send/read and their capability projections; legacy connectors keep existing login/profile checks. Unknown/malformed/mismatched identity still fails closed; actual helpers recheck the expected sender and peer. Public capability auth is unchanged.
- Fullsuite at53f068d:1,906passed,0failed;129focused provider/agent/bootstrap tests and typecheck passed. Independent scoped review approved; minor architecture-auth wording synchronized.
- Real selected-account send-helper dry-run returned `dry_run`,nullreceipt,`conversation reachable; nothing was typed or sent`. This validates the authorized test conversation's transport path without claiming a delivered message.
