# outreach

## Responsibility
Turn an assigned, qualified lead into ONE personalized, compliant private message from its owning Xiaohongshu
account, and carry it through review → provider send or human send (spec §12, ARCHITECTURE §6 / §8 C2 / §10.4).
The message answers what the user's real public signal asks about (置换, 贷款, 价格, 现车, 两款车怎么选, 看车…) the way a
salesperson types on a phone: who I am in a few words, what you asked about (named, never read back: no note title,
no quote of their own words), the store's answer, one question that moves things on. The signal itself is kept as
evidence (`public_signal`). It only states dealership facts retrieved from Dealer Brain (`answerFact`) with FactRefs. It never
claims `SENT` without a provider-confirmed message id.

## Owning agent
`outreach-agent`

## Inputs
- `prepareOutreach(ctx, leadId, {kind?, actor?})` — lead with an ACTIVE assignment and stage ≥ ASSIGNED.
- `approveOutreach(ctx, outreachId, actor, editedMessage?)`, `sendOutreach(ctx, outreachId)`,
  `markOutreachSentManually(ctx, outreachId, actor)`, `cancelOutreach(ctx, outreachId, actor, reason)`.
- `runSendGuards(ctx, {lead, account_id, message, fact_refs, kind, human_approved?, capability, outreach_id?})`.
- `listOutreachQueue(ctx, {dealer_id, statuses?, account_id?, limit?})` — console review/manual-send queue.
- Skill `outreach`: `{action: 'prepare'|'approve'|'send'|'mark_sent'|'cancel', lead_id?, outreach_id?, kind?, actor?, edited_message?, reason?}`.

## Outputs
`Outreach` rows (message, personalization evidence, fact_refs, guard_results, approval_policy, capability_status,
status, provider_message_id, blocked_reason, approved_by/at, sent_at, sent_by, engine). Queue items add lead summary
(score, tier, stage, data_mode, actor_type), owning account, original signal with source URL, copy-ready text,
Chinese step-by-step manual-send instructions, and the store's own DM channel (`send_channel`, `workbench_url`).
The steps follow `dealer.settings.dm_channel`: 小红书 App (default) or the 专业号 workbench at `PRO_WORKBENCH_URL`
(`https://pro.xiaohongshu.com/im/multiCustomerService`). Both end with a human sending and registering it — the
channel changes wording and a link, never who sends.

## Validation & guarantees
- Composer (`composer.ts`): persona voice per account type (official / salesperson / model_specialist / local_guide /
  customer_story; the store is 「城市+品牌」, never its registered name; creator accounts name the store instead of
  saying 「店里」); inventory / offer / highlight phrases copied from `answerFact` claims, offers said by type
  (置换 / 贷款), no stock disclaimers or catchphrase signatures; ends on one question; ≤ 300 chars (optional parts
  dropped by priority).
- `sendOutreach` stores the recipient's avatar on the lead when the send channel saw it and the lead had none.
- `sendOutreach` marks `SENT` only with a provider-confirmed message id. Where DM sending is enabled
  (`XHS_DM_SENDER`), that id is the message read back in the conversation; an unknown outcome keeps the outreach
  APPROVED with `DM_SEND_UNKNOWN_MARK` in `blocked_reason` and is never sent again automatically.
- Optional LLM refinement only when `ctx.llm` is AVAILABLE; accepted only if every fact claim survives
  verbatim, `verifyClaims` and `checkPlatformRules` pass and no contact info appears — else the rules text is used.
  The generation decision records `llm_unavailable | llm_used | llm_rejected: …`.
- Guards in §6 order: ownership · negative_feedback (global suppression, lead suppressed, not_interested evidence or
  inbound refusal, LOST) · duplicate (another live first touch from ANY account; DB unique index race → BLOCKED) ·
  previous_contact (first touch after any sent touch / an inbound reply; follow-up spacing and unanswered-touch limit) ·
  account_health (`isAccountOperable`) · rate_limit (dealer-local daily limit, min interval) · factual_verification
  (`verifyClaims` for the sending account's store) · platform_rules (`checkPlatformRules` dm + near-duplicate ≥ 0.85
  against the account's last 50 messages) · approval_policy · provider_capability.
- Status: blocking failure → BLOCKED; review failures → READY_FOR_REVIEW; all pass (AUTO, score ≥ auto_send_min_score,
  capability AVAILABLE) → sent immediately. Provider ok with id → SENT + lead CONTACTED; unknown outcome / retryable →
  stays APPROVED with the reason; non-retryable failure → FAILED. Capability not AVAILABLE → APPROVED awaiting manual send.
- `markOutreachSentManually` re-runs guards; any blocking failure marks the row BLOCKED and throws `PolicyError
  outreach_blocked`. Success → SENT_MANUALLY, `sent_by`, lead CONTACTED.
- Decisions `outreach_generation` and `outreach_guard`; audit events `outreach.prepared|blocked|approved|sent|
  sent_manually|send_failed|awaiting_manual_send|cancelled`; `refreshNextAction` after every change.

## Runtime entry points
Operator workflows after `assignLead` (lead discovery / signal processing), console outreach queue actions
(审核通过 / 已在小红书发送 / 取消), skill `outreach`. Follow-ups come from the `follow-up` skill.

## Failure modes
- `PolicyError no_active_assignment | lead_not_assigned | outreach_not_reviewable | outreach_not_approved |
  outreach_not_sendable | outreach_blocked | outreach_already_sent`; `NotFoundError`; `ValidationError` (actor/reason/kind).
- Provider exceptions in capability checks become UNAVAILABLE (never assumed AVAILABLE).
- Facts missing in Dealer Brain → the message simply omits them (e.g. "车源我再帮您确认"), never invents them.

## Tests
`node --test test/unit/outreach/*.test.ts` — review path with send capability unavailable, provider send with
simulated capability, AUTO policy, suppression, cross-account duplicates, ownership, rate limit, invented price and
"加微信" edits, manual send accountability, persona differentiation without parroting the customer, LLM validation fallback,
follow-up timing/limits/idempotency, queue contents.

## Worker responsibilities and account resources
See `ARCHITECTURE.md` §10.8 and `src/operator/account-duties.ts`. Worker tasks require explicitly assigned responsibilities and an authorized account from the same dealer. Accounts remain shared identity/session resources; their legacy duty fields are compatibility metadata. Ordinary business entry points retain their existing identity, capability and review guards. Workers V1 cannot send messages, reply, like or publish, regardless of assigned responsibility.

## Mandatory human review for private messages (supersedes legacy AUTO behavior)
Generating outreach or processing an inbound message only creates an unsent draft, even when stored policy is AUTO.
DISABLED remains blocking. Outreach approval records the human reviewer and does not send; sending requires a
separate explicit action. Legacy policy:AUTO approvals cannot send until reviewed again by a human. Conversation
reply submission requires review and explicit confirmation in the console. No generation, polling, or scheduled
workflow may send a private message as a side effect. Existing content publication policies are unchanged.

## Durable single-send reservation (T6)
After awaiting capability, `sendOutreach` rechecks the complete reviewed row and reruns guards using current lead
state. A synchronous SQLite transaction reserves it before calling the provider, refusing another submission on
the same outreach/account. Approve/edit/cancel/manual registration refuse an active durable reservation.
Exceptions, receipt-free success and review-required results are unknown, not retryable: the marker cannot be
cleared by reapproval/editing. Completed unknown attempts allow human verification followed by manual
registration or cancellation after confirmed non-delivery. A process crash leaves the in-progress reservation
locked; no automatic unlock or recovery UI is implemented. Administrator investigation and an audited repair
are required after establishing helper termination and the real conversation outcome.

The bundled Go sender has no verified acceptance receipt protocol and reports submitted sends as unknown; a
matching DOM node or synthetic timestamp id is never treated as a receipt. Receiving new messages remains
unimplemented. These safeguards are tested locally; no live sending/readback/receiving capability is claimed.

## Batch review (T5)
`outreachReviewToken(row)` returns the opaque complete-row snapshot for the console.
`reviewOutreachBatch(ctx, dealerId, items, action, actor)` accepts 1–50 unique items with
`id`, `expected_updated_at`, `snapshot_token`, and action `approve|reject`. It preflights all
existing ids for dealer ownership before any write, then validates each current snapshot/state.
Approval reuses guards and never sends; rejection only cancels unreviewed drafts. Partial results
are ordered `applied|unchanged|conflict|blocked|not_found`; foreign-dealer batches reject entirely.
Optional expected versions on approve/cancel provide stale protection; full-row tokens catch
same-timestamp edits. Approval also rechecks inside its synchronous transaction. Old replay
snapshots conflict; unchanged current processed rows produce no write/audit. Unknown outcomes
and in-progress sends cannot be batch reviewed or cancelled. Test: `test/integration/outreach-batch.test.ts`.

Before provider submission, outreach and conversation replies share `requireAccountSendIdle` inside the synchronous durable reservation transaction. A pending reply reservation survives runtime restart and prevents outreach on that account until reconciliation; no process-local mutex is relied on.

## Explicit automatic follow-up exception (2026-11-02)
The user's explicit request removes routine per-message human review only in opt-in automatic mode,
superseding the mandatory-review/generation-never-sends statements above for this mode. See
`ARCHITECTURE.md` “Explicit automatic customer follow-up” for the binding APIs and complete safety contract.
Default disabled mode preserves existing explicit review/send. `DISABLED`, all non-review guards, actual
receipt requirements, durable send exclusion and unknown-outcome human reconciliation remain mandatory.
Machine authorization uses `automatic.authorized` with `human_approved:false`, never human approval events.
Fresh preparation/inbound dispatch occurs after synchronous transactions; inbox batches finish before dispatch.
The fixed persisted activation epoch excludes historical drafts/source signals/inbound. `automaticMessageEligibility`
is read-only; automatic eligible work is follow-up work rather than a human approval queue. Helpful replies can
politely ask once whether a customer wants adviser follow-up through the existing conversation; no
unsupported contact card is promised. A durable semantic grounding marker counts only delivered invitations
and survives 你/您 wording. Customer contact/refusal stops invitations while later questions continue. Missing/conflicting sources and non-question handoff reasons still require a human.

`startFollowup` uses guarded first-touch preparation with a final transactional
prior-record check. It returns an existing thread or a blocked reason where
appropriate. New automated drafts wait for normal guarded dispatch. The explicit
action leaves pre-cutover outreach and unknown receipts excluded.
