# Private-message transport implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Send one explicitly approved message to the user-designated test recipient, receive their reply automatically, and retain contact provenance.

**Architecture:** Preserve the existing explicit-send guards and per-account sessions. Add an opt-in, fail-closed inbox helper adapter and durable polling checkpoints; implement browser transport only against verified page evidence. Unknown sends must never be retried automatically.

**Tech Stack:** Node >=24, TypeScript, SQLite, existing Go/Rod helpers.

**Spec:** User request in this chat: complete our own sender and automatic inbox using existing accounts and test recipient 186700960. ARCHITECTURE.md sections 6, 7 and conversation module SKILL.md are binding.

## Global Constraints
- No generated workflow or polling action may automatically send a DM.
- Only the designated test recipient may receive test messages; resolve their platform UID before sending.
- No invented receipt IDs, timestamps, customer replies or contact records.
- No third-party service receives account credentials.
- Production enablement requires real transport verification; unit tests are not live acceptance.

## Review Focus
- Failed earlier inbound must remain recoverable after a later message succeeds.
- Same provider message ID in different account sessions must not collide.
- Timeout/malformed helper output must not mean empty inbox or successful delivery.
- Wrong-account/wrong-peer DOM and pre-existing message text must never prove a send.
- Missing login and unsupported live UI must fail closed and remain explicit blockers.

### Task 1: Recoverable inbox ingestion
**Files:** src/skills/sales/conversation/index.ts, src/db/schema.ts, test/unit/conversation/inbox-recovery.test.ts, conversation/SKILL.md.
**Interfaces:** Keep pollInbox(ctx, accountId) return type; persist account-scoped poll checkpoint only after entire batch processes. Replay overlap and idempotence must preserve corrections.
- [x] Add failure/recovery, duplicate replay, account collision and no-auto-send tests; run to demonstrate failures.
- [x] Implement durable checkpoints and account-scoped provider IDs with legacy duplicate compatibility.
- [x] Run conversation and contact integration tests, commit scoped changes.

### Task 2: Opt-in reader process adapter
**Files:** src/providers/xhs/dm-read.ts, mcp-provider.ts, index.ts, test/unit/providers/dm-read.test.ts, .env.example.
**Interfaces:** DmReadRequest {helperPath,cookiesPath,accountId,since,timeoutMs}; DmReadOutcome discriminated ok/messages or failed/status/reason. Reader stdout is one JSON object {version:1,account_id,status:'ok',messages:[XhsInboundMessage]} or {version:1,account_id,status:'requires_auth'|'unavailable',reason}. No debug text or partial arrays accepted. XHS_DM_READER opt-in config independent of sender.
- [x] Test strict JSON validation, account mismatch, invalid/missing IDs and timestamps, duplicates, oversize output, failure exit, timeout and disabled default.
- [x] Implement runner and provider integration with instance eligibility, fresh login and lane exclusion. Do not claim bundled probe supports the new protocol.
- [x] Run focused provider tests/typecheck, commit scoped changes.

### Task 3: Browser transport and live proof
**Files:** tools/xhs-dm-send/*, tools/xhs-dm-read/*, build scripts and docs as needed.
**Interfaces:** Retain send helper protocol; reader conforms to Task 2. Live structure and receipt evidence are prerequisites for transport selectors.
- [x] Inspect authenticated server UI through user-authorized server-side engine tests and resolve 186700960; establish sender identity, composer scope, server-persisted message IDs and inbound pagination.
- [x] Add parser/receipt tests for observed evidence; implement send confirmation and complete read traversal; build helpers.
- [x] Run non-sending checks before one authorized test send; wait for actual recipient reply, poll it into system and verify contact provenance in UI.
- [x] Run build/integration tests and independent review; deploy only verified components and record remaining blockers honestly.

## Continuation and current evidence

User explicitly authorized reusing existing server sessions for engine integration testing. This removed the local Chrome login dependency. The authenticated server browser provided DOM and normal page-generated history response evidence. Recipient186700960 resolved to verified UID5a5ad21f4eacab4fe4b19852. One original message was sent, its UNKNOWN outcome reconciled by independent browser readback; user supplied an actual reply. Production ingestion verified one actual incoming message, WeChat provenance and idempotent replay. Computer Use showed “已留资 · 已获微信”. No reply was fabricated.

Implementation includes verified identity, server history range coverage, independent-browser send receipt, one-peer rotation, verified-only cachev2, Unix privilege separation, explicit instance allowlist and opt-in automatic polling. Release5876f8f is deployed; normal console approval/send returned a real receipt; automatic polling is enabled, with final timer check recorded in acceptance. See docs/design-review/dm-transport-2026-11-02.md for current acceptance and limits.
