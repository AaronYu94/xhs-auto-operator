# Final whole-change review

**Latest review: scoped corrections through `81d1a36` (product `556e896`) — all mandatory findings and the final P3 ADDRESSED. Code-review approval; root Computer Use remains an independent acceptance gate.**

Review date: 2026-11-02. Base `63549f858eeb1ec0b394b730a40132a997314816`; implementation head `182d12caa1917f5be245c1a28ddcdc3370937fee`, plus the requested small T12 follow-up through `fcef18c`. The snapshot baseline is not remediation work. Read-only product review: no product/index/HEAD changes, no agents dispatched; this report is the only file written.

Reviewed binding ARCHITECTURE.md / CLAUDE.md, the remediation plan, task review/report evidence, aggregate implementation diff and affected callers in multiple passes (scope/attribution, message state/sending/concurrency, contacts, content/vehicle scoping, history/navigation). Root owns final full-suite and Computer Use acceptance. The unfinished local acceptance document was read as evidence, not treated as a completed release gate.

### Strengths

- Run outcomes, history and task results share explicit business projections. The additive signal-hit migration preserves duplicate observations without replacing first-touch provenance; list predicates run before paging and local-day boundaries use dealer timezone.
- Preview and confirmed workflow creation preserve selected query membership, reject stale/forged confirmation, and keep competitor research independent of the dealer catalog. Fake-provider tests inspect actual search arguments.
- Outreach approval checks full-row versions after awaits, and durable pre-send reservations prevent duplicate outreach calls. Unknown results are excluded from retryable queues; the bundled Go sender no longer fabricates receipt IDs.
- Contact edits are transactional, use a contact revision/hash in addition to timestamps, retain per-field audit/source evidence, and do not lower an appointment stage. Content and vehicle views consistently enforce dealer/account/brand scopes.
- The T12 E2E adjustment strengthens model/year/configuration semantics rather than dropping the assertion. Previously resolved individual-review findings are not reopened here.

### Issues

#### Critical (Must Fix)

1. **[P1] Reply sends bypass the new uncertain-outcome, receipt and concurrency safeguards.**
   - Files: `src/skills/sales/conversation/index.ts:411`, `:422`, `:782`; related UI `src/server/pages/conversations.ts:348`.
   - `approveReply` accepts any outbound draft and `trySend` sends it without checking earlier unknown delivery or reserving the message/account. UI-only disabling cannot prevent a stale tab, repeated API request or concurrent approval from resubmitting. Provider throws leave no durable unknown reservation, and an `ok:true` result is finalized as sent even with an empty receipt. The new outreach account lock does not cover a concurrent reply on that account.
   - Independently reproduced with existing fixture helpers and an in-memory fake provider: first approval returned `REQUIRES_REVIEW`, a second approval of the same draft called the provider again (`sendsAfterUnknownAndRetry:2`, draft remained draft). Changing the fake result to `{ok:true,data:{provider_message_id:''}}` then produced `{receiptFreeStatus:'sent',providerId:''}`. No external call or file mutation occurred.
   - Impact: duplicate customer messages and false delivery claims remain possible through a primary message path despite T6's success/unknown contract. This is a remediation coverage gap, even though much of the vulnerable reply implementation predates this diff.
   - Fix: enforce persisted unknown/in-progress guards and receipt validation for replies; reserve durably before the external call, revalidate current ownership/text/state after awaits, catch provider exceptions as unknown, and coordinate same-account exclusion with outreach. Block editing/manual registration while a submission is actively in progress. Test unknown repeat, empty/whitespace receipt, thrown call, same-message concurrency, reply/outreach concurrency and restart-safe reservations using fakes.

#### Important (Should Fix)

2. **[P2] Reply approval still sends immediately instead of moving to the shared ready queue.**
   - Files: `src/skills/sales/conversation/index.ts:782`, `:808`; `src/server/pages/conversations.ts:357`, `:361`; `src/server/conversation-js.ts:188`.
   - For an AVAILABLE provider, approving a reply calls `trySend`; the UI explicitly says “审核并尝试发送”. The new T4 queue classifies these drafts alongside outreach, but a reply only reaches ready when capability is unavailable. Approval semantics therefore depend on message type and capability, contrary to T4's explicit “对话草稿同样按审核状态处理” and “已通过从待审移至待发”.
   - Impact: users reviewing the same queue cannot rely on approval being a review-only action. This is separate from finding 1's delivery safety and must be corrected with that fix.
   - Fix: persist reply approval independently of delivery, expose a separate explicit guarded send action, and have queue/read models and UI consume that state. Cover AVAILABLE and unavailable providers: approval invokes zero sends and moves only the current message review→ready; explicit sending alone invokes the provider. Existing outreach batch review itself correctly does not send.

3. **[P2] Goal-only discovery ignores the operator's confirmed query additions/removals.**
   - File: `src/skills/acquisition/lead-discovery/index.ts:1037`–`:1039`.
   - Without explicit `query_ids`, `runDiscovery` rebuilds the complete default `buildQueryPlan` and matches persisted queries against it, ignoring `goal.spec.confirmed_search`. This affects the exported skill/direct goal-only path and fallback discovery without a current ensure_queries snapshot. The normal new workflow that supplies IDs is protected, which is why its integration test passes.
   - Independently reproduced in memory: seed old default 岚图 terms, confirm only `[岚图落地价, 岚图落地价 价格]`, persist/generate that goal, then call `runDiscovery({dealer_id,goal_id,max_queries:50})`. Actual fake-provider searches were `[岚图落地价, 浙江岚图, 岚图值得买吗]`: removed terms reappeared and the added term disappeared.
   - Fix: use the persisted confirmed query collection preferentially when resolving goal membership; rebuild defaults only for goals without a confirmed collection. Preserve strict dealer validation and explicit empty-set behavior. Add a direct goal-only skill regression with old default rows, deleted terms and an added term.

#### Minor (Nice to Have)

- No additional code-style or speculative issues raised. The unfinished-registry wording should avoid implying that dormant legacy overview controls are visible in the current goal page (see the explicit scope decision below).

### Recommendations

Resolve the three findings before declaring the entire remediation complete. Keep reply approval/delivery state in a shared authoritative path and test both outreach and replies against the same delivery invariants. Re-run relevant focused tests, then root's required final gates after these changes; review the changed scope again. No need to rerun unrelated suites during this review.

### Declined to judge

- **Real recipient delivery, remote acceptance/readback and incoming DM synchronization:** no authorized live recipient/receipt environment was supplied; this review used only in-memory fakes. These remain external capability/acceptance limits, not successful features. The bundled Go sender's conservative unknown result is correct under the available evidence.
- **Full Go helper compilation against its upstream module:** the task report records that dependency as unavailable. Source-level safety was inspected; no compile success is claimed.
- **Production deployment version, configuration/session eligibility, backup/rollback execution and live F01–F22 verification:** not performed or authorized in this remediation review. Additive migration code can be reviewed locally; actual production execution is a separate release gate.
- **Visual, keyboard, narrow-screen and end-to-end Computer Use acceptance:** root is performing this independent gate; the report evidence was inspected but not replaced by a second browser session. Final evidence must be updated after corrections.
- **General original-checkout changes captured in the baseline snapshot:** excluded by explicit scope. Only remediation and relevant integration effects are judged.
- **Legacy analytics exception URLs (`outreach_status`, `drafts`, `unassigned`, `run_status`):** inspected rather than silently waived. `overviewPage` constructs old queue fragments but its final body at `src/server/pages/overview.ts:332` renders only the new goal command/register; `/operations` and the fallback `/` both use that body. Thus these fragments are not current reachable UI controls. The analytics API still carries legacy hrefs, but current workspace uses the new shared queue/history. No new F08/F10 blocker is asserted for dormant links; if that surface is restored or a real consumer is identified, its filters must be repaired. Registry copy should describe this limitation accurately.
- **General account/brand/date picker expansion and other unrelated unfinished features:** the plan requires task/account scope preservation and the specified contact/content controls, not implementation of every item in the repository's unfinished registry. Existing scope links were reviewed; no unrequested picker redesign is required.
- **Automatic recovery/expiration of an interrupted outreach send reservation:** deliberately fail-closed per T6's explicit report. An audited administrator reconciliation remains required; automatic unlocking would risk duplicates and is not requested here.

### Assessment

**Ready to merge? No — fixes required.**

**Reasoning:** Most task implementations and their previously reviewed corrections align with the plan, but the reply message path still breaks review-only approval and delivery safety, and direct goal discovery can override confirmed query scope. These are local actionable omissions, distinct from the honestly unverified live-channel/deployment gates. The three findings above were sent to root and accepted for remediation; this verdict does not claim that later fixes or final acceptance are complete.


## Scoped correction review — `fcef18c..c5784ce`

Reviewed the full correction diff, final-fix brief/report, exact skill/API/UI callers, shared lock and new regression assertions. Root explicitly resolved the brief's AUTO wording: preserve the baseline's no-auto-send behavior; no automatic sender is required or restored. Reported verification (137 focused/E2E tests, typecheck and direct-goal red/green) was inspected, not redundantly rerun. Root is executing the full gates and Computer Use independently.

### Original findings

1. **ADDRESSED — reply delivery safeguards.** `sendReply` requires saved exact-content/account approval, re-reads business state after the asynchronous capability probe, runs guards, and persists a reservation before the external call. Empty/whitespace receipts, unknown results and throws remain unsent and block reapproval/resending. Active reservations block manual registration. Both outreach and reply submissions call the same durable account-exclusion guard. Fresh-runtime, both cross-path orderings and stale-text assertions cover the original integration gap.
2. **ADDRESSED — review-only approval.** `approveReply` no longer probes/sends and persists approval atomically with edited text. Separate exported/skill/API/UI `sendReply` is the sole reply-provider call. Available/unavailable provider tests place approval in ready without sending. Legacy approvals lacking exact-content authority cannot send until reviewed again.
3. **ADDRESSED — confirmed goal-only discovery.** Persisted confirmed queries take precedence, including an empty array; rebuilding defaults is reserved for unconfirmed legacy goals. Tests observe actual fake-provider calls with stale default rows and additions/removals; the supplied red/green demonstrates the regression fails against the previous expression.

### Remaining issue

**[P2] Hide manual-send prompts and disable the newly added send action when reply delivery is uncertain.**

- Files: `src/server/pages/conversations.ts:358`–`:360`; `src/server/conversation-js.ts:205`–`:210`.
- `draftEditor` unconditionally renders “复制文字” and “去小红书粘贴” even when `replyState` is uncertain or submitting. The new active-submission state only disables manual registration; the prominent copy/paste affordance still guides a human toward a second real send. This is inconsistent with the existing corrected outreach editor, which suppresses normal copy/paste/send controls for unknown/in-progress delivery.
- In addition, the revised client adds an independent send button but its uncertain-response cleanup still disables only the old approve button. A timeout/invalid response restores the send button and calls `sync`, which can also enable manual registration, despite displaying “发送结果待确认”. Server safeguards prevent duplicate provider calls, but cannot prevent a human following the manual paste instruction; the user should not be encouraged to attempt another action while the result is unknown.
- Fix: suppress copy/paste/send controls for persisted unknown/in-progress replies; keep only verification and completed-unknown reconciliation. After a client-side uncertain send response, disable send and manual registration until a refresh reveals the durable state; preserve the existing guard as authoritative. Add rendered unknown/submitting assertions and an actual client-handler regression for a failed/malformed send response. Do not add automatic retries or unlock reservations.

### Declined to judge — scoped follow-up

All original external capability, production, independent Computer Use and dormant legacy-API scope limits remain unchanged. The unfinished-registry correction now accurately describes dormant analytics URLs. No additional behavior was silently set aside in this correction pass.

### Updated assessment

**Ready to merge? With fixes — the remaining P2 reply UI integration above must be corrected.**

The three original implementation findings are addressed, and no new server-side delivery or discovery regression was found in this scoped review. Complete the small uncertain-state UI correction and root's final tests/browser gate before treating the remediation as finished; real delivery/receiving/deployment remain unverified external gates.


### Additional scoped UI finding confirmed by root Computer Use

**[P2] Explicit reply send silently succeeds as a no-op when the probed capability is unavailable.**

- File: `src/skills/sales/conversation/index.ts:431` (the non-AVAILABLE early return), with `src/server/pages/reply-state.ts` and the reply send handler as callers.
- Root's local simulation browser check approved a reply, then confirmed the separate send action. The POST succeeded but the page remained unchanged with the same send action. Code inspection confirms the non-AVAILABLE branch returns the unchanged draft without persisting capability/reason or returning a distinct actionable outcome. The read model consequently keeps reporting only approved/ready.
- Fix: preserve the no-send outcome while exposing the actual capability state and humanized next step (manual sending when unavailable, account repair when authentication is required, detection/verification for unknown). Persist evidence or return a meaningful guarded action result that both UI and reload can consume; do not label this attempt as delivered or unknown-after-submission when no submission occurred. Test unavailable, requires-auth and review/unknown capability states and verify the browser no longer reports a successful invisible operation.
- This finding is accepted by root for the same bounded correction dispatch. It supplements the previous P2 uncertain-controls finding, not the resolved original delivery-safety finding.

Root reports the pre-UI-correction full suite passed 1711/1711, integration 161 and E2E 6. These results establish that revision's gate only; affected checks and final acceptance must be refreshed after the UI corrections. **Current verdict remains With fixes.**


## Final scoped UI correction review — `c5784ce..5c63905`

Inspected the exact nine-file correction, updated final-fix report, renderer/read model, complete client action handler and batch-refresh caller, capability-evidence handling, and new tests. The reported 146 focused tests/typecheck/diff check were reviewed; no full suite was rerun in this read-only review.

### Closure

- **ADDRESSED — uncertain reply controls.** Persisted unknown/submitting replies omit copy/paste and explicit-send actions. In-progress registration stays disabled on initial render; completed unknown permits guarded reconciliation. A client request with no trustworthy result sets a sticky freeze, disables all delivery/registration controls, hides/removes paste links, keeps text read-only and requires refresh. The real-script VM test checks a second click cannot issue another request after network failure.
- **ADDRESSED — capability refusal feedback.** The early-return branch records `reply.send_unavailable` with status/reason/check time and `submitted:false`. Reload displays the humanized unavailable/login-required/review-required result and account repair/recheck next step rather than suggesting delivery or unknown-after-submission. This non-submitted evidence does not erase exact-content approval, so later explicit rechecking can succeed. The skill regression verifies zero sends when refused and a subsequent confirmed send when capability becomes available; rendered tests cover all three refusal statuses.
- **Original findings 1–3 remain ADDRESSED.** These UI corrections do not reopen the guarded provider path or weaken the confirmed-query scope fix. The no-auto-send baseline remains intact.

### Minor observation (nonblocking)

**[P3] Preserve the rendered submitting registration disable during batch refresh.** `src/server/conversation-js.ts:153` derives the manual-registration disabled state from changed text/busy/client-uncertain only. The batch success refresh calls `sync` for newly rendered drafts at approximately line 102; for an unrelated persisted submitting draft this can reset its server-rendered disabled registration button. The durable backend guard still rejects registration, and its copy/paste/send controls remain absent, so this cannot cause a duplicate send or false registration. Consider carrying the submitting state into the DOM and retaining that disabled condition in `sync`. This was sent to root as an optional polish correction, not a new P1/P2 blocker.

### Declined to judge

No new behavior set aside in this correction. The previously enumerated external live delivery/receiving/Go dependency/production gates and independent root Computer Use boundary remain. No live send or production readiness is inferred from code-review approval.

### Final assessment

**Ready to merge? Yes, from code review — subject to root's final automated and Computer Use gates.**

All five mandatory findings (three original and two UI follow-ups) are addressed. No remaining P0/P1/P2 code finding was identified in the scoped fixes. Earlier “No/With fixes” sections are retained as historical review records and are superseded by this final assessment. This approves the remediation code, not unverified real sending, receiving or deployment.


## Final P3 scoped review — `e1e2ede..81d1a36` (product `556e896`)

**P3 ADDRESSED.** Inspected the exact product/test diff and final-fix report. The renderer now carries the authoritative `state.submitting` flag as `data-reply-submitting`. Client `sync` includes that flag when deriving manual-registration availability, so batch projection replacement preserves the active submission lock. The click entry independently refuses a submitting draft even if a stale/programmatic invocation bypasses the disabled button. Completed unknown outcomes carry `false`, retaining the intended verification/manual-reconciliation flow without enabling an external send.

The regression executes the actual batch applied/blocked refresh path and subsequent `sync` for both active-submission and completed-unknown variants. It also invokes the click handler with the disabled property overridden and verifies only completed unknown opens reconciliation, with no extra request. Renderer assertions connect the persisted evidence to the DOM marker. Accepted reported verification: 58 focused tests, typecheck, diff check and targeted red/green passed. No redundant suite rerun, product edit, external call or delegation occurred in this review.

**No new actionable finding in this bounded correction.** Only renderer/client guards and their tests changed; server reservation, submission and reconciliation authority remain intact. No additional behavior was declined in this pass. Previously enumerated external/live/deployment limitations remain unchanged; root is separately exercising real batch refresh in the local simulation browser.

**Final assessment: Ready to merge from code review. All recorded P0/P1/P2/P3 findings are resolved.** This supersedes the earlier nonblocking P3 residual note; completion of root's independent acceptance gate is not asserted by this review.
