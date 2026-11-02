# DM transport acceptance — 2026-11-02

Release `f69dd69` deployed to production; schema 23, live provider, readiness passed. Production ingestion and Computer Use acceptance passed; final display patch is included.

## Real transport evidence

User authorized using the existing server session and test recipient 186700960 (地蛋儿). Verified recipient UID `5a5ad21f4eacab4fe4b19852`; sender 小鹏汽车-77, account `acc_0mvvwse8547cedbd61b`, real UID `687f3220000000001d00a4e4`, slot3.

- One original test message submitted through our Go sender. Initial result was UNKNOWN, not retried. A separate browser confirmed its remote persistence: provider ID ends `1eae8e1dd2832e7`.
- User replied `我的微信是 test_wx_2026。`; actual incoming provider ID ends `1eae8e31c4c10b9`.
- Our reader returned that actual incoming text, with independently verified own/peer identities. Final range-aware reader also returned `status:ok` after observing history records 1–4 and advertised range 0–4. System messages were excluded.
- Read-only receipt verification returned VERIFY_OK for the original outgoing ID. This reconciles that test; it is not evidence that a second message was sent.

## Implemented and tested

- Sending verifies the active sender/recipient and empty draft, establishes a complete server history baseline, submits once, then requires a new outgoing exact-text platform ID and confirms the same ID in a separate ephemeral browser. Missing evidence means UNKNOWN, never automatic retry.
- Receiving observes normal page-generated history responses and rendered incoming text. No private framework stores or custom authenticated API calls. Every advertised store ID must be covered, and rendered text must match server records. Quiet DOM is not completion.
- One known customer per poll, durable round-robin cursor, 15-second peer deadline. Failed peers cannot starve healthy peers. Only fully verified observations enter cache v2; v1 records require fresh verification. Observation timestamps are assigned at successful verification and replayed durably.
- Scoped customer resolver includes sent/manual outreach and existing same-account, same-dealer conversations. It does not claim to read the entire stranger inbox.
- Privilege-separated Unix service executes fixed helpers for slot3. Console and agent share an explicit allowlist. Socket 0660 in a 0750 directory; account cookies remain xhsmcp-owned 0600 and are never copied into the console.
- Optional nonoverlapping polling applies only to active accounts explicitly assigned sales. It never sends generated reply drafts. General scheduler remains disabled.
- Schema 23 provides account-scoped provider-message uniqueness, durable checkpoints and transactional contact extraction. Replays cannot duplicate messages; provenance identifies the actual incoming conversation message.

## Verification

- Final combined npm test: 1,799 passed, zero failures; typecheck passed.
- Server npm build and frontend build passed; migration preflight, database integrity and source checksums passed.
- Go sender/reader tests and Linux amd64 builds passed against upstream v2.5.0; reader/shared race tests passed.
- Independent reviews identified and resolved: delayed old DOM receipt false positives; quiet-DOM completion; batch starvation; unverified cache replay; and console/agent allowlist mismatch.

## Deployment and rollback

- Previous code: `/opt/xhs-operator/rollback/pre-5876f8f-20261102-194634`.
- Database backup: `/var/lib/xhs-operator/backups/pre-5876f8f-20261102-194634.db`.
- Prior environment: `/etc/xhs-operator/app.env.pre-dm-20261102-194634` (contains secrets; do not expose).
- Production sender/reader and Unix agent installed; only slot3 allowed. Automatic polling enabled at 60-second intervals after production ingestion acceptance.

## Remaining limits

Unknown/empty first-contact histories, deleted/gapped histories, changes to platform DOM/protocol and expired login fail closed. A capability check indicates local readiness, not guaranteed delivery to every recipient. Readback proves a scoped message persisted, not universal transport reliability or freedom from platform limits. This real test validates WeChat; phone extraction has automated coverage but no actual phone reply was supplied. Timestamps currently mean first verified observation, not original platform send time. Existing historical partial rows are not automatically repaired.

## Production acceptance results

`scripts/verify-live-dm-inbox.ts --apply` ran as the production console user against the real provider, Unix agent and reader. It processed one actual incoming message, then zero on replay; normal database scope includes the test peer. Lead `lead_0mvzo86fdc3e646b8f7`, conversation `conv_0mvzo86fp7c699fd472`, incoming row `msg_0mvzo86fqe8fe5855d5`. WeChat provenance references that actual row. The script added sales duty only to the explicitly authorized sender account.

Computer Use verified “地蛋儿 已留资 已获微信” and the exact incoming text. Through the normal console approval and explicit-send flow, a second distinct test acknowledgement was submitted once: “系统收发验收：已收到你的测试回复，微信留资已自动记录。无需再次回复。” It returned a real persisted platform receipt ending `1eae8e97b4f5d5d`; outbound row `msg_0mvzo86g1c0a7a6fafa` is sent, and Computer Use showed 已发出. This was not a retry of the original uncertain send.

Final display correction: genuine provider reply origin now shows 客户私信 rather than 人工录入, and a WeChat-only contact gets 微信跟进，邀约到店 rather than a phone-call instruction. Underlying customer data and source signals were not rewritten.

Automatic timer verification: after enabling the interval and restarting the service, without a manual poll call, the target account checkpoint updated from `2026-11-02T19:48:18.791Z` to `2026-11-02T19:52:24.492Z`; inbound message count remained one. General scheduling stayed off. Final production release f69dd69 readiness and source verification passed; rollback code `/opt/xhs-operator/rollback/pre-f69dd69-20261102-195256`, database `/var/lib/xhs-operator/backups/pre-f69dd69-20261102-195256.db`. Final Computer Use confirmed 客户私信 and 微信跟进，邀约到店.
