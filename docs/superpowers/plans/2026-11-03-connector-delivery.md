# Connector Reliability Delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Ship all confirmed connector/inbox reliability fixes in P0, P1, P2 order, test each batch, deploy with rollback, and inspect the live console.

**Architecture:** The account operation owner must live where browser work lives, outlasting client disconnects and spanning MCP/login/DM processes. Inbox success carries explicit peer coverage and verified platform chronology through ingestion and recipient-level dispatch gates. Candidate sessions publish atomically only after verification; unknown identity is distinct from logout.

**Tech Stack:** Node 24 TypeScript, SQLite migrations, Go helpers and versioned upstream connector overlay, systemd.

**Spec:** docs/XHS_INTEGRATION_RESEARCH.md, Extended connector and inbox audit — 2026-11-03.

## Global Constraints
- Preserve production simulation refusal, customer opt-out, identity and unknown-send guards.
- No secrets, cookies, databases, or customer message contents in commits/log output.
- No unapproved real messages; existing test recipient authorization persists but no other customer may receive test traffic.
- API changes update ARCHITECTURE.md and all callers; preserve existing data and unrelated worktree changes.
- Changes to upstream connector must be reproducible from tracked source overlays/patches/build scripts, not only /tmp edits.
- User has authorized deployment and integration; do not ask again. A currently expired platform session does not become valid through these changes; report live verification limits honestly.

## Review Focus
- Client timeout/abort and server restart cannot allow overlapping browser work on the same account.
- A failing/unread peer does not become eligible because another peer read succeeds; healthy peers must still progress.
- Batched corrections/opt-outs follow platform sequence, including equal observation timestamps and replay.
- Interrupted, wrong-identity or failed candidate login must preserve previous verified state; logout must not resurrect it.
- Partial/empty inbox scope is not a full-inbox claim; session expiry/challenge/unknown remain distinct.

### Task 1: Three P0 fixes
**Files:** tools/xhs-dm-read/*.go, tools/xhs-dm-common/*.go, src/providers/xhs/{types,dm-read,mcp-provider}.ts, src/skills/sales/conversation/{index,inbox-health}.ts, src/skills/sales/automatic-messages.ts, src/db/{schema,database}.ts; new tools/connector-runtime/ overlay and scripts/build-connector-runtime.sh as needed; relevant provider/inbox/Go tests; ARCHITECTURE.md.
**Interfaces:** Existing listInboundMessages remains callable; extend success with explicit checked-peer coverage and sequence metadata, update providers/callers. Per-peer eligibility reads persisted freshness/hold. Shared process lock belongs to connector runtime and every browser-opening helper, with cancellation waiting for actual cleanup.
- [x] Write red regressions for remote continuation after client abort, cross-process helper/MCP/login exclusion, failed-peer vs healthy-peer dispatch, and reversed lexical message IDs vs StoreID chronology.
- [x] Implement server-lifetime exclusion and process-safe lock including credential operations, with bounded queue waits and fail-closed unknown cleanup. Implement peer-scoped read completion and dispatch eligibility; preserve healthy-peer progress. Preserve verified per-thread ordering and observation watermarks separately.
- [x] Run focused TS/Go tests plus typecheck and document exact passing results; self-review and commit only this task.
- [x] Independent diff review and fixes before Task 2.

### Task 2: P1 session and inbox continuity
**Files:** tools/xhs-visible-login/*.go, tools/connector-runtime overlay, tools/rednote-compat/identity*.go, src/providers/xhs/mcp-provider.ts, src/app/bootstrap.ts, src/operator/system-maintenance.ts, relevant account/reader tests and runtime build/deploy documentation.
**Interfaces:** Consume Task 1 shared account ownership and peer coverage. Publish verified session snapshots atomically; provide explicit discovery coverage/freshness, with fair bounded per-account scheduling.
- [x] Write red regressions for failed verification preserving old credentials, interruption/identity mismatch, transient missing DOM vs explicit logout, ordinary session refresh, and multiple-peer scheduling/discovery coverage.
- [x] Implement staged verified atomic credentials, account-isolated persistent session continuity under operation ownership, unified evidence-based identity probes. Implement verified inbox discovery where supported; if live DOM cannot establish complete discovery, expose precise partial-scope state and never silently claim complete coverage. Improve bounded fair scheduling independent across accounts with same-account ownership. Include pending assigned outreach recipients in read scope and accept verified-empty history only from a complete platform response bound to the correct peer; never infer emptiness from DOM silence. Provide lease recovery after verified termination of all owning browser processes; PID disappearance alone is insufficient.
- [x] Run focused TS/Go tests and typecheck, self-review, commit; independently review diff before Task 3.

### Task 3: P2 verdict, recovery and operator visibility
**Files:** src/providers/xhs/{visible-login,mcp-provider}.ts, src/operator/system-maintenance.ts, src/skills/operations/account-sessions/index.ts, src/skills/sales/conversation/inbox-health.ts, src/server relevant account/conversation status views and tests; scripts/deploy.sh, deploy/server/release.sh; docs.
**Interfaces:** Reuse P0 peer coverage and P1 identity evidence; no separate source of authentication truth.
- [x] Write regressions for nonzero/signal/conflicting login verdicts, retry deduplication, recovery wakeup, and sanitized last-success/coverage/retry UI state.
- [x] Require successful exit plus one unambiguous terminal login verdict. Consolidate redundant status work, recover promptly after verified login, expose concise useful read/coverage state without internals or noisy banners. Correct existing deployment entrypoints to use all helper Go source files and prepared runtime, exclude local .superpowers/.impeccable artifacts, and restart DM-agent when updating its code; document coordinated runtime rollout rather than silently deploying unmatched binaries.
- [x] Run focused tests, typecheck, self-review and commit; independent diff review.

### Task 4: Delivery
**Files:** existing deploy scripts/docs and release evidence.
- [x] Run full build/test suites and helper builds on final code; final whole-branch review with any fixes covered by tests.
- [x] Prepare reversible versioned app/helper/connector release, preserve credentials/data, back up SQLite using existing deployment procedure, deploy and confirm live binary hashes/services/health.
- [x] Computer Use acceptance on account and conversations pages. Verify expired sessions show truthful recoverable state; do not fabricate real send/receive success without valid login.
- [x] Record shipped commits, tests, health, UI acceptance and remaining external prerequisites; integrate original project branch preserving unrelated files.

## Release evidence — 2026-11-03

- Application commits through `6bd9e8a` activated with runtime manifest `662cb63acef8710ca044a0a1927a473642a7edfd3cb04343a7643866fc04c4e5`; deployment-only follow-up `892f470` copied to the installed release. This fixes immediate systemd MainPID inspection racing its executor. Its bounded stable-PID/hash check passed three deployment tests and independent review.
- Final `npm test`: 1,957 passed, 0 failed, 0 skipped. `npm run typecheck` passed. Server build, unit suite, frontend build and all four Linux helper builds completed. Earlier four Python containment fixtures passed.
- Initial activation stopped at the premature binary check. All seven MCP instances were then started and each running `/proc/PID/exe` SHA256 matched `1ba00147dc84e77163ac2fdd5f9d3793a69d28743261ed54a1fff594eb9151b0`. Login agent, DM agent and application are active with zero restarts. Rollback files: `/opt/xhs-operator/rollback.J1PQz8Xe`, including database backup reference.
- Production `/readyz`: HTTP 200, 28 migrations applied, none pending. This only establishes application readiness: XHS capability probe timed out; both live business accounts require login. Primary LLM is unconfigured (`UNAVAILABLE`), while the existing separate creation gateway is configured; no model settings were changed.
- Computer Use on production: signed into console, expanded account details/capabilities/private-message history; verified explicit known-customer scope, no successful read claim, and re-login recovery copy. Opened获客结果: retained the existing test contact, no message approval workflow, compact connection indicator. Desktop and 390px mobile visual checks completed and viewport restored. Screenshots stored outside git at `/tmp/xhs-delivery-evidence/{desktop,mobile}.jpg`.
- No new customer messages were sent during release. A fresh live send/reply/contact cycle remains unverified until valid XHS login exists. Complete stranger-folder discovery and universal first-contact support remain explicitly unverified; this delivery must not be represented as proving them.
