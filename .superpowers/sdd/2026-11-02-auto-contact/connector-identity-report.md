# Connector identity reliability implementation

Base: `8a5686c`. Scope: connector identity adapter, adapter application, focused tests and adapter documentation. Root-owned design review and unrelated untracked files were preserved.

## Change and evidence

`get_my_identity` now prefers the fresh browser's explore-page `window.__INITIAL_STATE__.user.userInfo`, using the existing upstream `xiaohongshu/login.go CurrentUser` field contract (`nickname`, `userId` / `user_id`, `guest`). Plain, `value`, and `_value` state are supported; the latter wrappers are already present in upstream profile parsing. No new speculative hydration stores are read.

A valid 24-character own UID must match the unique signed-in sidebar link, and the actual browser origin must match the configured allowlisted HTTPS site. The sidebar selector is grounded in upstream login (`.main-container .user .link-wrapper .channel`) and navigation (`div.main-container li.user.side-bar-component a.link-wrapper span.channel`). It excludes arbitrary feed author anchors, including authors named 我. Nickname is mandatory. Returned `userId` is the verified root UID; basic profile fields come only from this matching user state.

Guest flags and conflicting supplied IDs reject immediately, including during fallback. Missing current-user state waits at most 40 × 200ms before the own-profile fallback; fallback remains at most 60 × 200ms, under the existing 35-second operation deadline. Fallback rechecks exact own profile URL, same actual origin and fresh sidebar; plain/ref profile handling stays within the already supported shapes. No notes dependency, cached public identity, cookie UID extraction, session copying, login bypass, or sending was added.

## Verification

- `npm run typecheck`: passed.
- `node --test test/unit/providers/identity-basic.test.ts test/unit/providers/rednote-login.test.ts`: 6 passed, 0 failed. Covers current user plain/Vue refs, both actual sites, matching root UID and nickname, guest/conflicting/missing identity, foreign origin, arbitrary/feed-only links and exact URL fallback.
- Regression red check: ran new parser tests with baseline `8a5686c` identity source in `/tmp/identity-regression-baseline-b1z8ir1t`; exit 1 as expected. Log: `result.txt` in that directory.
- Isolated trusted source copy: `/var/folders/fp/bd4n46r90fs5qzwb14vwn7m00000gn/T/xhs-identity-fix-i17rrkc6/source`. `/tmp/xhs-dm-build-source` was only copied, never patched.
- `python3 tools/rednote-compat/apply.py <isolated-source> --dual`: passed; adapter now installs `identity_test.go` too.
- In isolated source: `go test . -run 'TestIdentity|TestDual' -count=1`: passed. Six identity flow tests cover origin/UID rejection, delayed current hydration without profile navigation, bounded profile fallback, conflict rejection without fallback, bounded failure/cancellation, and disappearing navigation; existing dual guard tests also passed.
- In isolated source: `go test ./xiaohongshu -run TestSiteURLIsolation -count=1`: passed.
- In isolated source: `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o ../xiaohongshu-mcp-identity-linux-amd64 .`: passed.
- `git diff --check`: passed.

## Artifact

Path: `/var/folders/fp/bd4n46r90fs5qzwb14vwn7m00000gn/T/xhs-identity-fix-i17rrkc6/xiaohongshu-mcp-identity-linux-amd64`

SHA-256: `3124d25be02e2bfb67f911dfb8a6daeda694fb34a2b412611afb38dce457515c`

`file`: ELF 64-bit x86-64, statically linked. Built using Go 1.27.1 darwin/arm64 targeting Linux amd64.

## Limits and handoff

No production, SSH, computer-use, cookie/session access, or send was performed. Unit fixtures establish parser/flow behavior, not production availability. Parent owns independent review, unique selected-slot binary deployment and repeated authenticated live identity/capability acceptance, followed by the user's real-message workflow acceptance. Sidebar markup and current-user state availability on the actual selected account must be checked live; site DOM changes fail closed. Other account processes/binaries must remain untouched.

## Follow-up: production acceptance still failing

Parent reported that the exact artifact above was deployed to selected slot3, but app capabilities at 22:59:27 still returned `account basic identity unavailable`. The first implementation therefore does **not** establish production resolution. No speculative parser extensions were made in response.

Prepared read-only diagnostic source: `tools/rednote-compat/diagnose-identity/main.go`. Parent must inspect before executing in the existing selected instance environment. Requires explicit `COOKIES_PATH` and `--expected-uid <independently-verified-24-hex-own-UID>`. It uses the same browser factory, existing fingerprint seed and proxy. It refuses missing seed rather than generating or saving one. No cookie/session save, outbound message, DOM interaction, screenshot or HTML dump is performed.

The helper samples explore at 2/8 seconds, then navigates only the exact own-sidebar path matching the independently supplied UID and samples profile at 2/8 seconds. Only allowlisted origins, sanitized URL paths without queries, sidebar counts, bounded key shapes for userInfo/userPageData/basicInfo plain/value/_value, and selected UID/nickname/guest primitives are emitted. Library logs and raw error/panic text are suppressed.

Diagnostic artifact: `/var/folders/fp/bd4n46r90fs5qzwb14vwn7m00000gn/T/xhs-identity-fix-i17rrkc6/diagnose-identity-linux-amd64`

SHA-256: `f51a56b0755f3f88b2d12b76f7f448472a2cedeb9c28cf2fa1d7db63f9f33005`

Build in the same isolated source (source copied into `cmd/diagnose-identity/main.go`): `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o ../diagnose-identity-linux-amd64 ./cmd/diagnose-identity` passed. `node --test test/unit/providers/identity-diagnostic.test.ts`: 2 passed, verifying selected fields and exclusion of token/query/unrelated values and foreign-origin refusal. Actual production shape evidence is pending from parent.
