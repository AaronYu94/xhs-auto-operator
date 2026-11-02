# Layered Dealer Brain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Brand/store knowledge and persistent multi-turn customer context produce grounded drafts or actionable human handoffs.
**Architecture:** Extend existing dealer_knowledge and fact-reference validation with a versioned scoped library; persist conversation memory in SQLite; integrate retrieval and explicit handoff controls into existing sales flow and console.
**Tech Stack:** Node >=24, TypeScript, SQLite, existing server-rendered console; no new runtime dependency.
**Spec:** docs/superpowers/specs/2026-11-02-layered-brain.md

## Global Constraints
- No invented production facts or automatic outbound messages.
- Brand knowledge shared only within same group and carried brand; store knowledge private to dealer.
- Price, stock and scheduling stay structured; document text cannot establish live availability.
- Draft/expired/archived and conflicting evidence cannot authorize an answer or send.
- Use existing Chinese console, tokens, audit, ctx.clock and synchronous transactions.
- Acceptance fixtures are local simulation only; no real customer messages or production demo data.

## Review Focus
- Wrong tenant/brand/model-year/trim must never leak through retrieval or a forged FactRef.
- Edits, archive and expiry between draft and send must invalidate stale evidence.
- New inbound changes current model while an old draft remains; old draft must not send.
- One answered question must not erase another unresolved question; contact capture does not end conversation.
- UI publish/handoff actions must persist, validate scope/version and audit rather than local success only.

### Task 1: Versioned brand and store knowledge library
**Files:** create src/skills/operations/dealer-brain/library.ts; modify dealer-brain/index.ts, queries.ts, verify.ts, SKILL.md, core/types.ts and db/schema.ts only if schema fields needed; tests test/unit/brain/knowledge-library.test.ts; update ARCHITECTURE.md.
**Interfaces:** Export from dealer-brain/index.ts `saveKnowledgeDocument(ctx,dealerId,input,actor): KnowledgeDocument`, `publishKnowledgeDocument(ctx,dealerId,id,actor): KnowledgeDocument`, `archiveKnowledgeDocument(ctx,dealerId,id,actor): KnowledgeDocument`, `listKnowledgeDocuments(ctx,dealerId): KnowledgeDocument[]`, `retrieveKnowledge(ctx,dealerId,query): KnowledgeRetrieval` plus exported input/types. Query has text, optional brand/model/model_year/trim/region/topic. Retrieval has status ('answered'|'missing'|'conflict'|'clarify'), text, facts:FactRef[], documents:KnowledgeDocument[], missing:string[], conflicts:string[]. KnowledgeDocument exposes id, document_id, version, scope ('brand'|'store'), brand, model,model_year,trim,region,topic,title,content,source,source_locator,valid_from,valid_until,status ('draft'|'published'|'archived'), reviewed_by,reviewed_at. Save creates immutable draft revisions with optimistic expected_version for edits; publishing supersedes previous published version. Can encode metadata in existing data.library while keeping each revision a dealer_knowledge row with unique key and kind:knowledge refs. Return all accessible revisions for history. Legacy rows remain behavior-compatible, but all managed library rows must respect publication/scope in getKnowledge and verifyClaims.
- [x] Write tests for brand inheritance, foreign tenant/store/brand denial, model-year/trim clarification, expiry, publication/version transitions, optimistic edit conflict, source preservation, conflicting same-topic facts, authority rules and stale/forged refs.
- [x] Run tests red; implement API and deterministic relevance ranking using title/topic/body, retain source passages. Do not match unrelated docs merely on stop words; do not infer semantic equivalence of contradictory sources. Store operational topics and brand official topics explicitly classified.
- [x] Run focused brain tests and typecheck; document exact APIs and commit.

### Task 2: Durable conversation memory and grounded multi-question drafting
**Files:** create src/skills/sales/conversation/memory.ts; modify conversation/index.ts,nlu.ts,SKILL.md, core/types.ts/db/schema.ts as needed; tests test/unit/conversation/memory.test.ts and integration coverage; update ARCHITECTURE.md.
**Interfaces:** Consume Task1 retrieveKnowledge. Export `getConversationMemory(ctx,conversationId)` and `resolveConversationHandoff(ctx,conversationId,actor,note)`, `reopenConversationHandoff(ctx,conversationId,actor,note)` plus types from conversation/index.ts. Memory includes current context, historical changes, outstanding/answered questions, source message IDs and handoff summary/status; persist through restart. Optional additive Conversation fields or dedicated table permitted. Export memory view suitable for UI, with explicit status and timestamps. Retrieval result persists on the draft so UI and approval can inspect it. Existing APIs remain compatible.
- [x] Write real multi-message tests: model G6→G9 clears stale trim/year; pronoun question uses current model; corrected/no-home-charger constraint; multiple questions preserve open ones; contact then question still handled; two account conversations isolated; missing/conflicting evidence gives actionable handoff; duplicate/replayed older message cannot regress current state.
- [x] Implement memory update in inbound transaction, grounded drafting through structured facts+Task1 retrieval, per-question missing/clarify/conflict outcomes and human handoff summary. Keep no-auto-send policy. Handle unknown follow-up explicitly instead of silent null/fabrication. Reject stale pending reply after later inbound or changed/expired knowledge. Human resolution audit does not fabricate answers or unblock stale drafts.
- [x] Run focused conversation/recovery/provider-independent integration tests and typecheck; document contracts and commit.

### Task 3: Knowledge management and conversation context console
**Files:** create src/server/pages/knowledge.ts and src/server/api/knowledge.ts plus dedicated assets module if needed; register in existing routing/assets; modify setup link, conversations display; tests test/unit/server/knowledge-page.test.ts and API integration; local acceptance fixture script.
**Interfaces:** Use Task1/2 exports only; no duplicate retrieval/business logic. Page /knowledge?dealer=...; routes /api/dealers/:id/knowledge-library for GET/POST, /:knowledgeId/publish and /archive POST, /search POST; conversation handoff resolution route follows existing sales routing. Existing server auth/CSRF and dealer validation required. Build a local simulation fixture via real library and inbound APIs, no production mutation.
- [x] Read CLAUDE.md, docs/UI_DESIGN.md and impeccable skill. Implement Settings entry; brand/store accessible documents, sources/version/status/applicability, editor supporting UTF-8 plain text/Markdown import or paste, explicit publication/archive, history and query preview. Clarification/conflict/missing states must be distinguishable.
- [x] Add conversation context, open questions and handoff panel with linked evidence and audited human resolution. No unsupported buttons or technical internals in normal flow.
- [x] Test routes persistence/scope/validation and HTML escaping, draft/expired/foreign exclusion, reviewer status and handoff actions; run typecheck, commit.

### Task 4: Integration and Computer Use acceptance
**Files:** docs/design-review/layered-brain-2026-11-02.md and regression fixes identified by review.
- [x] Run npm test, npm run build, migration replay/integrity, independent whole-branch review; fix blockers with focused regression tests.
- [x] Run local simulation server; Computer Use create/publish/search brand/store knowledge, conflict/expiry/clarification preview, inspect multi-turn changes and unresolved handoff, resolve handoff and verify persistence after reload. Save screenshots.
- [x] Record tested behavior, evidence and limitations; do not claim vector/hybrid semantic retrieval or live production rollout absent evidence.
