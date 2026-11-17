# Concurrent discovery recovery implementation plan

**Goal:** Stop a stalled note read from holding the account after the caller times out; retain honest, resumable blocked workflow outcomes.
**Architecture:** Bound note-read work at the connector service boundary, including browser startup; keep independent verified session cleanup before releasing ownership. Keep existing business partial-result reporting and checkpoints; do not change generic workflow replay semantics in this runtime repair. Do not reset cookies or automatically replay uncertain sends.
**Tech Stack:** TypeScript Node 24+, Go connector overlay, SQLite.
**Evidence:** Nov 5 slot2 get_feed_detail ran 10m2s while Node's timeout is 120s; subsequent probes failed acquiring ownership. Later loginVisible=true is separate confirmed logout evidence, not proof of its cause.

## Tasks
- [x] Add a 60-second parent work deadline to GetFeedDetailWithConfig, including startup and page creation, plus independently bounded page cleanup. Test deadline inheritance/cancellation and budget remaining for cleanup.
- [x] Verify existing partial-result reporting retains discovery blockage; document that workflow SUCCEEDED describes step execution, not complete acquisition.
- [x] Build all four matching connector artifacts from the pinned upstream; run Go tests and application tests/typecheck.
- [x] Deploy committed source and verified artifacts with rollback/database backup via existing release script; verify health, account status and live console.

## Constraints and review focus
- Ownership remains held until verified browser cleanup. No deleting active locks.
- A genuine expired login is never treated as automatically recoverable.
- No outbound customer messages during diagnosis.
- Earlier cancellation must win over a blocked result.
- Normal empty/idle results still succeed.
- Preserve successful discovery output and existing checkpoint replay rules.

Live mainland search/DM acceptance remains pending valid login; user cannot scan now. No successful real-message exchange is claimed.
