# Scan-first Account Binding and User-assigned Duties Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bind verified Xiaohongshu identities through a scan-first flow, then let users explicitly assign duties backed by business skills.

**Architecture:** Persist provisional login attempts separately from managed accounts. Reserve an isolated instance, verify platform identity, and create the account only after confirmation. Store user-selected duties independently of account persona/type; enforce duty eligibility at workflow and skill entry points.

**Tech Stack:** Existing Node ≥24, TypeScript, SQLite, server-rendered HTML and vanilla JS; no new runtime dependencies.

**Spec:** User requirements captured below; existing contracts in `ARCHITECTURE.md`, `CLAUDE.md`, and `DESIGN.md` remain binding.

## Product specification

- Add account → real QR → verified avatar, nickname and red ID → confirm store and responsible person → bind.
- Duties are explicitly selected by the user. Never infer duties from nickname or account type.
- Suggested initial duty bundles: customer discovery; content operations; sales follow-up. Each lists its actual skills and configuration, and can be enabled or disabled independently. An account can remain bound without duties.
- Customer discovery uses public research, discovery and scoring; content operations uses voice, planning, generation and review; sales follow-up uses qualification, conversation, follow-up and appointment skills.
- Publishing and messaging remain separately gated operations. Selecting a duty does not enable automatic dispatch, scheduler, publishing or DM sending.
- Existing accounts, sessions and history remain intact. Legacy accounts retain their current behavior through null duties; the editor asks for explicit confirmation. Newly bound accounts default to no duties.

## Global constraints

- Support xiaohongshu.com only. Do not extend Rednote.
- Preserve real data and existing business interfaces; do not copy local databases over cloud data.
- Use real identity data; missing verified platform ID blocks binding. Missing avatar uses a neutral placeholder with no invented identity.
- Keep existing Operate design, keyboard access, mobile usability and readable loading/error states.

## Review focus

- Concurrent attempts cannot reserve one instance or bind one identity twice.
- Cancelled or expired attempts never become managed accounts; cleanup cannot erase another account's session.
- Restart during login yields a recoverable state and never accepts stale QR/results.
- Duplicate identities direct the user to the existing account; archived-account recovery needs explicit action.
- Duties cannot bypass capability, human-review, account status or send/publish gates, including direct API calls.

## Task 1: Provisional login lifecycle

**Files:** `src/core/types.ts`, `src/db/schema.ts`, `src/app/bootstrap.ts`; new `src/operator/account-onboarding.ts`, `test/unit/operator/account-onboarding.test.ts`.

**Interfaces:** `beginAccountOnboarding(ctx, dealerId, actor)`, `getAccountOnboarding(ctx, attemptId, actor)`, `cancelAccountOnboarding(ctx, attemptId, actor)`; opaque attempt ID, reservation, expiry and state. Provider resolvers resolve provisional IDs without creating `xhs_accounts` rows.

- [ ] Test reservation races, cancellation, expiry, restart and ownership checks; account count stays unchanged before confirmation.
- [ ] Add durable attempt/instance reservation storage and recoverable state transitions. Reuse the existing visible-login agent. Release an instance only after its job has ended and session cleanup is confirmed; quarantine uncertain cleanup.
- [ ] Run focused tests; verify no existing session is altered.

## Task 2: Identity confirmation and binding

**Files:** new `src/server/api/account-onboarding.ts`; `src/operator/account-onboarding.ts`, `src/server/app.ts`; new `test/integration/account-onboarding.test.ts`.

**Interfaces:** POST `/api/dealers/:id/account-onboarding`; GET/DELETE `/api/account-onboarding/:id`; POST `/api/account-onboarding/:id/confirm` with store/owner fields. Return sanitized profile and state; never return cookies or tokens.

- [ ] Test missing identity, changed identity, duplicates, invalid store, repeated confirm and transaction rollback.
- [ ] Probe real identity after helper success. Atomically confirm uniqueness, create account/persona, attach the reservation and verified profile; make repeated confirmation idempotent.
- [ ] Require a fresh identity check at confirmation. Validate avatar hosts before serving images through the existing CSP-compatible media approach.
- [ ] Run integration tests and update `ARCHITECTURE.md` with additive API/state contracts.

## Task 3: User-assigned duties and skill enforcement

**Files:** new `src/operator/account-duties.ts`, `test/unit/operator/account-duties.test.ts`; `src/core/types.ts`, `src/db/schema.ts`, `src/operator/workflows.ts`, relevant `src/skills/**/index.ts` and `SKILL.md`, `src/server/api/sales.ts`.

**Interfaces:** Typed duty catalog; `setAccountDuties(ctx, accountId, duties, actor)` and `requireAccountDuty(ctx, accountId, duty)`; stored assignments and audit events.

- [ ] Test explicit selection, removal, invalid duty, no-duty accounts, legacy accounts and direct-API bypass attempts.
- [ ] Map each duty to existing registered business skills. Preserve persona/type as separate concepts. Require duty eligibility in account selection and final operation gates.
- [ ] Preserve existing review policies and keep scheduler off. Do not add unverified capabilities to the catalog.
- [ ] Run affected workflow/skill suites and document migration behavior.

## Task 4: Scan-first UI and validation

**Files:** `src/server/pages/accounts.ts`, `src/server/assets.ts`; new `src/server/account-onboarding-js.ts`, `src/server/account-onboarding-css.ts`; account-page unit tests and console e2e tests.

- [ ] Replace manual nickname-first creation with a focused scan → identity → ownership flow; prepare the environment automatically.
- [ ] Handle preparation, QR expiry/refresh, phone confirmation, identity verification, duplicate identity, cancellation and binding failure explicitly. Restore focus and cancel polling on close.
- [ ] After binding, show a separate “分配职责” step with skill descriptions and configuration; allow “稍后设置”. Existing accounts get the same duty editor.
- [ ] Verify `npm run build`, integration and e2e suites, then computer-use desktop/mobile checks. Live scan requires the user's phone confirmation; never substitute a mocked success.
- [ ] Deploy only the verified release with database backup; check cloud health and unchanged existing records. No messages or publications during validation.


## Approved scope addition: Fork
Fork copies persona settings and user-confirmed duties into a separately scanned account, retaining the source
reference. No credential/session, customer, message, content history or learned voice evidence is copied.

## Execution evidence
Implemented in the existing authorized working copy. Added 14 lifecycle/duty/fork tests and a forced-fresh identity
regression. Desktop and 390px mobile computer-use checks completed against an isolated simulation server; no test
records were written to production. Live QR phone confirmation remains a user action.
