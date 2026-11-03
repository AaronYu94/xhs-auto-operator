# Gateway and Stranger Inbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox syntax.

**Goal:** Use the existing AI Gateway as the primary LLM and discover/read inbound customers outside the known-lead list, test and deploy.
**Architecture:** Reuse the OpenAI-compatible provider with explicit gateway configuration and safe precedence. Discover peer identities from fresh authenticated browser conversation evidence, then reuse existing verified per-peer history ingestion and dispatch gates. Partial discovery must be usable without claiming full coverage.
**Tech Stack:** Node24 TypeScript, Go/Rod connector, SQLite, systemd.
**Spec:** User request in this chat dated 2026-11-03; ARCHITECTURE.md remains binding.

## Global Constraints
- Never print or commit credentials, cookies, customer message contents or databases.
- Preserve explicit LLM disable/provider choices, verified identity, account leases, cutover, opt-out, receipt and per-peer read guards.
- Do not invent platform endpoints, payloads, selectors or completeness evidence. Ground discovery in repository/upstream/live evidence; distinguish unverified scope from successful empty inbox.
- Deployment and existing-account use are authorized; no new unrelated customer test messages. Preserve unrelated untracked files.

## Review Focus
- Explicit none/provider settings must not silently change provider.
- Gateway transport failure cannot be reported as successful generation.
- A discovered peer outside requested known peers must be identity-bound and validated, without allowing arbitrary unsolicited result injection.
- Partial pages/folders, unknown DOM, auth challenges and restarts cannot mark all inbox read or lose undiscovered customers.
- Historical replay cannot trigger new automatic outreach or duplicate lead/message effects.

### Task 1: Primary AI Gateway
**Files:** src/providers/llm/index.ts, src/app/config.ts, src/app/bootstrap.ts, .env.example, relevant LLM/config tests, ARCHITECTURE.md.
**Interfaces:** Existing createLlmProvider(env) returns LlmProvider; add gateway selection using AI_GATEWAY_API_KEY, fixed official compatible base URL, configurable model, preserve explicit none and existing providers. Existing creation fallback reuses configuration where appropriate.
- [x] Add regression tests for gateway-only configuration, explicit selection, missing key, precedence, disabled provider and compatible text/JSON request errors.
- [x] Implement configuration, provider selection, docs; run focused tests and typecheck; commit.
- [x] Independent review and fixes.

### Task 2: Discover and ingest unknown inbound customers
**Files:** tools/xhs-dm-read/*.go, src/providers/xhs/{types,dm-read,dm-agent,mcp-provider}.ts, src/skills/sales/conversation/*, src/server/pages/inbox-read-status.ts, relevant tests, ARCHITECTURE.md.
**Interfaces:** Extend XhsInboxCoverage with validated discovery evidence as needed, retain per-peer checks. Discover fresh conversation peers independently of known lead IDs; bounded pagination/cursor persistence/fairness and stranger-folder traversal when supported by evidence. Transport must retain evidence, provider validate discovered scope, ingestion create/update dealer-bound leads through existing inbound flow. Report partial scope explicitly; no full-inbox claim without terminal evidence.
- [x] Inspect repository/upstream browser protocol and existing server session without changing auth; document observed discovery surfaces and limitations.
- [x] Write meaningful regression fixtures for unknown peers, pagination/dedup/restart, partial/error/auth/folder scope, forged/mismatched peers, automatic historical cutover and inbound creation.
- [x] Implement discovery-to-ingestion and accurate UI scope; run Go and TS focused tests/typecheck, commit.
- [x] Independent review and fixes.

### Task 3: Delivery
- [x] Full tests/build/runtime artifacts and final independent review.
- [x] Verify existing Gateway with a minimal non-customer completion; deploy matching application/runtime set with backup.
- [x] Verify health and available live discovery behavior; Computer Use acceptance; record exactly what is verified and external auth limits; merge back original branch.

## Delivery evidence — 2026-11-03

- Implementation: `aacee13` (primary Gateway), `952a26e` / `b44eca5` (unknown inbound and bootstrap), `1999870` (active/recent/backlog scheduling), `736229c` (bounded restart-safe large known scopes), `07e54ee` (release readiness deadline), `dece14a` / `aba5e51` (truthful console read-scope copy). Independent task reviews and final whole-branch/scoped reviews approved after fixes.
- Final application verification: 1,980 Node tests passed, zero failed/skipped; typecheck passed. Native Go runtime/reader/sender/login suites and four Linux amd64 artifacts built successfully. Large-scope regression exercises 5,002 known peers through the Unix agent, actual attempted-peer progress, failure without false freshness, restart and forged scope rejection.
- Runtime manifest: `1cdb8f21747ff046e647fd271a976f12be60629e8aa9afba2ed7159a16dcd86c`. Installed at `/opt/xhs-mcp/releases/1cdb8f21747ff046e647fd271a976f12be60629e8aa9afba2ed7159a16dcd86c`. All seven active MCP executable hashes verified; application, DM agent and login agent active with zero automatic restarts. Database migration29 applied, none pending.
- Coordinated release built frontend/application, backed up SQLite and activated the matching app/runtime set. Rollback: `/opt/xhs-operator/rollback.o8MfokcQ`. The old release watchdog allowed3s for an8s readiness probe; after activation its exact verified shell PID was stopped before a false failure could stop healthy services. Manual completion verified `/readyz` HTTP200 using12s, all service states and live binary hashes. Commit07e54ee corrects both release probe deadlines to12s, independently reviewed and copied to installed release. Follow-up console files were copied after review and application restarted; health/readiness verified again.
- Actual installed `createLlmProvider(loadConfig(process.env).llm_env)` uses existing `AI_GATEWAY_API_KEY`: provider `vercel`, model `openai/gpt-4.1-mini`. Synthetic text (`OK`) and strict JSON (`connected:true`) both passed on the server. No customer text or secrets were printed/sent by these smoke tests. Primary `/readyz` LLM status is AVAILABLE; the prior missing main-Gateway integration is fixed.
- Computer Use: production account details, capabilities and read history opened. Final page says next read after login will inspect conversation lists and attempt new-customer discovery; it reports no successful read yet and requires re-login. Existing captured test WeChat remains in the contact results. Screenshot outside git: `/tmp/xhs-gateway-inbox-evidence/accounts.jpg`.
- No new customer messages sent during deployment. Both active XHS accounts remain `requires_auth`; positive live stranger discovery/reply/contact acquisition is not verified. Discovery is partial and includes unknown peers exposed in observed browser conversation lists; a separate hidden stranger folder and complete pagination coverage remain unverified. Numeric platform times use conservative epoch validation; absent/untrusted first-read time uses a historical baseline. Finite browser read capacity is not an unlimited throughput guarantee.

### Recorded implementation rulings
- Execute without another plan approval pause because the user explicitly authorized implementation, testing and deployment.
- Unknown-age first history retains contact/refusal facts but cannot activate automatic replies. Valid observed platform timestamps allow a genuinely recent first inbound to use the existing cutover; unknown later arrivals require a prior complete-read lower bound after cutover.
- Historical imported conversations are not automatically active priority. Reserve active/recent/backlog reads, use message-change evidence rather than unrelated status updates, and admit new candidates when the bounded discovery cache is full.
- Large known scopes use durable account/sender-bound scheduling progress based on actual attempts, independently from freshness/ingestion checkpoints. Merely raising the old transport limit would postpone the same outage and was rejected.
- Nonblocking diagnostic wording for Gateway HTTP200 API-error responses remains generic but correctly fails and suppresses upstream body content.
