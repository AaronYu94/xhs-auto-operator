# Binding confirmation recovery

Production evidence: the latest confirmation request completed successfully in 15,932 ms. The resulting account 小鹏汽车-77 was authenticated. The old UI provided neither a request deadline nor result recovery, so slow or lost responses could leave a disabled confirmation button indefinitely.

Changed only the onboarding client: 8-second slow-response feedback; 45-second request deadline; a bounded 10-second GET to reconcile uncertain confirmation results; manual result lookup and explicit retry while retaining owner input. No automatic confirmation retry. Closing while confirmation is in progress or uncertain no longer cancels that operation. Server identity checks, duplicate prevention, actor ownership, and idempotent persistence are unchanged.

Validation: 18 focused UI/operator tests, typecheck and full build passed. VM-based UI tests exercise lost POST responses, lost reconciliation responses, duplicate submit prevention, retained input, manual recovery and close-during-confirmation. Independent scoped review found no blockers. Impeccable detector returned no findings.

Deployed the client file to yuke-ai.com after confirming no active onboarding attempts; previous file backed up. No database or credential changes. Real phone confirmation was not repeated for testing; the already completed binding was verified through production state.

## Full progress flow and live QR follow-up

The subsequent update adds five persistent stages (prepare, scan, identity, ownership, bind), elapsed time, observable helper phases, bounded recovery, and an explicit success screen. Identity verification runs in a shared background probe so GET polling can return progress without waiting on the platform. Stale QR images are removed when the platform no longer displays them; a disappearing QR alone never means login succeeded. The helper can verify an existing session even when the session cookie value did not change.

Validation before deployment: full build passed with 1,398 unit tests; the later focused UI/operator/provider set passed 26 tests. Go helper tests passed. Browser QA with a clearly labelled local simulation exercised confirmation, identity, owner entry, delayed binding, and success. This simulation does not establish real binding success.

At 2026-10-31 05:00 UTC, deployed the app changes and helper after user explicitly prioritized login over the running goal. App and login agent are active; readyz reports production/live. The interrupted goal `wf_0mvvwyychbf6ec9d291` is FAILED; it was not resubmitted. Backups are in `/var/lib/xhs-operator/backups/login-progress-20261031`. Comparing the switch-time backup to production confirmed all 6 account rows, 38 post rows and 14 lead rows were unchanged.

Using the user's actual Chrome tab (actor 贺桢浩), the real flow displayed preparing and then scan with a timer. Attempt `bind_0mvvxn8wn2f3edd92aa` failed after the user scanned and confirmed on the phone: the helper observed a redirect to Rednote, and the UI promptly displayed the reason and recovery actions. This establishes the cause of this attempt, not necessarily every earlier failure.

Follow-up correction: a redirect alone must not reject a possible mainland session. Recheck a fresh `xiaohongshu.com` page in the same browser before failing; require the verified page's HTTPS mainland origin, never translate cookies or accept Rednote as a mainland session. Real binding success remains unverified pending another phone scan.

The follow-up helper was deployed at approximately 05:06 UTC (SHA256 `d3e708cf0ba682940e6adad797c770c51e86767a047ad1e40b848ae568110065`). Go origin-isolation tests, the 26 focused TypeScript tests, and typecheck passed; production services and readyz were verified after restart.
