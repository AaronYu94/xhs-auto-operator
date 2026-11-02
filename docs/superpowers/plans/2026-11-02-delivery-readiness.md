# Delivery readiness implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax. User explicitly requested continued implementation, testing, deployment and integration; no repeat plan approval needed.

**Goal:** Close remaining think-aloud business gaps with verified live capability, single-account content entry and usable vehicle hierarchy; never label an unavailable transport delivered.
**Architecture:** Reuse existing XHS provider and guarded sales methods, native server pages and dealer-isolated database. Channel feasibility is a prerequisite to transport implementation, not permission to fabricate receipts.
**Tech Stack:** Node24 TypeScript SQLite, existing Go helpers, server HTML.
**Spec:** User transcript and remaining-gap audit in chat, prior think-aloud findings/acceptance; base b21a3e8.

## Global Constraints
- Preserve production simulation refusal, send guards, account serialization and unknown-outcome locks.
- No real message until recipient and exact text authorized. User input requested asynchronously.
- No invented vehicle inventory/prices; authoritative store data requested asynchronously.
- Preserve existing worktree and original untracked files. Deploy reviewed code only, retain backups.
- Read ARCHITECTURE, CLAUDE, module SKILL.md before edits. Chinese business UI; no raw internals.

## Review Focus
1. Missing, removed or cross-dealer remembered account must not leak content or silently widen a selected scope.
2. Explicit all-account choice must survive links and reload, independently of default preference.
3. Send timeout/interrupt must not produce repeat submission; batch cancellation never retracts in-flight work.
4. Inbound replay must not duplicate messages or regress appointment/CRM state.
5. Vehicle series/category must not create stock or price facts from image materials.

### Task 1: Channel feasibility and live readiness
Files: src/providers/xhs/{mcp-provider,dm-send}.ts, tools/xhs-dm-{send,read}/main.go, existing account routes and deployment documentation. Read-only investigation first.
- [x] Inspect provider/receipt/inbox implementation and server account readiness without exposing credentials or altering customer data.
- [x] Audited protocol prerequisites: no verified receipt/inbox protocol or configured bridge exists; actual transport implementation remains blocked.
- [x] Fix unscoped discovery routing in src/skills/acquisition/lead-discovery/index.ts: sequentially fresh-probe configured same-dealer active candidates, duty preference first; select first search AVAILABLE. Worker scope stays pinned; all-failed remains actionable without research/global fallback. Tests in test/unit/discovery/discovery.test.ts cover expired preferred/healthy second, all failed, worker pinned, other-dealer exclusion and probe exceptions.
- [ ] Restore only demonstrably repairable infrastructure; user completes QR or security checks if required. Verify per-account search, not just default health summary.
- [ ] Single send and inbound contact extraction require end-to-end evidence; report any genuine external dependency as open.

### Task 2: Default content entry to one account
Files: src/server/pages/content.ts, existing request/cookie helpers if necessary; test/unit/server/content-page.test.ts; docs/UI_DESIGN.md.
Interface: explicit account_id query is authoritative, including empty string for all accounts. Missing query uses remembered current dealer account, else first active account in existing stable order. No active accounts has honest empty/default behavior. Remember all-account choice as explicit sentinel and isolate preference by dealer. Stale remembered removed/invalid account falls back to active account; explicit historical account remains supported.
- [x] Add tests for first entry, remembered selection, explicit all, dealer isolation, removed fallback and week/view/detail return retaining explicit all.
- [x] Implement minimal server-backed cookie preference using existing request/response conventions; validate remembered identity against dealer rows; secure/samesite/path consistent with existing preferences. No business write operation changes scope.
- [x] Run focused suite and typecheck, commit; independent review and Computer Use root gate.

### Task 3: Vehicle data and series
Files: src/core/types.ts, src/db/schema.ts, src/skills/operations/vehicle-brain/index.ts, src/server/pages/vehicles.ts, src/server/api/vehicles.ts, related tests.
- [x] Investigated existing sources; user confirms no authoritative store data. No production import performed; reference assets are not stock/prices.
- [x] Add optional independent series grouping if needed by actual data; blank remains unclassified; synchronize API/import/form/group filters and docs, with additive migration and cross-dealer tests. No guessed categories or showroom facts.
- [x] Verify grouped populated fixture UI and honest empty production state; report data still required separately.

### Task 4: Reliable sending, inbound and batch completion
Depends on Task1 protocol evidence and authorized test recipient. Reuse sendOutreach/sendReply and processInboundMessage, never duplicate guard pipeline.
- [ ] Implement verified single-message receipt and inbound transport only against observed supported protocol, with replay/timeout/mismatch tests.
- [ ] After single-channel validation, implement reviewed-message batch execution: same-account serial, per-item states, cancellable remaining items, durable recovery, no resubmission of unknown results. Pin exact API/data model after Task1 findings.
- [ ] Validate inbox -> phone/WeChat facts -> correct retained CRM stage with authorized test messages.

### Task 5: Release evidence
- [x] Independent reviews; npm test, npm run build, frontend build; Computer Use local fictional fixtures and production read-only flow.
- [x] Release backup/migration rehearsal/checksummed source, readiness and production acceptance; fast-forward original branch.
- [x] Report delivered vs externally blocked individually. No blanket all-complete claim without end-to-end channel evidence.

## Execution status — 2026-11-02

- Task1 code routing delivered cb2dd61; per-account live probe and read-only competitor search confirmed healthy account returns results. The other account still needs owner login; global research readiness does not describe every account. Independent review passed; final gate pending below.
- Task2 delivered b664c6b, reviewed and Computer Use accepted default/remember/all-scope paths.
- Task3 delivered3251646 +3625ba1, reviewed; schema22; local UI saved and filtered fictional series. User explicitly confirmed no real vehicle资料 exists; production data population remains unavailable, not invented. Management functionality is deliverable with empty catalog.
- Task4 OPEN: no verified receipt/history protocol or configured messaging bridge; sender verifier fails closed, reader is probe-only. Test recipient/content not yet supplied. Batch dispatch depends on verified single-message delivery. No messaging completion claim or enabling unsafe helper.
- Task5 first full gate exposed2 stale test assumptions; one combined finalfix wave underway. Release only after fresh all-pass gate. No final customer acceptance claim until remaining transport dependency is resolved.

Final release02f83b0 deployed:1747tests pass, build/frontend pass, independent review pass for T1–T3, schema22 backup/migration/integrity verified, production UI verified. Task4 remains OPEN.
