# Task 3 report — knowledge management and conversation context console

Implemented the knowledge management page, API adapters, current-context/grounding/handoff console,
and guarded local acceptance fixture. Task 1/2 business APIs own every write and retrieval rule.
No runtime dependency, production mutation, real provider call, automatic message send or scheduler
change. This report describes implementation and automated verification only; controller owns the
one design-detector pass, Computer Use acceptance and final review.

## Changed implementation

- `src/server/pages/knowledge.ts`: `/knowledge?dealer=...`, under Settings → 知识资料.
  Brand/store tabs, source/title/model search, latest-version status filter, real empty states,
  discoverable new-document flow, scoped detail and immutable full revision history.
  Details retain title, literal text/Markdown, source/location, logical revision number, scope,
  brand/model/year/trim/region, validity and named reviewer/time. Expired, not-yet-effective,
  archived and draft states have distinct words. Draft detail links the still-published older
  revision when applicable. Source URLs link only HTTP(S); other source locators remain text.
- Editor: paste literal text or explicitly import `.txt`, `.md`, `.markdown` UTF-8, at most
  300000 bytes / 100000 characters. Fatal UTF-8 decode and binary NUL checks reject invalid input
  before replacing the existing body. Source locator defaults to the imported filename, other
  metadata still requires operator input. Save always creates a draft revision. Edit sends
  document_id / expected_version; scope and brand remain immutable. Existing timestamp-valued
  validity remains intact instead of being silently reduced to a calendar day.
- Explicit `审核并发布此版本` and `归档此版本` each require a native confirmation and call the
  audited transition API, then reload persisted state. No optimistic success or publication on save.
- Query preview takes text and optional applicability fields/topic. It renders actual answered /
  missing / conflict / clarify retrieval outcomes with exact quotes and source revisions. Source
  cards show full retained literal text, scope and applicability. Live-price/stock/schedule requests
  explain that the relevant business records are needed. Preview uses safe DOM textContent.
- `src/server/api/knowledge.ts`, registered in app.ts: GET/POST
  `/api/dealers/:id/knowledge-library`, POST `/:knowledgeId/publish`, `/:knowledgeId/archive`,
  `/search`. Validation/body bounds and dealer existence precede Task 1 public calls. All existing
  session/CSRF rules apply. Reviewer identity comes from rc.actor; client identity fields are ignored.
- `src/server/pages/conversation-context.ts`: compact disclosure within existing conversation desk.
  Current brand/model/year/trim, corrected budget/charging/use and other stored slots; sourced
  before/after history and original-message anchors; all questions retained. Every status except
  answered remains outstanding, including ready/deferred. Chinese labels make ready explicitly
  unsent. Answered questions have their separate disclosure and confirmed-delivery label.
  Each question retains its original context, response, exact FactRefs and stored retrieval
  source/version/locator; historical evidence is labelled as historical and never claimed current.
- Handoff panel shows none/open/resolved, summary and named note/time. `记录已处理` / `重新跟进`
  require a nonblank note; POST `/api/conversations/:id/handoff/resolve?dealer=...` and `/reopen`
  verify both lead and account dealer ownership before Task 2's audited exports. Resolving does
  not change question outcomes or send messages. Closed conversations expose history only.
  Existing conversation GET adds memory from the public Task 2 getter.
- Shared asset registration includes knowledge-assets.ts and its content hash. New CSS uses the
  established neutral workspace, existing tokens, semantic warnings and native controls; mobile
  stacks the register/detail and constrains long lists/context. No whole-app visual redesign.
- ARCHITECTURE.md and docs/UI_DESIGN.md document the additive HTTP/presentation contract.

## Local fixture and reproducible start

The designated local acceptance database was seeded once:

```sh
APP_ENV=development XHS_PROVIDER=simulation SCHEDULER_ENABLED=false \
  KNOWLEDGE_DEMO_FIXTURE=1 DATABASE_PATH=/tmp/xhs-layered-brain-acceptance.db \
  node scripts/knowledge-demo-fixture.ts
```

Output copied to `/tmp/xhs-knowledge-demo-ids.json`. Server is non-watch and controller must restart
it to load the changed routes/assets. Use the existing local server configuration, keeping:

```sh
APP_ENV=development XHS_PROVIDER=simulation SCHEDULER_ENABLED=false \
  DATABASE_PATH=/tmp/xhs-layered-brain-acceptance.db HOST=127.0.0.1 PORT=8097 \
  node src/cli.ts serve
```

No credentials are emitted by the fixture. It requires explicit opt-in, development/test env,
simulation provider and an absolute `/tmp` path; normalized paths and real parent/file paths are
checked to reject escaping or symlink targets. The exported seed helper also refuses a
non-simulation context. It refuses a repeated seed into an already-seeded DB; use a fresh local
DB to reset, rather than silently overwriting operator actions. It imports a separate labelled
`演示 · 知识与会话验收集团` using real importDealerBrain, save/publish document and inbound APIs.
G9 validity is relative to ctx.clock local day (-1 through +30 days); expired charging ends the
previous local day. All documents, stores, sources, accounts and customer names say 演示.

Stores:
- 西湖店 `dlr_6d5d3d14746f0b35` (XPENG)
- 滨江店 `dlr_c30837b2b2382091` (same-group XPENG)
- 异品牌店 `dlr_e1833ae9946b5e06` (same-group BMW)
- 外集团店 `dlr_f8e96982d418d30a` (different-group XPENG)

Acceptance URLs (prefix `http://127.0.0.1:8097`):
- `/setup?dealer=dlr_6d5d3d14746f0b35` → 知识资料 entry.
- `/knowledge?dealer=dlr_6d5d3d14746f0b35`
- `/knowledge?dealer=dlr_c30837b2b2382091` (shared brand; own store rules only).
- `/knowledge?dealer=dlr_6d5d3d14746f0b35&document=eb0120f8-033a-4b41-af77-132605e945b2`
  (published G9 warranty v2, archived v1 history).
- `/conversations/conv_0mvzq27c59303a43072?dealer=dlr_6d5d3d14746f0b35`
  (G6→G9 correction, year cleared, 20→30万元 budget, positive→negative charging, contact then
  more questions; answered/missing/deferred/ready/missing, exactly 4 outstanding).
- `/conversations/conv_0mvzq27dgd6760344fd?dealer=dlr_6d5d3d14746f0b35` (G6 warranty conflict).
- `/conversations/conv_0mvzq27dl17794b791b?dealer=dlr_6d5d3d14746f0b35` (G6 configuration/year clarify).
- `/conversations/conv_0mvzq27dp277ec4fe1b?dealer=dlr_6d5d3d14746f0b35` (G9 charging missing,
  with expired published text and unpublished draft excluded).

The fixture includes same-topic conflicting delivery policies and G6 warranty sources, another
store's private rule, another brand and another group. One local simulation-only manual-send
registration via the real business API establishes the delivered `answered` example. Inbound calls
and all other generated replies remain unsent; no provider send is invoked.

## Suggested browser flows for controller acceptance

1. Open Settings and follow 知识资料. Switch brand/store; view G9 v2 then v1 history and its
   archived state. Confirm private Binjiang/foreign group/BMW sources do not appear for West Lake.
2. New brand draft: fill source/locator/applicability, import an actual UTF-8 Markdown file or
   paste body. Save, observe unreviewed draft, edit new version, then explicitly publish and
   inspect reviewer/history. Archive and check preview no longer cites it.
3. Preview `质保` + XPENG/G9/warranty → answered exact quote; `配置` + XPENG/G6/configuration
   without year → clarify; add 2026 → answer; `交付流程` + XPENG/delivery → conflict;
   `充电` + XPENG/G9/charging → missing. Questions about live prices/stock require business data.
4. Main conversation: open 当前需求与跟进; see G9, no stale year, 30万元, no home charging.
   Compare earlier before/after records. Open original-message links and quote/source versions.
   Verify ready/deferred remain in the four outstanding items while answered stays separate.
5. Record a human note with 记录已处理; reload retains named note/resolved status and unchanged
   outstanding questions. Use 重新跟进 and verify reopened state. Nothing is sent by either action.
6. Inspect conflict/clarify/missing conversation panels. Check desktop/mobile and dark theme;
   keyboard native disclosures/links/forms retain focus. Controller owns screenshots/detector.

## Verification and observed corrections

Fresh successful runs:
- `node --test test/unit/server/knowledge-page.test.ts test/integration/knowledge-console.test.ts`
  — **5 passed, 0 failed**.
- `node --test test/unit/server/conversations-page.test.ts test/unit/server/setup.test.ts test/unit/server/navigation-context.test.ts test/unit/server/no-internals.test.ts`
  — **38 passed, 0 failed**.
- `npm run typecheck` — passed (also typechecks the imported fixture script).
- `git diff --check` — passed.

New tests use actual HTTP sessions and CSRF guards, real skill persistence and SQLite restart. They
cover unreviewed drafts, named reviewer, optimistic stale edits, superseding publication/history,
archive, exact evidence, scope at both read and mutation boundaries, draft/expired/foreign/other-brand
exclusion, all four retrieval outcomes, note validation, scoped audited resolve/reopen, unchanged
question outcomes, zero sends and restart persistence. Unit coverage includes source/body/title
escaping, unsafe link protocols, handoff-note escaping, UTF-8 import/reject behavior, current/history
semantics and simulation fixture refusal. Existing console tests cover delivery/manual/unknown-send
presentation and prior navigation/suppression behavior. No broad suite was run.

During implementation, fixture validation rejected incorrect initial account/content-mix enum
values before import; they were corrected to schema-supported values. A test initially expected
`missing` in Binjiang although Binjiang owns its own legitimate store-policy document; the assertion
was corrected to check exact foreign-document exclusion. The delivery-policy phrase is conservatively
unknown in Task 2's existing topic router, so a separate G6 warranty conflict conversation is used to
exercise actual `conflict` memory while delivery conflicts remain available in query preview. A
legacy page test caught adding a new CSS class inside an exact message class contract; preserved
that class and attached source IDs without changing its existing shape. All cited runs above passed
after those corrections.

## Boundaries / review still owed

- No Computer Use, screenshot, detector or visual-finish approval is claimed by this worker.
- The UI presents Task 1's deterministic conservative retrieval and Task 2's actual stored question
  outcomes. It does not add semantic topic inference or claim unknown delivery questions become
  conflicts; direct preview can supply a selected topic.
- Existing console authentication gives operators access to all configured stores. This change
  preserves that model, validates requested dealer ownership and library scope, and does not invent
  per-user tenant roles.
- Scope/status filters act on each logical document's latest revision; history and existing active
  predecessor are available in detail. This is stated beside the register.
- Original source URLs are HTTP(S) only; local file/page locators remain literal text.
- Existing appointments/legacy needs disclosure is retained alongside the new durable-memory panel
  to preserve its existing appointment and delivery presentation contract.
