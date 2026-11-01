# Onboarding fault recovery

Implemented actor-bound idempotent creation request IDs, bounded transient-read recovery, automatic supported Rednote handoff, limited expired/interrupted QR renewal, old-window isolation, direct duplicate-account outcome, and GET-only reconciliation of uncertain binding submissions. Owner input remains present after uncertainty; duplicate binding submission stays disabled.

Validation before release:
- `npm run build`: 1,420 tests passed, typecheck and in-memory doctor passed.
- Final recovery timer wording: 16 UI tests passed.
- Independent review found stale polling and resetting identity retry budgets; both fixed with regression tests. Reviewer reran 16 UI tests, no remaining blockers in scoped review.
- Computer use on local `test/manual/onboarding-recovery.ts` using production UI code: transient read failures automatically reached ownership form; lost submission response automatically reached success; supported redirect automatically reached Rednote ownership form; persistent 503 failures stopped after four recovery attempts and displayed a finite failure outcome.
- Fixture is explicitly labelled simulated and never connects to real accounts. Screenshot `/tmp/steer-recovery-fixture-success.png` is simulation evidence, not real login proof.

Actual new Rednote phone login/identity/binding remains unverified. No user was asked to debug or scan during this fault QA. No messages/publications.

Release: deployed three onboarding source files to yuke-ai.com after the gates above. Backup `/var/lib/xhs-operator/backups/recovery-20261031T054834Z`. App and login-agent healthy; deployed SHA256 hashes match local files. Exact full rows of six accounts, 38 posts and 14 leads match the backup. No active workflow was interrupted. Production browser loaded the new build and began a UUID-keyed Rednote attempt with visible preparation progress; phone authentication is not part of this smoke test.

Production smoke completed: `bind_18c84839-ad61-4d61-85a9-a17144a0fb93` showed a real Rednote QR and transitioned visibly from preparation to phone scan. Screenshot `/tmp/steer-recovery-production-qr.png`. Test modal closed afterward; no phone scan requested.
