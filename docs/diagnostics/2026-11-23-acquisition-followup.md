# Acquisition and follow-up delivery audit (2026-11-23)

## Confirmed code findings

- Worker discovery used a fixed three-query batch. A finite batch can finish after few public posts; this is not evidence of an automatic thirty-minute cutoff.
- Worker execution previously treated mixed successful and unsuccessful search queries as success when no global block existed. Retries created another workflow, losing the stable scope needed by existing discovery checkpoints.
- Automatic messaging, inbox polling and owner eligibility inspected legacy account duties, while the current console exposes Worker duties and account grants. A valid active sales Worker could be rejected by the old metadata gate.
- Lead rows required entering the detail page to reach conversation operations. Direct internal conversation access does not require navigating to a Xiaohongshu profile.

## Production evidence boundary

On November 23, bounded SSH to configured host 47.97.176.242:22 and HTTPS to yuke-ai.com:443 both timed out. DNS resolves to that same address. The Alibaba Cloud console loads but presents the login form; it does not expose current instance state without authentication. No current server logs were retrieved, and no current production outage cause is established.

The November 17 diagnosis documents a separate observed connector timeout/lease defect that was fixed and deployed. It must not be presented as proof of the latest tester's exact thirty-minute stop.

## Acceptance

Final implementation through `f5df57f` passed typecheck, all 2,047 default-suite tests (zero failures/skips), frontend production build and build diagnostics (32/32 migrations). Task reviews and final scoped review approved after fixing their findings. Computer Use in an isolated simulation confirmed initial follow-up creation, reuse from a stale second page, exclusion of old leads, and direct conversation navigation with automatic pending state and no manual review controls. This is local acceptance only; it is not a live Xiaohongshu send/receive result.

## Implemented changes

- One sales authority resolver is shared by inbox scheduling/reads, assignment, sending and console status. Active same-store sales Workers with account grants are authoritative. Paused/revoked grants cannot fall back to stale legacy account duties.
- Explicit follow-up prepares one guarded first touch. Concurrent requests distinguish creation from reuse. Confirmed non-sends can be re-evaluated after remediation; unknown, in-progress and received outcomes are never blindly resent. Historical automatic cutover remains fixed.
- Fresh qualified leads from a completed/partially completed Worker discovery can enter the separately authorized same-store sales flow. Discovery permission itself never grants private-message access.
- Worker discovery uses the shared bounded eight-query default, retains its original nonempty query selection across retries, skips completed queries, and replays saved note references. Migration32 stores bounded query selections; no credentials or business data are reset. Durable per-note evidence reconstructs counters and affected leads after restart.
- Cancellation is checked during search and at sales handoff mutation boundaries, including after asynchronous preparation.
- Lead list/detail pages provide direct internal conversations and Start follow-up. They show the saved owner and actionable blocked state without reloading the list. Retry focus and narrow-panel wrapping are covered. Settings → 执行分工 → 编辑与授权 explains sales authorization, selected accounts and enablement.

## Deployment prerequisite

Production activation is not attempted without reachability and matching connector artifacts. The connector source is unchanged in this task; the prior verified Linux runtime manifest is recorded in the November17 diagnosis. After restoring server access, verify those artifacts against the committed source, use the existing release script (which backs up the database before migration), then check migration32, services, readiness and authenticated console. No production backup or release is claimed for November23.

Legacy pre-migration32 partial-success records also recover identifiable failed notes. If old audits omitted part of the original scope, the run reports that limitation instead of falsely claiming completion. Public/manual inbound registration requires current sales authority; only an already-authorized in-flight provider read can retain its returned message after revocation, handing off before further automatic action.
