# Bounded session renewal retry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Recover transient incomplete identity-page loads during session renewal, verify with 地蛋儿 for 60 minutes, then deploy the validated artifact set.
**Architecture:** Add a typed narrow incomplete-page retry classification to existing identity evidence. Renewal may repeat verification once under its existing 35-second deadline and account lease; every publication still verifies the same UID and site. No blind cookie restore, additional privilege, credential-domain transfer or broader retry of authentication failures.
**Tech Stack:** Go/Rod runtime overlay, TypeScript console, Linux systemd, existing node:test and Go suites.
**Spec:** User request plus `docs/diagnostics/2026-11-03-didan-login-observation.md` (22:46:20Z interactive page, no own links or login/challenge/error, 40 empty reads; subsequent identity succeeds).

## Global Constraints

- Preserve same-account/site verified atomic publication, operation ownership and fail-closed cleanup.
- Retry at most once, only a typed incomplete identity-page result; never retry confirmed logout, challenge, mismatch, wrong origin, publication error, cancellation or exhausted deadline as a transient page load.
- Keep the existing 35-second verification budget and helper watchdog/cleanup reserve. A late asynchronous result cannot publish.
- Keep Rednote read-only. Use only 地蛋儿's authorized existing session; no messages, posting, credential export or cross-site transfer.
- Preserve unrelated untracked files. Worktree already isolated at f077288 on codex/think-aloud-fixes. Existing merge and deployment authorization persists.
- Test the candidate before activating production, using the same account directory/ownership lock and an authenticated loopback-only temporary candidate instance. Stop that instance cleanly before release.

## Review Focus

- Delayed page hydration must retry successfully without publishing the failed first evidence.
- Logout, challenge, wrong identity/site and malformed/ambiguous evidence retain the old snapshot.
- Shared deadline exhaustion/cancellation must prevent another attempt and late saves.
- A failed second attempt retains the original snapshot and still closes the browser under ownership.
- A successful retry must not increase helper lifetime or release the lease before browser cleanup.

### Task 1: Implement and regress bounded renewal retry

**Files:** `tools/rednote-compat/sessionidentity/probe.go`, its tests; `tools/connector-runtime/browser/session.go`, its tests; runtime README/ARCHITECTURE only where contract changes. Add a focused isolated Chromium fixture if needed to exercise actual delayed-page behavior.
**Interfaces:** expose a typed predicate for safe incomplete-page evidence; `PublishSession`/renewal verification consumes it. Do not parse error strings for permission to retry.
- [x] Reproduce the observed incomplete-page renewal failure and write narrow red/green tests.
- [x] Implement at most two completed verification attempts inside the existing deadline; only retry eligible evidence. Keep cookie publication outside failed attempts and bound UID/site unchanged.
- [x] Cover success-after-incomplete, second failure preserving old snapshot, auth/challenge/mismatch/origin rejection, expired/canceled context, no late save, and unchanged cleanup budget. Exercise real delayed navigation with an isolated network-fulfilled browser test.
- [x] Emit sanitized retry/recovery/exhaustion stages without identifiers, URLs or cookie values; update contracts and run focused tests/typecheck.
- [x] Commit scoped implementation and report exact verification commands/results. Independent task review and fix loop.

### Task 2: Candidate longevity verification and rollout

**Interfaces:** frozen committed source plus all-four Linux artifacts and manifest; no production activation until the gate passes.
- [x] Build from pinned upstream3935492 plus dual-site patch, SHA2561aa2d950493adbbd3f5ca6c2aea3a78e78289af0d38ae0efc7b575e94bd2c3e2; run full tests, isolated browser fixture and manifest verification.
- [x] Start restricted candidate MCP on an unused authenticated loopback port as xhsmcp, sharing only rednote1's existing session directory/lock. Verify current identity and frozen artifact hash. Never expose a public port or expand permissions.
- [x] Observe at least60 minutes with periodic fresh identity probes and own-profile reads. Log only status, timing, cookie-change names/booleans, identity/seed equality, and sanitized retry outcomes. Stop on confirmed logout/challenge/identity mismatch. Any unrecovered renewal failure is investigated before activation.
- [x] Complete independent whole-branch review. Stop candidate with verified process containment, preserve credentials, merge original branch and test merged result.
- [x] Deploy matching full artifact set, verify running hashes/unit/service health, repeat fresh identity/profile checks and Computer Use acceptance; document limits (Rednote, short bounded low-frequency test, no guarantee of indefinite login).

### Task 3: Remove unrelated Rednote home-page stability wait

**Evidence:** During Task2 the full-profile read timed out after67s while identity and subsequent renewal succeeded. An isolated unmodified candidate experiment proves a compatible independent defect: an authenticated own link is immediately available, but a held unrelated home-page image makes the broad stability wait consume the parent deadline before the profile document is ever requested. Historical cause remains unproven; do not label the fixture as exact live causation.
**Files:** `tools/rednote-compat/apply.py`; focused browser regression overlay and any build/test hookup needed. Do not broaden profile data readiness, change mainland behavior, remove identity/route checks, or skip profile-page hydration/notes semantics.
- [x] Move the home-page stability wait after the Rednote own-link navigation branch, so verified Rednote navigation does not wait on unrelated home resources. Mainland retains existing behavior.
- [x] Add isolated real-Chromium regression proving baseline held-home-resource timeout and repaired profile navigation, including exact own-link/site guard and genuine zero-note-safe profile semantics. Reuse temporary profiles/network fulfillment; no real accounts.
- [x] Preserve context budgets, browser/lease cleanup and existing same-account publication; no generic auth retry. Run focused Go/browser tests, commit scoped changes and independent review.
- [x] Rebuild all four artifacts from fresh pinned source+updated dual patch; update manifest. Supersede the staged candidate only while idle, verify containment/empty lease, then restart full60min observation. Retain both interrupted runs; no early production rollout.

### Task 4: Apply bounded incomplete-page recovery to bound identity reads

**Evidence:** The final candidate gate stopped at25.3min on an identityUNAVAILABLE result while the same call's deferred close saved a newly verified same-account jar. A synthetic Chromium baseline reproduced exactly this response-vs-close pattern: bound ReadIdentity returned typedErrIncompletePage after one document; Close then verified a second document and saved successfully. Live original error classification remains unknown.
**Files:** `tools/connector-runtime/browser/session.go`, focused unit/browser tests, relevant contract docs. Existing safe evidence predicate remains unchanged.
- [x] For ReadIdentity with an already verified saved UID, use the same at-most-one incomplete-page retry and original35scontext/ownership safeguards as renewal. A conflicting explicitexpectedUID or wrongsite mustfailbeforeverification. An emptyexpected argument may use the existing verifiedbinding; do not require an unneeded second identity anchor.
- [x] Unbound identity, legacy adoption and visible-login PublishSession remain single-attempt. Do not retry auth/challenge, unsupportedsite, wrongUID/origin, cleanup failure, expired/canceled context, or publication failure.
- [x] Keep fixed operation-specific logs so identity retry/recovery/exhaustion cannot be mistaken for close-time renewal. Recovery is emitted only after successful checked publication; failed first evidence never saves. Preserve35s/51s budgets and lease lifecycle.
- [x] Prove baseline failure and repaired directresponse with real isolatedChromium, including heldlease/unchangedfirstsnapshot/sameUID+site+seed aftersuccess, secondwrongUID no publication, unbound/legacy/singleattempt exclusions, context boundaries and lease cleanup. Run focused suites, commit scoped changes and independentreview.
- [x] Rebuild/freeze matching four-artifactset and restart full60min read-only gate. Retain all interrupted evidence; do not infer actuallogout from unavailability or claimhistoricalcause.

### Task 5: Fix late own-link polling cutoff and terminal-sample race

**Live evidence:** At2026-11-04T00:51:10Z the safe MCP error showed40emptylinkreads followed by a diagnostic with1ownlink/1uniqueUID on interactiveRednotehome,0foreign/invalid/noauth/challenge/error. The final200mswait lets hydration occur after the last link read, so a valid newly visible link is never validated and strict incomplete-page retry correctly refuses. This is now an observed failure shape, not merely a timing inference.
**Files:** `tools/rednote-compat/sessionidentity/probe.go` and tests; focused isolated browser fixture if needed; contract docs. Keep all publication/UID/site/lease constraints from Tasks1/4.
- [x] Extend absent-own-link sampling to80samples (~16s) within the unchanged35sparent deadline. Preserve existing40-sample own-state cutoff: once a valid own link appears at/after that cutoff, try current identity once and use the existing bounded profile fallback rather than prolonging home-state waiting. Existing12sfallback remains bounded; do not change51shelperreserve.
- [x] Remove the final read/wait/diagnostic race: the terminal sample must evaluate the unchanged trusted LinkScript and, only if empty, its failure projection synchronously in one JS evaluation, without a trailing wait or another diagnostic DOM read. A nonempty final link must traverse existing UID/current/profile guards; a script/transport error cannot authorize incomplete retry. Retain strict complete projection validation andnoauth/challenge/foreign/invalid identity acceptance.
- [x] Add deterministic old40th-wait boundary regression and atomic terminal snapshot race tests, delayedownlink beyondoldcutoff browsercoverage, normalfastpath, wrongorigin/conflictinglink, absent/malformedauthprojection, canceled/expiredcontext andfallback-budget checks. Run red/green focused suites, commit scopedchanges, independentreview.
- [x] Rebuild allfourartifacts fromfreshpinnedsource; replaceonlystoppedverifiedemptycandidate and restartfull60mingate. Preserveallfourinterruptedruns, unchangedtestgates andsafeMCPdiagnostics. Deployonlyafteractualgatepass.

### Task 6: Wait for and carry the verified Rednote sidebar link

The final candidate's10.65min observation failed in sidebar navigation while direct identity and close-time save succeeded. Isolated Chromium reproduces both an own link hydrating after the existing10s wait and a second read losing a previously available link. Add a profile-only16s/200ms context-aware bounded wait, using the existing trusted selector and carrying the returned href directly to navigation. Preserve mainland/login/ToExplore behavior, final identity validation, profile hydration, and existing parent deadlines. Missing link means unavailable, not confirmed logout. Cover late hydration, duplicate-read race, cancellation and invalid/foreign links. Freeze/rebuild all artifacts and restart the complete60min gate; earlier observations remain interrupted evidence.

- [x] Implementation and focused red/green Chromium fixtures.
- [x] Independent review, full frozen build and fresh live gate.

### Task 7: Correct existing-account QR login feedback

User's new screenshot exposes a separate existing-account dialog that ignores the already-available progress fields, can retain stale QR images, and blames every failure on expiry/phone confirmation. Fix frontend rendering with existing API fields, phase-first display, stale-image clearing and safe allowlisted terminal feedback. Keep identity confirmation, cancellation, endpoint behavior and no automatic rescan. Add behavioral VM tests and Computer Use local controlled-state acceptance; no Go/runtime change, so the current runtime observation remains valid. This does not establish 小贺's underlying timeout cause.

- [x] Implementation, focused behavioral tests/typecheck and independent review.
- [x] Merged full suite and local/online Computer Use acceptance.

### Task 8: Recover expired QR through the platform refresh control

User clarified no QR appeared in app. Read-only live reproduction on slot2 showed waiting_scan but no exported PNG; mainland login modal contained a complete128x128PNG QR and visible status-text expired overlay plus a visible `.status-desc.refresh` control. Existing qrScript clicks the image, not that refresh control, then always returns an empty source. Diagnose/reproduce in isolated Chromium before changing. Limit repair to QR extraction/refresh in login helper; never export an explicitly expired QR, click unrelated controls, solve challenges or weaken login identity. No rawQR/credentials in logs. Test visible vs hiddenexpiry, correctrefresh, verificationQRpriority and cancellation/bounds. Verify actual QR export/display through current user-authorized login flow without scanning.

- [x] Isolated reproduction, narrow implementation/tests and independent review.
- [x] Full artifact build/provenance; retain timed observation only if running MCP binary hash is byte-identical, otherwise restart entire gate.
- [x] Real QR export before release, then online display and Computer Use acceptance after deployment.

## Task 9: Login startup contention discovered in production acceptance

Diagnose the helper startup failure when account-page background reads overlap login. Existing per-endpoint MCP lane must cover visible login startup/lifetime or otherwise safely coordinate without clearing leases. Preserve authentication proof, identity binding, no message sending, cancellation, per-instance isolation, bounded deadlines and durable cross-process lock safety. Prefer app-only coordination if sufficient; do not change MCP core merely to avoid lock contention. Add deterministic regression tests for an ongoing read followed by login and queued reads while login runs, duplicate starts and cancellation as applicable. Establish actual failure cause with a controlled reproduction or safe diagnostic rather than asserting a stack-tail guess. Improve helper startup error handling only if necessary. No raw credentials/QR or cookie content in reports. Run focused tests/typecheck, provide report and commit. Parent handles deployment and actual online QR acceptance.
