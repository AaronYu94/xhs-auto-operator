# Bounded renewal verification retry — validation

Status: candidate longevity observation in progress; production activation pending.

## Change and boundaries

Commit `5044107` retries a fresh identity page once only when a typed, trusted same-site projection confirms an incomplete home/feed page after 40 empty own-link reads. Both attempts share the existing 35-second deadline and account lease. A failed, ambiguous, mismatched, canceled or late result cannot publish. Ordinary login verification remains single-attempt. First-tab cleanup must finish before retry; the helper cleanup reserve remains 51 seconds.

## Local and artifact evidence

- Baseline isolated Chromium reproduction failed as expected for the observed incomplete Rednote page; candidate tests passed for delayed same-account recovery and wrong-account second-page rejection. The snapshot remained unchanged at the start of retry and ownership remained held until browser cleanup.
- Focused browser/sessionidentity Go suites and TypeScript typecheck passed. Frozen build's Go suites and both DM helper suites passed; the frozen Chromium regression passed again (20.168s).
- Application suite: 1,991 passed, zero failures/skips (43.541s).
- Pinned upstream archive prefix `3935492`, SHA256 `1aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2`, with the tracked dual-site patch and runtime overlay.
- Four-artifact source manifest: `7f9c6e8b92ed157ddbaf0aebc8b0a5e3f367062ea7ad02733ea0e28d8e007d45`.
- Independent task and whole-runtime reviews found no runtime defect. Review caught an ignored endpoint override in the staging observer. The corrected observer was re-reviewed and passed seven isolated harness regressions, including a conflicting production-route fixture. The preflight samples were excluded and the entire timed observation restarted.

## Live observation design

Only the user-authorized 地蛋儿 Rednote test account is exercised, through identity and own-profile reads. No messages, posts, login scan or account/site reassignment. A temporary root-owned `xhs-mcp@renewaltest` unit runs as `xhsmcp`, with the same private account directory/operation lock, existing hardening and undelegated control-group cleanup. It listens only on loopback port18166; unauthenticated MCP returned401. Original production routing remains unchanged.

The observer pins a candidate-only nested MCP configuration, verifies resolved routing, rejects every other HTTP target and all redirects, and records each actual candidate dispatch. It checks database account binding before/after each read; requires same UID/site, a stable saved seed and positive login evidence. Cookie values remain only in memory; reports contain changed names and booleans, never credentials, seed values or credential hashes.

The gate requires 13 identity samples five minutes apart, seven profile reads ten minutes apart, at least 60 monotonic minutes, no incomplete result, and a separate journal review for renewal/cleanup failures and server restarts. The timed run started `2026-11-03T23:12:15Z`.

## Interrupted first observation

The first timed run stopped at30.08minutes on one `UNAVAILABLE` identity request (5004ms). Candidate logs show it failed to acquire the shared account lease and launched no browser for that call. Productionrednote1 began its own read at23:42:11Z, saved a verified snapshot at23:42:17Z and completed at23:42:24Z; the candidate waited23:42:15–20Z. The operation lease was absent afterward. A fresh profile at23:43:47Z succeeded with the same UID, seed and7notes. This is concurrent read contention, not evidence of logout or failed renewal. The interrupted JSONL is preserved separately and is not counted as a passed60minrun.

The observer will defer only when it can positively establish a live production owner under the expected cgroup, with a bounded wait and one contention retry. Stale/unknown ownership, authentication/identity errors and other failures remain terminal. A complete new60minrun is required.

## Remaining gates

- Finish 60-minute candidate run and journal inspection.
- Stop candidate and verify process containment/ownership cleanup.
- Merge authorized original branch, verify merged result, deploy matching full artifacts.
- Verify live hashes/services, fresh identity/profile reads and Computer Use account display.

## Limits

This is a bounded, low-frequency Rednote test. It cannot establish mainland Xiaohongshu session stability, indefinite login, or primary-token renewal unless such rotation is actually observed. A synthetic retry regression and a live observation are separate evidence; a clean live run does not imply the retry path naturally occurred.
