# Contact results finish review — 2026-11-02

## Disposition: ship — finding resolved

The bounded fix resolves the material default-view omission. Current source exposes next action, including do-not-contact and genuine human-handling state, without opening the dialogue summary. Keep the approved Operate direction; no visual rebuild is warranted.

## Evidence validity

Reviewed the approved plan, surface direction, workspace portion of DESIGN.md, craft floor, the three new implementation files directly, and `/tmp/contact-results-review.diff`. Viewed `.impeccable/review/contact-results-desktop.png` (light desktop), `contact-results-mobile.png` (dark 390px default), and `contact-results-mobile-summary.png` (dark mobile expanded summary). These were clearly labelled simulation captures, suitable for local layout review, not production outcome claims. In the scoped follow-up, all three paths were recaptured: desktop remains light; both current mobile captures are light rather than dark. The new mobile summary capture includes the visible next step, complete expanded content, and focused full-record link. The initial dark screenshots were reviewed before replacement; a final-state dark recapture was not independently inspected.

The parent reports persisted assign → accept, closed-by-default/open/full-record behavior, no 390px overflow, guarded read-only record views, passing typecheck and 1,920 tests. These are supplied verification results, not independently rerun here. The inspected detector report is `[]`.

## Direction and quality assessment

The flat ruled register, aligned contact fields, restrained actions and optional summary follow the pinned incumbent workspace direction. Desktop makes captured contact and handover easy to scan. Mobile stacks meaningful labelled fields and keeps source and summary access; its filter and action block consumes substantial first-screen space, but remains a coherent adaptation rather than a separate design. No new palette, decorative illustration, routine message approvals or default composer were introduced.

Source inspection supports the business separation: human delivery bookkeeping does not modify account ownership or message sending. Mutation batches validate all selected leads, dealer scope, actual contact and expected revision inside the transaction before writes and audit events. Summary text comes from recorded inbound and confirmed sent/sent-manually outbound messages; drafts do not masquerade as delivered replies. Appointment proposals explicitly remain unconfirmed. Native links/forms, labelled inputs, expanded state, empty recovery, pending guards and explicit feedback cover the principal interaction states.

## Material findings

**Resolved in scoped follow-up.** Current `src/server/pages/contact-results.ts:60` computes `rowNext` with suppression and human-needed priority; the visible handover cell renders it for all rows and adds a direct handling link for unsuppressed human-needed customers. The updated desktop and lower-mobile captures show an accepted customer still labelled “仍有待处理问题” with “查看处理事项”; the summary remains optional. Parent reports six focused tests passing, including the accepted/suppressed visible-row regression. This follow-up inspected only the fix and updated screenshots, without a new issue hunt or test rerun.

Original finding, retained for traceability:

- **P1 — Next action and contact restrictions disappear in the default captured register.** `src/server/pages/contact-results.ts:59` computes the correct priority for suppressed customers and human-needed conversations, but line 67 shows captured customers only as accepted/pending plus salesperson. The actual next step is rendered only in the hidden summary at line 69. An accepted customer with an unresolved handoff or do-not-contact instruction therefore looks routine until opened. This conflicts with the approved requirement to expose next action without inspecting messages. Render a concise next-action line in the visible handover cell for every row, preserving suppression/human-needed priority; keep the dialogue evidence optional. Add focused render assertions for captured + suppressed and captured + accepted + needs-human with the summary closed. Recheck desktop and mobile wrapping after this local change.

## Limits

No browser, deployment, SSH, mutations or broad test reruns were performed during this review. No quantitative computed contrast audit or large multi-row responsive dataset was independently measured. The replacement mobile expanded screenshot now establishes the appearance and focus treatment of the full-record link. Final captures are light; previous dark evidence predates this small content change. This verdict concerns the reviewed source and local captures, not production acceptance. No additional material batch-atomicity or summary-honesty defect was identified in the inspected code.
