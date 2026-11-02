# Task 1 — discovery readiness routing

Implemented the local P0 discovery routing repair. Unscoped queries evaluate only the dealer's active, nonremoved configured accounts, first discovery-duty preferences, then the existing fleet order. Each live account receives a fresh auth status/identity check before search capabilities. A logged-out, refused or throwing account advances to the next candidate. Search, separate note/comment reads and combined reads retain the selected account. Configured fleet exhaustion cannot fall back to research; the persisted unavailable reason lists candidate failures and directs account connection/login repair. Explicit Worker scope stays pinned, including unavailable, absent or foreign accounts. Legacy no-configured-account research and simulation/fake-provider capability behavior remain supported.

Verification:
- `node --test test/unit/discovery/*.test.ts` — 48 passed, 0 failed.
- `npm run typecheck` — exit 0.
- New routing cases cover stale preferred login vs healthy local account (research unavailable), duty preference, all-candidate failure, Worker pinning, foreign Worker exclusion, disabled/removed/foreign fleet exclusion, auth and capability exceptions, separate reads and combined reads.

Per-query fresh probes intentionally favor correctness over reusing potentially stale batch readiness. Candidate calls are sequential and bounded by the eligible dealer fleet. No production access, browser operations, messages or transport changes were performed. Existing send guards are untouched. Real DM send/inbound acceptance remains blocked by the evidence prerequisites in `.superpowers/delivery-channel-audit.md`; this repair does not establish real messaging capability. Root independent review and release gates remain open.
