# Automatic inbox recovery acceptance

## Implemented behavior

The account-specific inbox now persists retry health and a delivery hold before each read. A complete batch commits the checkpoint and releases the hold together. Transient failures back off from 60 seconds to 15 minutes; login and challenge failures wait 15 minutes between recovery probes. Verified same-account login makes the next poll due without erasing the successful checkpoint or releasing pending replies prematurely.

Dedicated identity diagnostics distinguish verified evidence of expired login from ambiguous failures. Sender and recipient identity verification, unknown-send suppression, existing automatic activation epoch, contact/refusal/ownership/fact guards remain intact. Automatic mode no longer hands off solely at the legacy lifetime reply count; manual mode retains that limit.

## Verification

- TypeScript check and frontend build passed.
- Focused tests: 189 passed.
- Full tests: 1,931 passed; repeated on merged original branch, 0 failures.
- Independent task and whole-change reviews approved after fixing the interruption window before the durable batch hold.
- Scripted simulation exercised eight grounded rounds, SQLite reopen, voluntary phone/WeChat capture, refusal, duplicate polls and interruption before batch completion. It is not a real-platform reliability measurement.
- Computer Use on localhost8101 verified the account-specific recovery link selects the right account inspector, captured contacts remain visible/selectable, batch controls enable, and optional conversation summary opens.

## Real-traffic limit

The production sender was confirmed logged out by both the connector's own-identity projection and actual DM reader. The user cannot reauthenticate now. No new real messages were sent and no fake inbound events were inserted into production for this acceptance. Recovery after real login and sustained actual multi-round traffic remain unverified. The existing timestamp-reader five-minute replay overlap remains a limitation for messages arriving arbitrarily late.

## Deployment

Released `4e0ac8128a10fbe6cb379a8c56bf817c4f826b8c` to yuke-ai.com, schema 27. The server ran 1,759 unit tests with zero failures, typecheck, frontend build and build diagnostic before cutover. Original branch `codex/workers-v1` was fast-forwarded to the same code.

Backup: `/var/lib/xhs-operator/backups/xhs-operator-20261103-090113.db`; source rollback archive: `/opt/xhs-operator/rollback/pre-inbox-recovery-4e0ac81/app.tgz`.

App, DM agent and account connector services remained active. The application environment and connector binary checksums are unchanged. Automatic activation remains `2026-11-02T22:24:08.067Z`; the seven pre-activation pending messages are unchanged, and authorization/send counts remain one each. The last successful checkpoint remains `2026-11-02T22:55:32.891Z`.

The deployed timer completed its first real read with `REQUIRES_AUTH`, `reason=requires_auth`, `consecutive_failures=1`, `needs_complete_read=1`, and next attempt `2026-11-03T01:18:05.245Z` (15-minute login-recovery backoff). The prior successful checkpoint remained unchanged.

Production Computer Use verified the account-specific login guidance, its link to the correct selected account inspector, and the preserved captured test WeChat. No QR/login was initiated. Screenshot: `/Users/aaronyu/.codex/visualizations/2026/11/02/01a19a82-f0cc-7b70-b6dd-774da475302c/inbox-recovery-production.png`.

Code, automated verification, deployment and disconnected-state UI acceptance are complete. Actual post-login recovery and real multi-round traffic remain pending; no claim of end-to-end production stability is made.
