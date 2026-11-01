# Session continuation validation — deployed after real-session verification

Implementation retains the same helper browser/attempt on allowlisted HTTPS site redirects. Actual-site metadata is persisted after a fresh-page identity-navigation check. The provider reads the agent's non-secret site marker after restart. The dual adapter checks Rednote restrictions on each MCP/REST request; mainland capabilities remain available. Existing account instances require no change.

Passed:
- `npm run build`: 1,422 tests, typecheck, in-memory doctor.
- Go helper origin/opt-in/site isolation tests; adapter URL/policy tests; MCP handler rejection and REST write rejection tests.
- Linux helper and dual MCP release builds.
- Independent reviewer reran 58 tests and found no remaining scoped blockers after explicit-origin verification fix.
- Computer-use simulated redirect reached the same attempt's Rednote identity form. UI regression asserts exactly one creation POST across redirect.

Real-session deployment gate passed on 2026-10-31: one QR, same helper/browser, trusted redirect, verified Rednote session. Restarted isolated reader independently read the same own-profile identity and seven notes.

Isolated real-login staging (production untouched):
- `/opt/xhs-mcp/continuation-test/{helper,mcp}`; hashes 4b69d92eba6b87874c56d8f26942331358d2ea2c308c9e9fc6c7fedf60616d52 / dc077da90c7c2458b19cd83764e60f1f98218031140603ebfeaa3f69346e890b.
- State `/var/lib/xhs-mcp/continuation-test`; units `steer-continuation-reader` (loopback18067), `steer-continuation-login` (600s deadline).
- Local live QR view http://127.0.0.1:4198, Node process `/tmp/continuation-test-server.mjs`; SSH status reader `/tmp/continuation-test-status.py` only exposes QR and progress, never cookies.
- No production account rows created/updated; no messages or publishing invoked.

After phone authorization, inspect helper completion and actual site. Read status/own profile via isolated port18067, restarting ONLY the test reader to prove disk-session reuse. Compare identity and ensure no second login window/request. Only then prepare production rollout with DB/source/binary backups and enable continuation exclusively on dual-adapter-backed unbound slots. Preserve bound slots2/3 and all original data.

Live isolated QR is ready; user phone authorization requested via the `会话接续 · 隔离验收` page, not production. Screenshot `/tmp/steer-continuation-isolated-qr.png`. After helper success, `/tmp/verify-continuation-profile.py` on the server performs only status and own-profile GETs with the existing token (never prints it) and saves private verification results in the test directory. Restart only `steer-continuation-reader` before invoking it for the disk-session reuse check. Production has not been updated.


## Real verification and release

User confirmed the isolated phone authorization. The helper logged exactly one QR_READY, then LOGIN_CONTINUE and LOGIN_OK. Saved site: rednote. After restarting only the isolated reader, status returned 地蛋儿, user ID 5a5ad21f4eacab4fe4b19852. Own profile returned redId186700960 and7 notes; every note author matched that user ID. Original cookies were not domain-rewritten.

Deployed the exact tested helper/dual-reader hashes and six TS files. Backup `/var/lib/xhs-operator/backups/continuation-20261031T190258Z`. Only unbound slot1/4/5 and rednote1 got the dual adapter + continuation opt-in. Bound slot2 and slot3 processes were not restarted. App/login-agent/readers all active; source and binary hashes match. Exact full rows of6 accounts,38 posts,15 leads unchanged from pre-release backup. No sends or publishing.

Final checks: the deployed TypeScript provider, instantiated against the isolated real saved session with a fresh agent-site metadata directory, returned verified=true, nickname地蛋儿, red_id186700960, siteRednote,7 notes. Formal console reloaded successfully; production standard login generated a real QR using the new helper/dual adapter, then the smoke-test dialog was closed. Isolated reader stopped after verification. The real test session remains privately stored in its isolated directory, not bound automatically as a formal account.
