# Acquisition to automatic follow-up delivery

User requests three fixes and deployment: diagnose premature discovery completion; unify sales authorization and automatic follow-up; direct conversation and start-follow-up actions. Existing worktree codex/think-aloud-fixes is isolated. No separate spec: user request is authority.

## Constraints
Preserve dealer isolation, explicit sales grants, suppression, first-contact limits, idempotency, unknown-send protection and historical automatic-send cutoff. Never equate exhausted batch with ongoing search. Never claim live verification when server or login unavailable. Do not expose provider internals. Test with fixtures without sending real customers messages.

## Tasks
1. Backend: one sales authorization resolver used by assignment, inbox, automatic messaging and console. Canonical explicit active worker sales grants plus intentional legacy compatibility; scoped workers must retain their permission limits. Implement idempotent start follow-up endpoint using existing assignment/outreach guards; return internal conversation URL, truthful blocked outcome. Document contract and focused tests.
2. Discovery task: investigate finite worker batches, retry/recovery and premature stop outcomes. Fix provable defects with bounded/resumable execution and truthful summary; preserve cancellation and checkpoints. Focus tests on batch completion, partial/blocked/retry and scopes. No fabricated live diagnosis.
3. Console: direct 查看对话 / 开始跟进 controls on lead detail/list as appropriate, reuse backend endpoint; clear unified sales permission entry and status. Preserve tokens and internal-free copy; meaningful API/UI tests and local Computer Use.
4. Integration: review each task and whole change, full tests/build, local Computer Use, inspect live server logs if accessible, committed deployment via release script, live acceptance where possible. Record blockers truthfully.
