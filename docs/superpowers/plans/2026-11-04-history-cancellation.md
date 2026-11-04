# Run history and reliable cancellation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Make cancellation effective at safe boundaries and make the history page readable, current and actionable.
**Architecture:** Preserve durable workflow status and existing provider ownership. Add cooperative cancellation checkpoints for long acquisition work, truthful cancellation-request state and finalization; consolidate history UI with quiet polling, explicit actions and responsive filters.
**Tech Stack:** Node24 TypeScript/SQLite, React/Vite, existing CSS tokens.
**Spec:** User screenshot and request: cluttered /workspace#history and tasks cannot cancel. Read-only live evidence: wf_0mw1omy3q5c2ab628eb SUCCEEDED and wf_0mw1omivd7e0ca8ea46 CANCELLED, while screenshot showed both running. Existing engine only checks before a step and history fetch runs once.

## Global Constraints
- Preserve existing credentials, account/tenant scope, provider leases, real recorded results and unrelated files.
- Do not force-kill an in-flight browser or falsely label irreversible operations undone. Cancellation stops subsequent operations at safe boundaries; display waiting truthfully.
- No sending messages or creating real customer work for tests. Production task changes only if user explicitly selects them.
- No full page refresh polling; preserve filters, focus, expanded rows and current page. Use existing tokens and Steer identity.
- No new runtime dependencies. Existing isolated worktree codex/think-aloud-fixes; merge/deployment authorization persists.

## Review Focus
- Cancel during last step or retry delay must win over normal finalization and not retry new work.
- Long search/query/note loops stop at safe boundaries; swallowed errors must not restart cancelled work.
- Pending cancellation is visible and idempotent, not a fake final success; restart retains cancellation intent where supported.
- Tenant filtering and stale requests must not mix histories; an error retains prior loaded results and offers retry.
- Narrow viewport/long task names never overlap sidebar or controls; already-ended tasks cannot show active cancel actions.

### Task 1: Repair workflow cancellation and expose truthful control state
- [x] Reproduce last-step cancellation loss and delayed long-step stopping with gated deterministic tests.
- [x] Inspect workflow engine, acquisition lead-discovery and workflow bindings; implement a minimal cooperative cancellation contract. Keep in-flight external operation ownership until it settles, stop further provider/loop work, check cancellation before retries and after final step. Preserve partial outputs where truthful. Make requested cancellation inspectable/durable without weakening state invariants; update ARCHITECTURE for additive context/API contracts.
- [x] Expose cancellation state/action metadata in business-history and run detail/API so UI can show cancel requested vs finished. Repeated cancel idempotent. Investigate worker_manual_task exclusion: either safely support scoped worker cancellation with tests or retain explicit unsupported metadata; never show a cancel button that predictably fails.
- [x] Run relevant workflow/acquisition/API/view regression tests and typecheck. Report boundaries and commit. Parent owns server reads/real cancellation/deployment.

### Task 2: Refine history UI and use cancellation state
- [x] Follow incumbent design via Impeccable. Replace unstyled wrapped filters/date fields/pagination with compact labeled responsive controls, grouped date range, count and pagination toolbar.
- [x] Eliminate repeated running-task sidebar entries; history should prioritize one full-width execution list and secondary schedule access rather than duplicate lists. Preserve links to schedules/goals/workers.
- [x] Add accessible cancel action for supported active runs, confirmation, pending feedback and visible errors. Use Task1 API truth; no optimistic terminal status.
- [x] Quietly poll history only while relevant/visible (also refresh on focus), no navigation reload, stale-response protection, cleanup and error recovery; changing dealer/filter cannot show stale data. Preserve inspection state across refreshes.
- [x] Add meaningful UI/data lifecycle regressions, build frontend and typecheck. Parent performs desktop/mobile Computer Use local fixture acceptance, full tests, review, merge/deploy and live acceptance.
