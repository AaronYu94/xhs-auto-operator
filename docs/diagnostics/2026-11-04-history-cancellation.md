# Execution history and cancellation acceptance

Implementation: 3958fa9, 6033658, 008c338, aac324e.

## Findings and changes
- History only fetched on mount/filter change, so terminal runs could remain visually running. History now quietly refreshes while visible and on focus, preserving filters, disclosure state and meaningful keyboard focus.
- Unstyled filters/date fields and duplicate running-task sidebar obscured history. History now uses a full-width execution list, grouped responsive controls and secondary management links.
- Cancellation was checked only before steps. Requests during the final step or acquisition loops could be delayed or lost. Durable requests now stop subsequent work at safe boundaries and expose pending state. Active external calls retain ownership until they settle.
- Interrupted buyer screening now stores a workflow/query/dealer/provider-scoped checkpoint. Explicit resume can finish candidates even when the next search omits that note; existing signals remain intact.
- Legacy detail confirmation expired after four seconds. It now uses explicit Keep/Confirm actions and renders persisted pending status.

## Verification
- Full `npm test` on aac324e: 2,025 passed, 0 failed, 0 skipped.
- Frontend build, TypeScript check and diff check passed. Both task reviews, scoped fix reviews and whole-range review approved.
- Computer Use with an isolated in-memory fixture: list confirmation survives polling; submitting displays pending then cancelled. Legacy confirmation remains usable beyond the former four-second deadline and reaches cancelled without a full-page reload.
- Focus stays on a selected filter across query changes and moves to the surviving task link when cancellation removes controls. Failure detail disclosure stays expanded across refreshes.
- Desktop and 390 × 844 layouts checked; no horizontal overflow or repeated task sidebar.
- No production customer tasks or messages created during these tests. Previously reported production tasks were already terminal: one succeeded and one cancelled.

## Boundaries
Cancellation is cooperative and does not undo completed external operations. Worker manual tasks retain their separate controls and do not advertise unsupported cancellation. Browser acceptance above is local; authenticated production acceptance requires a valid console login. Deployment verification is recorded separately after release.

## Deployment
Released source 7753391 on 2026-11-04. The original codex/workers-v1 branch was fast-forwarded and its full suite independently passed 2,025/2,025. Standard server release passed build/unit checks, activated the unchanged verified connector set d8da7dbb8145ea73c3286a211b9d7939c87bf853f99ec7427f6359f7d300068f, and reported production ready with all 31 migrations applied and LLM available. All ten application/agent/connector units were active. Application source checksums matched the accepted checkout. Rollback files: /opt/xhs-operator/rollback.RRUFLzgP.

The default XHS readiness capability probe timed out; this is not evidence that all account sessions are usable. This change did not test real customer messaging or account login durability. Online Computer Use reached the console login page; no authenticated production click-through is claimed.
