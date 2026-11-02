# DM transport progress and acceptance — 2026-11-02

**Not accepted as an end-to-end messaging channel.** This batch implements infrastructure and fixes real recovery/serialization bugs. It does not complete or activate the browser sender/reader.

## Implemented

- `dm_reader` opt-in process boundary: strict account-bound JSON, message evidence validation, output limit, hard deadline and child cleanup. Platform account IDs map back to internal account IDs before ingestion.
- Fresh login checks and one shared endpoint lane for reader, sender and existing MCP operations.
- Schema 23: account-scoped provider IDs and durable inbox checkpoints. A failed batch does not advance; five-minute replay overlap handles equal timestamps/modest delays. Each message's ingestion is transactional.
- Independent contact-field provenance survives replay. Older facts do not overwrite newer facts, while older previously absent WeChat can coexist with a newer phone. Polling never sends a reply.
- Sender process failures after launch remain uncertain; stdout alone can carry receipts; excessive output and child-held pipes cannot produce success or block the account indefinitely.
- Sender validates HTTPS Xiaohongshu profile origin/path and actual 24-character platform UID before navigation. A display number such as the designated test recipient's cannot be used as a UID.
- Reproducible build script tests and compiles all helper files against the supplied upstream checkout, without installation or activation.

## Not implemented / not verified

- Actual browser message acceptance receipt (`confirmSent` still returns false).
- Complete inbox history traversal/pagination (`tools/xhs-dm-read` is still probe only).
- Test recipient's verified profile UID.
- Real delivery to designated test number 186700960, actual reply ingestion and resulting contact badge.
- Arbitrarily late upstream messages outside five-minute overlap; historical partially processed legacy messages need investigation.

## Live blocker

The server has an authenticated account, but its existing MCP tools provide public interactions only, with no DM sender/inbox interface. The Computer Use browser is not authenticated; the user said they cannot log into that account locally. No verified live DOM/receipt/history evidence is available to implement reliable selectors and success semantics. No account cookies were copied, no external messaging service was used, and no live message was sent.

## Verification

- Sender recipient validation: red→green for display-number, foreign-host, non-HTTPS and wrong-path inputs.
- Sender process regressions: deadline, descendant-held pipe, output overflow, stderr receipt spoof and valid trusted stdout.
- Reader/provider regressions: strict protocol, wrong identity, malformed timestamps, failure exit, oversize/deadline, independent configuration, login expiry and lane serialization.
- Ingestion regressions: partial-write rollback, failed-batch replay, same-time overlap, cross-account IDs, peer/direction conflicts, legacy raw IDs, operator correction, stale versus independently missing contact fields.
- Build passed with schema 23 diagnostic. Go helper tests/build passed on macOS arm64 and cross-build Linux amd64 against upstream v2.5.0. Reader has no browser-runtime tests.
- First complete npm test run: 1767 passed, 0 failed. Final rerun after last contact-field regression recorded below.
- Independent task reviews passed after fixing account mapping, sender deadline and missing-field recovery.

No deployment, merge, production schema migration or transport activation was performed for this batch. Existing production behavior is unchanged.

Final gate: `npm test` **1768 passed / 0 failed**, `npm run typecheck` passed, `git diff --check` passed. Independent combined-branch review found no new blocking code findings. These results cover the implemented infrastructure only; live acceptance remains blocked as listed above.
