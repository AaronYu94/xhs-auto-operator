# Identity-first binding verification

## Scope

New bindings use a lightweight authenticated own-identity read before ownership confirmation and again at confirmation. Concurrent identity requests coalesce. Empty-cookie sessions skip the redundant initial status page; fixed QR/post-login sleeps are removed in favor of observed readiness. No automatic sends, publishing, scheduler changes, account deletion or cookie-domain translation.

Binding commits and queues a durable readonly profile job atomically. Notes load afterward with identity/endpoint guards, three-attempt bounded retries, restart recovery and independent user-visible status. A completed binding stays completed if notes fail. Zero-note identities are supported without taking identity from a note author.

## Verification before deployment

- `npm run build`: typecheck, 1,432 unit tests, build diagnostic passed.
- `npm run test:integration`: 119 passed; `npm run test:e2e`: 6 passed.
- Go adapter/helper `go test ./...`: passed.
- Final polling-copy adjustment: focused onboarding UI suite passed.
- Independent review: no remaining blockers; 19 focused tests independently passed.
- Computer use, local fixture using production onboarding script/styles: redirect stays on the same attempt, identity/owner confirmation, binding success before notes, then “笔记已同步 · 7 篇”. Fixture deliberately labelled as simulated; no production account created by this UI test.
- Real saved-session backend read in an isolated process verified 地蛋儿, UID `5a5ad21f4eacab4fe4b19852`, Rednote ID `186700960`. Original slot1 cookie bytes were preserved. Baseline: status 8.30 s + full profile 18.28 s = 26.58 s. New identity-only read: 9.10 s; separate full profile: 19.10 s / 7 own notes. This is one comparative sample, not a whole-login latency guarantee.
- First real run exposed hydrated plain-object state; fixed and regression-tested alongside Vue ref state. Clean release retested successfully. Diagnostic build is excluded from release.
- New helper fresh-cookie isolated QR smoke: process started 03:35:12 CST, QR_READY at 03:35:15; no phone authorization performed this round. Prior same-session phone-redirect flow was verified separately (see session-continuation report).

## Release artifacts

- MCP SHA256: `46d88cb0888a591cb96514e9215915e3d33369b74ec7682bc6a6b3dd45e878bb`
- Helper SHA256: `89f1ab8085af6dc57a7108acb6032ea0de7cf4b0d18e06a07a0622dc98d9f406`
- Migration 15 only adds `account_profile_sync`; existing accounts are not queued or rewritten.
- Bound slot1/2/3 processes must remain running. Only idle unbound slot4/5/rednote1 reader processes are restarted. App/helper services restart after confirming no active workflows or onboarding attempts.

Deployment verification is recorded below after completion.

## Deployment

Deployed to yuke-ai.com after the above checks. Backup: `/var/lib/xhs-operator/backups/fast-binding-20261031T193627Z` (database, replaced source and previous binaries).

All 10 deployed source hashes match the release manifest. Services are active; public HTTPS login responds 200. Post-restart account rows hash-identical, all original table counts unchanged except schema migrations 14→15, background queue empty. Protected slot1/2/3 cookies and process start times unchanged.

Computer use on production: refreshed real account list (all three retained), opened Add Xiaohongshu, observed preparation→scan with actual QR and five-stage progress, then closed/cancelled the test without phone authorization or account creation. Production screenshot: `/tmp/steer-fast-login-production.png`. Local success/background completion screenshot: `/tmp/steer-fast-binding-verified.png`.
