# Login invalidation forensic investigation — 2026-11-03

Scope: explain the reported approximately twenty-minute login lifetime, beyond the recovered connector lock. Read-only production investigation; no login attempt, message send, credential replacement, session replay experiment or new deployment in this investigation. Times below are China Standard Time (UTC+8).

## Reconstructed timeline: 小贺不开快车 / slot2

| Time | Evidence |
| --- | --- |
| 09:46:16 | Audit records opening the login window. |
| 09:47:14 | Saved session file timestamp; it has not changed since. |
| 09:47:17 | Login agent reports completion. |
| 09:47:39 | Account audit transitions to AVAILABLE after own-profile identity verification. |
| 09:48:15 and 09:53:22 | Own-profile MCP requests finish in approximately 13 seconds. HTTP 200 alone does not establish identity; response bodies were not retained. |
| 10:06:02 | Old status probe begins. |
| 10:06:05–10:07:06 | Own-profile request reaches its 60-second deadline. |
| 10:07:06 | Account audit transitions to REQUIRES_AUTH. Its evidence combines the old login selector's negative result with a failed own-profile fallback. This is not a platform revocation receipt. |

Thus the approximately twenty-minute interval is between a verified login and the application's failed verification/classification. It is not a measured server-side token expiry time. Current dedicated identity probes do show that the saved jars no longer authenticate, but cannot date or explain their original invalidation.

## Confirmed defects and observations

1. **Persisted session identity and executing browser identity differed.** All 36 browser launches logged during the interval used one pinned fingerprint seed, which did not match the seed stored in slot2's unchanged login snapshot. The old long-running process kept the earlier value. The archived login helper resolves the seed from the session store while creating its browser; the old service factory uses the process-level resolved value. No raw seed or credential values are included here. Slot3's historical logs also contain seeds inconsistent with its saved snapshot. This establishes client-side session-environment inconsistency; it does not prove the platform's private revocation policy or a causal link by itself.
2. **The installed old runtime lacked verified renewal.** Archived binary metadata identifies the legacy 6583124dfda9-derived dirty build and headless_browser v0.4.0. It lacks the owned-browser/session-refresh/verified-publication symbols added later. The login snapshot was written once, and no later snapshot update occurred during this interval. If the site rotated session state in an operation browser, the old runtime did not preserve it. No historical Set-Cookie or old/new token comparison exists to prove such rotation occurred.
3. **Every operation launched a browser.** During 19m49s there were 36 launches: 11 login checks, four own-profile reads, two searches and 19 feed-detail reads. Repeated detailed log lines were deduplicated when counting operations. This is verified churn, not evidence of an undisclosed platform rate limit.
4. **The old login-state classification was insufficient.** The negative selector plus a profile timeout became REQUIRES_AUTH. The current dedicated identity path no longer treats those transport/collection failures as proof of logout.

## Checks that did not support other hypotheses

- The same MCP PID served the entire interval; its browser version stayed Chrome/148.0.7778.215. No restart/version-switch event explains the twenty-minute transition.
- The 35 completed MCP HTTP requests lasting more than one second had peak inferred overlap one. This does not support simultaneous MCP operations in that window; it is not a claim about every external device.
- No proxy-use log appeared in the examined interval. This is not proof of historical public egress-IP stability.
- Seven current account jars contained no pair sharing web_session, id_token, a1 or webId. This rules out present duplicate jars in those slots, not external logins or prior overwritten states.
- The relevant logs contain no recorded platform rate-limit, risk-control, remote-login, explicit revocation, or HTTP 401/403/429 evidence. Those responses were not comprehensively captured, so absence of logs is not evidence that the platform did not restrict access.
- Main login cookies have future browser expiry metadata; short-lived supporting cookies also exist. Browser expiry metadata cannot establish server acceptance or a universal twenty-minute lifetime.
- The user subsequently confirmed no other computer browser, creator platform, or third-party tool logged into the account during the interval. External web-login displacement is therefore not supported by the user report; it is not an independent platform-device audit.

## Current verification and causal limit

After the prior deployment, live logs for both slot2 and slot3 contain exactly the seed stored in their respective snapshots. The deployed code reads the account seed when opening each owned browser instead of keeping a stale process-level seed, and saves only freshly verified same-account session updates. The earlier delivery covered its tests and deployment. This investigation establishes why the old client could mishandle a valid session; it does not establish which private platform decision, if any, revoked it.

To distinguish actual remote revocation, lost rotation, and external web-login displacement conclusively, a valid authorized session must be observed through its next transition. Required evidence: consistent browser/session identity; pre/post-operation credential-change booleans and persistence outcomes without values; trusted identity results; allowlisted authentication-response status/reason codes without request headers or body contents; and any external login event. The expired saved jars and historical logs cannot reconstruct those missing signals. Do not call a new successful login or a short passing probe a longevity acceptance test.

## External cross-check

The upstream cookie-persistence issue #632 was closed with a cookie-path-priority fix, not proof that all short sessions are platform bans: https://github.com/xpzouying/xiaohongshu-mcp/issues/632. Our production snapshot demonstrably existed at its intended path and was loaded after login; that particular reported failure does not explain this case. The archived dirty build is not assumed to be identical to today's upstream source.
