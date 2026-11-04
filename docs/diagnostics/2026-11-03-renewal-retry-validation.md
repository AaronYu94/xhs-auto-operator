# Bounded renewal verification retry — validation

Status: delivered. Source6459236 (runtime changes through488ac43) deployed with Linux manifestd8da7dbb…. 2,012application tests/typecheck passed, independent integration review approved,60.66-minute Rednote gate passed, and final online QR/reopen plus identity/profile checks passed. 小贺 still requires its owner to scan; no fresh authenticated mainland session was claimed. Historical progress below is retained chronologically.

## Change and boundaries

Commit `5044107` retries a fresh identity page once only when a typed, trusted same-site projection confirms an incomplete home/feed page after 40 empty own-link reads. Both attempts share the existing 35-second deadline and account lease. A failed, ambiguous, mismatched, canceled or late result cannot publish. Ordinary login verification remains single-attempt. First-tab cleanup must finish before retry; the helper cleanup reserve remains 51 seconds.

## Local and artifact evidence

- Baseline isolated Chromium reproduction failed as expected for the observed incomplete Rednote page; candidate tests passed for delayed same-account recovery and wrong-account second-page rejection. The snapshot remained unchanged at the start of retry and ownership remained held until browser cleanup.
- Focused browser/sessionidentity Go suites and TypeScript typecheck passed. Frozen build's Go suites and both DM helper suites passed; the frozen Chromium regression passed again (20.168s).
- Application suite: 1,991 passed, zero failures/skips (43.541s).
- Pinned upstream archive prefix `3935492`, SHA256 `1aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2`, with the tracked dual-site patch and runtime overlay.
- Current Linux four-artifact manifest: `d5d3d7798f8153c9ac8eab3f157d2bcafbf5ab4f0f41e93240386a5cfb74a4be` (candidate through7fc3ad4, supersedes interrupted8f9… candidate).
- Independent task and whole-runtime reviews found no runtime defect. Review caught an ignored endpoint override in the staging observer. The corrected observer was re-reviewed and passed seven isolated harness regressions, including a conflicting production-route fixture. The preflight samples were excluded and the entire timed observation restarted.

## Live observation design

Only the user-authorized 地蛋儿 Rednote test account is exercised, through identity and own-profile reads. No messages, posts, login scan or account/site reassignment. A temporary root-owned `xhs-mcp@renewaltest` unit runs as `xhsmcp`, with the same private account directory/operation lock, existing hardening and undelegated control-group cleanup. It listens only on loopback port18166; unauthenticated MCP returned401. Original production routing remains unchanged.

The observer pins a candidate-only nested MCP configuration, verifies resolved routing, rejects every other HTTP target and all redirects, and records each actual candidate dispatch. It checks database account binding before/after each read; requires same UID/site, a stable saved seed and positive login evidence. Cookie values remain only in memory; reports contain changed names and booleans, never credentials, seed values or credential hashes.

The gate requires 13 identity samples five minutes apart, seven profile reads ten minutes apart, at least 60 monotonic minutes, no incomplete result, and a separate journal review for renewal/cleanup failures and server restarts. The timed run started `2026-11-03T23:12:15Z`.

## Interrupted first observation

The first timed run stopped at30.08minutes on one `UNAVAILABLE` identity request (5004ms). Candidate logs show it failed to acquire the shared account lease and launched no browser for that call. Productionrednote1 began its own read at23:42:11Z, saved a verified snapshot at23:42:17Z and completed at23:42:24Z; the candidate waited23:42:15–20Z. The operation lease was absent afterward. A fresh profile at23:43:47Z succeeded with the same UID, seed and7notes. This is concurrent read contention, not evidence of logout or failed renewal. The interrupted JSONL is preserved separately and is not counted as a passed60minrun.

The observer will defer only when it can positively establish a live production owner under the expected cgroup, with a bounded wait and one contention retry. Stale/unknown ownership, authentication/identity errors and other failures remain terminal. A complete new60minrun is required.

## Profile-read interruption and additional repair

A second run stopped at11.36minutes on a67.095s full-profile failure at2026-11-03T23:59:00Z. The preceding identity probe and independent close-time renewal succeeded; savedUID/site/seed remained correct. There was no renewal failure or panic log. A direct candidate profile read at2026-11-04T00:01:14Z succeeded in19.951s. The exact original error was not retained by the provider, so its cause cannot be asserted from elapsed time alone.

Isolated Chromium did prove a compatible independent defect: Rednote's home-page broad stability wait can consume the navigation deadline even with a verified own-profile link already present, because an unrelated image holds the page load. The baseline fixture timed out7.001s before requesting the profile document. Commit7ee82b9 moves that existing wait below the Rednote direct-navigation branch; mainland behavior and subsequent profile hydration/tab/identity guards are unchanged. The held-image case then passed1.381s; hydrated zero-note and invalid own-link cases also passed. This proves the defect and repair, not historical causation.

The new four-artifact build includes both repairs and all isolated browser suites. Independent task and integration reviews approved it. The old candidate was stopped with verified empty cgroup and idle lease before replacement. Server-side manifest verification and running executable hash matched; unauthorized access still returned401. A completely fresh60minrun began2026-11-04T00:07:53Z. Both earlier interrupted JSONLs remain preserved; no production activation occurred during either.

## Direct identity recovery and observed late-link race

A third run on7ee82b9 stopped at25.3min on an18.019s direct-identity unavailable response, while close-time verification saved the same bound session. Isolated Chromium reproduced this response-vs-close gap. Commit409def9 applies the existing typed bounded retry to verified bound identity reads, including omitted expectedUID anchored to the saved binding. Unbound/legacy/login paths stay single-attempt; identity and refresh logs are distinct.

The next candidate's safe MCP diagnostics captured the underlying late-link boundary at2026-11-04T00:51:10Z:40empty own-link samples, followed by a trusted interactive Rednote home projection with1valid own link and1unique UID,0foreign/invalid links and no login/challenge/error. The old loop waited200ms after its final read; hydration could occur in that gap, but the new valid link was never verified. Strict incomplete-page retry correctly rejected that mixed observation.

Commitd74f651 extends absent-link sampling to80samples (~16s), retains the40-sample current-state cutoff, and samples the terminal link plus an empty-link diagnostic atomically in one browser evaluation with no trailing wait. Valid terminal links still pass the existing UID/current/profile checks. The total35sdeadline,12sfallback sampling and51shelperreserve remain unchanged. No-link failure classification can take ~8s longer. Exact isolated Chromium red reproduced the40empty/late-one result; green9.057s verified and saved on the original evidence page. The frozen build's full browser suite147.748s and all Go/DM/profile/login suites passed. Independent task and whole-integration reviews approved the source and observer.

The final four-artifact manifest above is from /tmp/xhs-renewal-late-link-runtime. All five interrupted live runs are preserved as separate JSONLs. No incomplete run is a passed gate and no unavailable response is treated as proof of logout.

## Final candidate observation

Final server-side source/artifact verification and running executable hash matched manifest `8f9aa1ea13e9bd3868b36c528d50b62839ca2dc0353ca44a072cd4b1bd5a353e`; unauthenticated access returned401. The new full observation began `2026-11-04T01:45:58Z` and stopped at10.65min as recorded below. No production rollout occurred.

## Delivery gates

- Completed60.66-minute gate, journal inspection and temporary-service cleanup.
- Completed authorized fast-forward merge and merged-source verification:2,009tests passed,0failed/skipped/canceled; typecheck passed.
- Completed standard production release and running artifact/service checks.
- Completed login startup lane correction, regression tests, independent integration review, follow-up release and online QR/reopen acceptance. Deterministic tests establish read→login ordering; actual overlapping active-read timing was not forced during the final UI check.

## Limits

This is a bounded, low-frequency Rednote test. It cannot establish mainland Xiaohongshu session stability, indefinite login, or primary-token renewal unless such rotation is actually observed. A synthetic retry regression and a live observation are separate evidence; a clean live run does not imply the retry path naturally occurred.

## Additional sidebar interruption

The `8f9…` run stopped at10.65min on `2026-11-04T01:56:37Z`. Three identity probes succeeded; the second profile read returned the safe MCP category `sidebarNavigationFailed` after21.156s. Close-time verification nevertheless saved the sameUID/site/seed at01:56:37, with zero renewal failures, retries or service restarts. Evidence is `../superpowers/verification/2026-11-04-sidebar-interrupted.jsonl`. Candidate was stopped and its account lease confirmed idle; no rollout occurred.

Independent isolated Chromium diagnosis reproduced a10.056s missing-link error before a valid own link appeared at11.619s, a duplicate-read race losing a just-found link, and cancellation still taking10.039s despite an already expired900ms context. A blocked navigation produced the same outer error category, so the exact historical sidebar failure cause remains uncertain. Task6 will use a profile-only bounded16s/200ms cancellation-aware wait and carry the trusted href directly; mainland/login/ToExplore and final identity/hydration checks remain unchanged.

## Rebuilt sidebar candidate

Commit7fc3ad4 passed focused red/green Chrome fixtures, independent task and integration reviews. The fresh complete local build passed browser148.900s, profile58.335s and all other Go/DM/login suites. The matching Linux artifacts were built in an isolated server staging directory with official Go1.27.1 (archive SHA256 `63d339f0da5ab53635a56f2490a7984dfe12dfcff22ad749f63edaf590168445`), with no system toolchain install or production account environment. Server Go tests passed. This avoids a second slow artifact upload.

The upstream, prepared and overlay source maps exactly match the locally browser-tested build. The untracked embedded input `browser/browser_version.txt` also matches SHA256 `0393690332434cdd92967bb0f00787143c9c0091de48e87d239ae59419181d90`. All four binaries report Go1.27.1, linux/amd64 and CGO_ENABLED=0, and verify against their own server manifest above. Earlier macOS archive sidecar files were detected by comparison, removed from generated input only, and the full server build repeated into a clean output.

The stopped candidate had no PID/cgroup before replacement. Running executable hash matched after activation, unauthorized MCP returned401, and an entirely new60min observation began `2026-11-04T02:10:43Z`. Result pending.

## Completed timed gate and final QR repair

The final runtime observation completed2026-11-04T03:11:23Z:60.66minutes,13/13identity reads,7/7own-profile reads,31candidate-only HTTP dispatches,0blocked routes. One bounded deferral at40minutes waited for positively verified production ownership; no request failure was hidden. All20browser launches kept the saved fingerprint seed. There were0identity/renewal retry exhaustions,0renewal failures and0service restarts. Every sample verified the sameUID/site/login and saved session. Reports: `../superpowers/verification/2026-11-04-renewal-final.jsonl` and `2026-11-04-renewal-final-metrics.json`. Natural retry was not exercised; recovery is proven separately by isolated regressions.

User subsequently clarified that 小贺's QR never appeared. A fresh live attempt reproduced waiting_scan with no exported image; read-only DOM showed a complete128x128PNG QR beneath a visible expiry overlay with a `.status-desc.refresh` control. The helper was clicking the image rather than that control. Commits415c700/4bd49cb fix explicit refresh selection, visible-expiry handling, security-stage priority and stage-wide5s cooldown plus per-image attempt cap. Seven isolated Chromium cases pass; the final full local build passed core browser146.870s, profile60.813s, DM read20.031s and login helper11.134s.

Final Linux manifest: `d8da7dbb8145ea73c3286a211b9d7939c87bf853f99ec7427f6359f7d300068f`. It matches the locally tested upstream/prepared/overlay maps and embedded browser version. The MCP executable is byte-identical to the successfully observed d5d… runtime (`cmp` passed), so the actual tested process is retained. The changed login helper was separately tested on 小贺's existing slot: emitted QR_READY at03:09:12Z, exported valid4517bytePNG,stage login,progress waiting_scan. No scan/confirmation or QR content logging. The helper was stopped; empty cgroup/deadowner/unchangedmetadata verified before retiring its test-owned lease. Both temporary units were removed.

Commits4809c51/84abe8c correct the legacy console login feedback, with33focused tests/typecheck and desktop/390px Computer Use acceptance. Initial terminal-state stale metadata found during UI acceptance was fixed and rechecked. No API or identity gate changed. The merged suite and online rollout checks are recorded below.

## Decisions and tradeoffs
Ruling: Permit a bounded observation deferral only for positively verified live production-owner contention, then restart the full60min gate — isolated candidate and normal background polling legitimately share one operation lease — if this proof is wrong it could mask a real availability fault, so stale/unknown ownership and all authentication/identity failures remain terminal and every deferral is recorded.
Ruling: Add the narrowly reproduced Rednote home-resource wait fix before rollout — isolated Chromium proves an unrelated image can prevent navigation despite a valid own link — if it was not the cause of the live timeout, the live gate may still fail and require further diagnosis; no claim of historical causation is made.
Ruling: Extend the proven incomplete-page retry to already verified bound identity reads — fixture reproduces a failed direct response followed by successful close-time verification — if the live failure has another cause it will remain visible; no unbound/login retry or weaker identity proof is introduced.
Ruling: Extend missing-link readiness and sample the final link plus diagnostic atomically — actualsafeMCPevidence proves a newly visible own link was skipped after the final200mswait — if slow pages still exceed the unchangeddeadline they remain unavailable; this may increase latency before a genuinely absent identity is reported, never weaken identity proof.
Ruling: Add a bounded profile-only own-link wait and carry its validated href directly — Chromium reproduces late hydration after10s and a second read losing the link — if these were not the live sidebar failure cause the live gate can still fail; a genuinely missing link may take6s longer, with unchanged parent cancellation and final identity checks.
Ruling: Retain the current timed stability evidence for a later QR-helper-only build only if its MCP executable is byte-identical and the relevant source/dependency maps are unchanged — login QR extraction is a separate executable and does not run during identity/profile reads — if either proof fails, restart the complete timed gate; the changed login helper must still receive its own regression tests and actual QR-display acceptance before deployment.

## Production rollout and additional acceptance finding

Source70ccabb was fast-forward merged into the original codex/workers-v1 branch; unrelated untracked files were preserved. Merged-source npm test passed2,009/2,009 with0failures/skips/cancellations (25.336s), and typecheck passed. Standard release activated manifestd8da7dbb…; rollback directory /opt/xhs-operator/rollback.sa7oRgG4. An earlier preactivation drain found a pre-existing dead slot1 login-agent lease; the documented recovery verified full managed containment before retiring it, then the same verified release succeeded. No cookies or database were reset.

All four installed artifacts verified; all seven production MCP processes had matching executable hashes and0restarts; app/login-agent/DM-agent active. Public readiness reported production-ready with29migrations and LLM AVAILABLE. Default connector capability still reported probe_timeout, so readiness is not evidence every account is logged in.

Post-deployment 地蛋儿 reads at03:24:17–03:24:55Z passed identity (12.665s) and profile (25.334s), sameUID/site/seed and saved session,5candidate-route requests and0deferrals. Evidence: ../superpowers/verification/2026-11-04-renewal-postdeploy.jsonl. Computer Use showed 地蛋儿已登录.

The first production UI attempt to open 小贺's QR failed: login helper exited2 before returning a marker, while a slot2 background read lasted17.133s. The log retained only a stack tail, so exact historical panic cause is not proven. Code inspection found NewBrowser acquires a5s lease before the helper installs its recovery handler, and visible login bypasses the provider's MCP lane. An idle UI retry at03:30Z rendered a valid QR, verified visually in Computer Use. No scan or confirmation performed. Task9 will cover the concurrency path; idle success alone is not full acceptance.

## Login startup contention correction

Task9 commit488ac43 serializes visible login with the normalized per-endpoint MCP lane. A controlled local helper against a disposable occupied operation lock reproduced exit2 and panic `connector account operation unavailable: active or unverified browser cleanup`, including the same main.go:374 tail; no live cookies or browser were used and the lock remained untouched. This proves the defect, while the historical production panic remains an inference because only its stack tail was retained.

The queued job has a bounded wait, hides prior QR data, then starts the existing helper with its normal scan/watchdog budget. Duplicate clicks reuse the job; cancellation/expiry prevents later dispatch. Same-endpoint status checks return retryable unavailability while login owns the lane; mutating calls cannot run against a replacement session. Other endpoints continue independently. The durable Go lease remains authoritative across processes; this is app-process coordination and does not bypass a CLI or another process holding the account. No Go code/artifact changed. Focused146tests and typecheck passed before independent review; final full-suite/release results follow.

Task9 independent spec and quality review approved the change. Final application suite on488ac43 passed2,012/2,012 (24.435s),0failures/skips/cancellations; typecheck passed. The unchanged Go overlay still verified against local manifestd457c664…; production manifestd8da7dbb… retains the same runtime. Final integration review and production concurrency acceptance are pending.

## Final release and acceptance

Final integration review approved488ac43 with no blocking findings; the minor absence of a direct pending-cancellation-ack restart test is recorded in ../superpowers/verification/2026-11-04-delivery-review.md (guard ordering inspected). Original branch fast-forwarded to6459236 with unrelated files preserved. Standard release completed successfully at03:41Z; rollback /opt/xhs-operator/rollback.Ve5osXu0. Runtime stilld8da7dbb…; all four artifacts, seven running MCP hashes and application/agent health verified. Deployed mcp-provider.ts SHA256489822499d4821706fea393748c1aa14f948702d74b3ab8a37ba7e2a6a7be9e5 and login-agent.ts SHA256a66be0fec7069551b1c44e042c6833fdc9e97bcc6ae28134d03b94cb6736c8dd match reviewed local files.

Computer Use reloaded the live accounts page and immediately opened 小贺's QR: a complete QR rendered with the correct account and scan deadline. Reloading/reopening during the same job retained the same expiry03:46:21Z, and the login-agent journal contained only one helper start at03:41:21Z, no startup panic. No scan/confirmation/message was performed. The final UI run establishes display and reuse; it does not prove a live read was already holding the lease. That interleaving and cancellation/expiry are covered by deterministic tests, and the old lock failure has the separate controlled Go reproduction.

Final 地蛋儿 smoke at03:43:31–03:44:15Z passed identity20.621s and profile23.518s, sameUID/site/login/seed, renewed saved snapshot,5requests,0blockedroutes/deferrals. Evidence: ../superpowers/verification/2026-11-04-login-lane-postdeploy.jsonl. This is additional post-release evidence, separate from the60.66-minute gate. Main runtime is byte-identical to that gate.

All requested code, tests, merge and deployment work in this plan is delivered. Actual 小贺/mobile login and mainland longevity cannot be verified without the owner completing login; the QR display and helper startup fixes are verified independently of that step.
