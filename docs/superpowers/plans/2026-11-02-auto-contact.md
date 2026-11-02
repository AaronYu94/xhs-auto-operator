# Automatic contact workflow implementation plan
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development task-by-task.
**Goal:** Remove per-message human review in enabled production automatic follow-up, focus UI on acquired contact and exceptions, fix duplicate publication and deploy.
**Architecture:** Explicit runtime opt-in/cutover, audited machine approvals and bounded dispatcher reuse current send/freshness/reservation guards; outcome-based projections/UI. No new dependencies.
**Tech Stack:** Node24+, TypeScript, SQLite, existing console and live DM provider.
**Spec:** docs/superpowers/specs/2026-11-02-auto-contact.md
## Global Constraints
- User's new automatic-message instruction supersedes old mandatory review rules only in enabled automatic mode.
- No backlog sends or fabricated human approval/contact/delivery. DISABLED and actual safety/source/ownership/transport guards remain blocking.
- Outside-transaction provider calls, durable send exclusion, unknown outcome never automatically retries.
- No secrets/test data uploaded to production. Explicit deployment authorized.
## Review Focus
- Cutover/restart/overlap never sends old or duplicate messages.
- Concurrent manual and machine paths cannot double-send; later inbound invalidates old reply.
- Missing/conflict/contact ambiguity does not silently auto-answer.
- Phone/WeChat result reflects evidence, not stage or generated text.
- Pending publication checkbox cannot create another request.
### Task 1: Automatic dispatch and contact progression
Files: src/app/config.ts/context.ts/bootstrap.ts; src/skills/sales/conversation/index.ts plus new automation module as appropriate; outreach/index.ts/guards.ts; ARCHITECTURE/module SKILL docs/.env.example; focused tests.
Interfaces: expose automatic messaging state (enabled,cutover) via ctx; export bounded dispatchAutomaticMessages(ctx,accountId) and a read-only eligibility helper for Task2 queue/UI. Existing send APIs remain compatible when disabled. Return actionable status/reason for waiting/handed-off/sent/unavailable.
- [x] Test enable/disable/cutover/backlog, sequential inbound latest-only, duplicate/overlap/restart, stale docs, unknown-send and concurrent reservations, explicit DISABLED, ownership/duty, real receipt and unavailable capabilities. Use simulation only.
- [x] Implement audited machine authorization distinct from human review, integrate runtime and normal triggers outside sync transactions, fresh outreach+reply draining, safe contact invitation with no repeat after contact/refusal. Preserve every non-review guard.
- [x] Cover missing/conflict/clarify, complaint/bargain, contact ambiguity, postcontact questions, initial outreach then multi-turn result. Run focused tests/typecheck, update binding contracts and report/commit.
### Task 2: Outcome-first UI and duplicate confirmation fix
Files: server/message-queue.ts, pages/conversations.ts/reply-state.ts, conversation-js.ts, workspace/Rovi projections and relevant frontend callers; knowledge-assets.ts; tests.
Interfaces: consume Task1 runtime mode/eligibility/status; no duplicated send logic. UI defaults follow-up/contact/human buckets; explicit actual phone/WeChat badges; automatic work not shown as user approval. Preserve legacy manual mode and historical details.
- [x] Read impeccable/CLAUDE/UI guidance. Fix pending confirmation guard and deferred-fetch regression; implement outcome-focused UI across active automatic-mode surfaces with honest unavailable/unknown state.
- [x] Test actual contact vs stage, automation queued vs human intervention, no approve/copy/manual-send for eligible automatic work, disabled-mode compatibility; focused tests/typecheck, report/commit.
### Task 3: Review, release and acceptance
- [x] Independent final review; full npm test/build and local Computer Use automatic flow/knowledge confirmation.
- [ ] Merge original branch, deploy tracked archive with code+DB rollback backup; activate automatic mode with explicit current cutover; confirm service schema/readiness and timers. No backlog sends.
- [ ] Production Computer Use outcome UI and knowledge/history; audit real runtime facts. Document test counts, release hash, limits and screenshot evidence.
