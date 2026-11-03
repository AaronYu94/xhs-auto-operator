# Inbox Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recover automatic inbox processing safely after transient failures and login loss, while allowing grounded multi-round conversations to continue until voluntary contact capture.

**Architecture:** Add a small durable poll-health module integrated with the existing sales poll and scheduler; classify dedicated identity diagnostics at the provider boundary. Expose operational health using the existing result page and account controls, keeping message ingestion and send idempotency authoritative.

**Tech Stack:** Node >=24, TypeScript, node:sqlite, node:test, existing server-rendered console.

**Spec:** docs/superpowers/specs/2026-11-02-inbox-reliability.md

## Global Constraints

Preserve verified sender/peer identity, endpoint lanes, no automatic retry of unknown send outcomes, opt-out/terminal/ownership/budget/fact-grounding guards, existing fixed automatic messaging activation epoch, replay deduplication and all historical messages. Never fake production inbound events or borrow other sessions. Do not introduce runtime dependencies.
Use ctx.clock for business time; append migrations only; retain strict account types and Chinese UI tokens. Read ARCHITECTURE.md and affected module SKILL.md before edits. Only work in the current worktree; no deployment, SSH, merge, browser or subagents from implementer.

## Review Focus

- Malformed diagnostics must not turn unknown identity into a trusted session.
- Failed reads must never flush queued replies with stale conversation context.
- Restart and partial batch failure must retain recovery state and deduplicate persisted messages.
- Authentication recovery must promptly resume without creating duplicate sends or clearing historical cutover.
- Long conversations must still respect refusal, ownership, unavailable facts and unknown send outcomes.

### Task 1: Integrated durable inbox recovery and continued automatic conversation

**Files:**
- Modify src/providers/xhs/mcp-provider.ts for narrowly scoped identity diagnostic classification.
- Create src/skills/sales/conversation/inbox-health.ts for durable health/scheduling policy.
- Modify src/db/schema.ts, src/core/types.ts as required for appended migration and typed persistence.
- Modify src/skills/sales/conversation/index.ts and src/app/bootstrap.ts for health, backoff and safe dispatch integration.
- Modify existing successful-login persistence hook (locate in src/operator/onboarding.ts or server account API) to resume polling promptly.
- Modify src/server/pages/contact-results.ts and existing account display as needed for safe actionable health feedback; no redesign.
- Test test/unit/providers, test/unit/app/bootstrap.test.ts, test/unit/conversation/inbox-recovery.test.ts, test/unit/conversation/automatic-messages.test.ts, and relevant server-page tests.
- Update ARCHITECTURE.md and affected SKILL.md/provider README for changed behavior; correct directly affected stale claims.

- [ ] Read spec, binding contracts and implementation. Pin classification, backoff/restart and no-dispatch-on-failure failures with tests, run them to establish baseline failures.
- [ ] Implement strict structured identity failure classification only for dedicated own-identity reads. The current known failure carries diagnostic.snapshot.loginVisible=true and ownLinks=0 on /explore; challengeVisible needs review. Ambiguous evidence remains unavailable. No raw diagnostic payloads in UI/logs.
- [ ] Persist account polling health (status, consecutive failures, next attempt, last success and safe reason), preserving checkpoint. Use bounded transient backoff starting at 60 seconds capped at 15 minutes; auth/challenge recovery probes at 15 minutes, plus clear scheduling on verified login. Honor global tick serialization and per-account isolation. Manual explicitly requested polls may bypass waiting, not identity checks.
- [ ] Failed or partial reads must not dispatch pending automatic messages. Successful complete batch updates checkpoint and health, resets backoff, then dispatches. Avoid redundant capabilities-based identity probing where actual listInboundMessages already enforces all gates.
- [ ] Render account-specific actionable recovery feedback on results page and relevant account UI. Existing captured contacts remain usable. UI must not describe disconnected accounts as currently progressing.
- [ ] Automatic mode bypasses legacy lifetime max_ai_conversation_turns cap only; manual mode and genuine handoffs/guards remain. Test more than six real simulated inbound rounds, repeated polling/restart, eventual phone/WeChat capture, no duplicate sends, refusal and unknown send-outcome suppression.
- [ ] Run focused tests, typecheck, full npm test and frontend build if affected; record exact counts and limitations. Self-review, commit only task-owned files, write implementation report.
