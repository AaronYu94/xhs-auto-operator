# Delivery readiness follow-up — 2026-11-02

**Partial product release; full messaging delivery remains open.** This report supersedes blanket completion claims. User confirmed no authoritative dealership vehicle data currently exists; no stock/prices/series were fabricated or imported into production.

## Delivered scope

| Item | Product change | Verification |
|---|---|---|
| Discovery readiness | Freshly verify configured active same-dealer candidates in duty/stable order; use first search-capable account. Worker tasks stay pinned; all-failed dealer candidates never widen into research. | 48 discovery tests; independent scoped and final reviews. Real read-only provider search 浙江 问界M7 on existing healthy account returned3 results. |
| Content default | First entry selects first active account; remember selection per dealer/browser, including explicit all accounts. Query wins; invalid/removed memory falls back; archived explicit scopes still work. | 15 focused tests; Computer Use changed selection, reentered via sidebar and verified persistence; explicitall preserved account_id= through weekview; mobile/desktop checked. |
| Vehicle series | Optional human-entered series, max40, null/blank clears, omitted import preserves; schema22; create/edit/import/export/filter/group/detail-return connected. Operating-brand validation before either import branch. | 70 focused tests; migration old-data preservation; local UI saved fictional i3 series and filtered1 configuration with unchangedprice/stock; desktop/mobile checked. |

Product commits b664c6b,3251646,cb2dd61,3625ba1; final cross-cutting tests/docs02f83b0. First broad run1745/1747 exposed2 obsolete worker-test expectations; corrected meaningful readiness fixture and migration14 replay assertion. Fresh npm test1747/1747; npm run build and npm run build:frontend passed. Independent final review approves T1–T3 only.

## Open delivery blockers

- Real DM receipt: bundled confirmSent deliberately returnsfalse; no verified remote acceptance/history protocol. No actual send performed or helperenabled.
- Inbound sync: current reader is probe-only; provider returns unavailable. Contact extraction already works on messages entering the system, but automatic XHS reply ingestion is not delivered.
- Batch sending: remains dependent on reliable single-message transport, with per-account serialization/guard/reconciliation obligations. Batch approval is already available; it is not batchsend.
- Controlled test recipient/text: requested; user asked what it meant, explanation supplied. No recipient/text authorization received.
- 小贺账号 requires owner login; healthy 小鹏汽车-77 was freshly probed and used for read-only public search. Global readiness research auth failure is not all-accountsearchfailure.
- Actual vehiclecatalog requires authoritative store data; user confirms none available, so empty productioncatalog is expected. Management and import capability delivered.

## Evidence

Simulation-only pictures: [singleaccount mobile](think-aloud-evidence/delivery/calendar-mobile.png), [series desktop](think-aloud-evidence/delivery/series-desktop.png), [series mobile](think-aloud-evidence/delivery/series-mobile.png).

## Release evidence

Product02f83b023942d3fd74c654081522e6faddff77fa deployed2026-11-02 18:25UTC. Server frontend/build gates passed,646 source hashes verified. Migration22 rehearsed on a consistent production backup; quick_check and foreign_key_check passed. Readiness ready/live/schema22/no pending migrations. Services active.

Backup `/var/lib/xhs-operator/backups/pre-02f83b0-20261102-182549.db`; rollback code `/opt/xhs-operator/rollback/pre-02f83b0-20261102-182549`.

Post-release Computer Use: content opens with a single real account selected, view/week links preserve it; vehiclepage exposes seriesfilter and optionalseries creationfield while actualcatalog remains0 and materials15models/17years. No real messages or vehicle records created. Documentation commits follow runtimecommit; fast-forward integration into original codex/workers-v1 preserves unrelateduntrackedfiles.

