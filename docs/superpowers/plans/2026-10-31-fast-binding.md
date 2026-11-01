# Fast identity-first binding

Goal: avoid full profile/notes reads and repeated status browsers on the binding path. Preserve explicit confirmation and fresh same-account checks.

- Add readonly get_my_identity adapter tool: one browser, signed-in own-profile navigation ID plus basic profile, no notes dependency or stability sleeps.
- Add provider identity/profile reads; identity calls share in-flight work and retain legacy fallback. Use lightweight identity before and at confirmation.
- Skip helper's initial status browser/page when no saved cookies exist; replace fixed post-login sleep with explicit readiness checks.
- Persist queued background note sync with identity/endpoint snapshot, bounded retries, restart recovery, and user-visible state. Binding succeeds independently of note fetch.
- Display identity/read/bind/notes stages and pending/error states without misleading empty-note messages.
- Run focused races/identity/no-notes/failure/restart tests, full build, real isolated saved-session benchmarks and UI validation; only then deploy preserving accounts/data. No sends or publishing.
