# Session continuation implementation plan

**Goal:** Follow the original browser across trusted Xiaohongshu/Rednote redirects; never automatically replace the attempt or QR because its site changed.
**Architecture:** Visible helper detects allowed origins and verifies identity in the same browser, saves original cookies plus an actual-site sidecar only on success. Agent exposes non-secret validated site metadata to the provider. A dual-site adapter reads the sidecar per browser operation; mainland retains its tools, Rednote is blocked from all but profile/status/logout. Existing bound-account processes remain untouched.
**Tech stack:** Go/Rod helper and adapter, TypeScript provider/operator/UI, node:test and Go tests.

- [x] Helper: explicit trusted-origin continuation, no redirect-to-new-attempt; fresh-page verification on actual site; atomic session/site save, cancellation.
- [x] Adapter: dual mode preserving mainland routes/tools and runtime denylist enforcement for Rednote; no origin/domain cookie rewriting.
- [x] Provider: validated actual-site metadata persisted by login agent; route profile/site and restrictions after restart; never trust browser-submitted site claims.
- [x] UI: same attempt ID and QR workflow across site change, show continuing session and actual site at identity confirmation; no automatic site restart.
- [x] Verification: helper/adapter unit + isolated browser redirect/cookie fixture, provider restart/error cases, UI no-second-POST test, full build and review.
- [x] Release only after gates pass. Preserve database and existing account processes; no sends or publishing. Distinguish platform phone-auth validation from synthetic tests.
