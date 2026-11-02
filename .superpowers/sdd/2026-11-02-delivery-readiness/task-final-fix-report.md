# Final review corrections

Addressed the scoped corrections from final-review.md without runtime changes:
- Nonworker routing fixture explicitly makes search capability AVAILABLE and returns empty successful search results. Assertions now verify all capability probes remain on the expected preferred/configured/research identity, all search runs succeed, and no block is returned. Removing configured endpoints in order continues to prove preferred selection, remaining configured selection, and legacy research fallback.
- Migration-14 replay test asserts that migration 14 exists rather than coupling to the latest migration version. Replay/idempotence and preservation assertions remain intact.
- ARCHITECTURE no longer contradicts the optional-series contract. UI_DESIGN documents explicit series grouping/filtering, nullable/blank/unclassified behavior, 40-character limit, migration 22, import preservation/clearing, and no guessed stock/price/identity facts.

Verification: `node --test test/unit/operator/workers.test.ts test/unit/discovery/*.test.ts test/unit/vehicle-brain/*.test.ts test/unit/server/vehicles-page.test.ts test/unit/server/vehicle-lineup.test.ts` passed 108 tests, 0 failures. `npm run typecheck` passed. Scoped `git diff --check` passed. Full release/build/deployment gates and root-owned ledger/plan reconciliation remain with root. No production, browser, sends or nested agents were used.
