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
- [ ] Inspect authenticated UI using Computer Use and resolve 186700960; establish sender identity, composer scope, server-persisted message IDs and inbound pagination.
- [ ] Add parser/receipt tests for observed evidence; implement send confirmation and complete read traversal; build helpers.
- [ ] Run non-sending checks before one authorized test send; wait for actual recipient reply, poll it into system and verify contact provenance in UI.
- [ ] Run build/integration tests and independent review; deploy only verified components and record remaining blockers honestly.

## Current prerequisites
Chrome is logged out; user cannot log into server account locally. Existing production MCP has no DM tools. This blocks observed browser evidence and live acceptance, not Tasks 1–2. Do not activate unverified helpers as a workaround.

## Execution record
- Task 1: `b05686c`, corrected by `6c1ac2c`; independent review passed. Durable checkpoint/replay and account-scoped deduplication implemented. Five-minute overlap cannot guarantee arbitrarily late upstream messages.
- Task 2: `ebf244c`, corrected by `2a32383`; independent review passed. Internal/platform account conversion regression covered.
- Supporting sender/build hardening: `62df812`; strict recipient profile validation, uncertain typing failure, bounded sender process and process-group termination, stdout-only receipts, build/test script. Helpers built for macOS and Linux against upstream v2.5.0.
- Task 3 remains BLOCKED: no authenticated Xiaohongshu session is accessible through Computer Use; user explicitly cannot log into the server account locally. Production MCP has no send/inbox tool. No real receipt or inbox schema was observed. `confirmSent` still fails closed and the Go reader is still a probe.
- Test number 186700960 remains unresolved to an actual platform UID; do not construct a profile from the display number.
- No customer message sent, no fake reply inserted into production, no production configuration enabled, no deployment or merge performed for this batch.
