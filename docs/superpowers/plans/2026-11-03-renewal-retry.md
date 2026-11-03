# Bounded session renewal retry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Recover transient incomplete identity-page loads during session renewal, verify with 地蛋儿 for 60 minutes, then deploy the validated artifact set.
**Architecture:** Add a typed narrow incomplete-page retry classification to existing identity evidence. Renewal may repeat verification once under its existing 35-second deadline and account lease; every publication still verifies the same UID and site. No blind cookie restore, additional privilege, credential-domain transfer or broader retry of authentication failures.
**Tech Stack:** Go/Rod runtime overlay, TypeScript console, Linux systemd, existing node:test and Go suites.
**Spec:** User request plus `docs/diagnostics/2026-11-03-didan-login-observation.md` (22:46:20Z interactive page, no own links or login/challenge/error, 40 empty reads; subsequent identity succeeds).

## Global Constraints

- Preserve same-account/site verified atomic publication, operation ownership and fail-closed cleanup.
- Retry at most once, only a typed incomplete identity-page result; never retry confirmed logout, challenge, mismatch, wrong origin, publication error, cancellation or exhausted deadline as a transient page load.
- Keep the existing 35-second verification budget and helper watchdog/cleanup reserve. A late asynchronous result cannot publish.
- Keep Rednote read-only. Use only 地蛋儿's authorized existing session; no messages, posting, credential export or cross-site transfer.
- Preserve unrelated untracked files. Worktree already isolated at f077288 on codex/think-aloud-fixes. Existing merge and deployment authorization persists.
- Test the candidate before activating production, using the same account directory/ownership lock and an authenticated loopback-only temporary candidate instance. Stop that instance cleanly before release.

## Review Focus

- Delayed page hydration must retry successfully without publishing the failed first evidence.
- Logout, challenge, wrong identity/site and malformed/ambiguous evidence retain the old snapshot.
- Shared deadline exhaustion/cancellation must prevent another attempt and late saves.
- A failed second attempt retains the original snapshot and still closes the browser under ownership.
- A successful retry must not increase helper lifetime or release the lease before browser cleanup.

### Task 1: Implement and regress bounded renewal retry

**Files:** `tools/rednote-compat/sessionidentity/probe.go`, its tests; `tools/connector-runtime/browser/session.go`, its tests; runtime README/ARCHITECTURE only where contract changes. Add a focused isolated Chromium fixture if needed to exercise actual delayed-page behavior.
**Interfaces:** expose a typed predicate for safe incomplete-page evidence; `PublishSession`/renewal verification consumes it. Do not parse error strings for permission to retry.
- [x] Reproduce the observed incomplete-page renewal failure and write narrow red/green tests.
- [x] Implement at most two completed verification attempts inside the existing deadline; only retry eligible evidence. Keep cookie publication outside failed attempts and bound UID/site unchanged.
- [x] Cover success-after-incomplete, second failure preserving old snapshot, auth/challenge/mismatch/origin rejection, expired/canceled context, no late save, and unchanged cleanup budget. Exercise real delayed navigation with an isolated network-fulfilled browser test.
- [x] Emit sanitized retry/recovery/exhaustion stages without identifiers, URLs or cookie values; update contracts and run focused tests/typecheck.
- [x] Commit scoped implementation and report exact verification commands/results. Independent task review and fix loop.

### Task 2: Candidate longevity verification and rollout

**Interfaces:** frozen committed source plus all-four Linux artifacts and manifest; no production activation until the gate passes.
- [ ] Build from pinned upstream3935492 plus dual-site patch, SHA2561aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2; run full tests, isolated browser fixture and manifest verification.
- [ ] Start restricted candidate MCP on an unused authenticated loopback port as xhsmcp, sharing only rednote1's existing session directory/lock. Verify current identity and frozen artifact hash. Never expose a public port or expand permissions.
- [ ] Observe at least60 minutes with periodic fresh identity probes and own-profile reads. Log only status, timing, cookie-change names/booleans, identity/seed equality, and sanitized retry outcomes. Stop on confirmed logout/challenge/identity mismatch. Any unrecovered renewal failure is investigated before activation.
- [ ] Complete independent whole-branch review. Stop candidate with verified process containment, preserve credentials, merge original branch and test merged result.
- [ ] Deploy matching full artifact set, verify running hashes/unit/service health, repeat fresh identity/profile checks and Computer Use acceptance; document limits (Rednote, short bounded low-frequency test, no guarantee of indefinite login).
