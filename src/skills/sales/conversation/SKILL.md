# conversation

## Responsibility
Handles every direct-message reply from a (potential) customer and keeps the AI's part of the conversation short,
factual and compliant (spec §13):
- `processInboundMessage` stores the reply (conversation per lead × account), merges it into the lead as a `reply` signal
  (a user who writes to us first becomes a lead), moves the lead to REPLIED, extracts intents and slots
  (`conversation/nlu.ts`), and then:
  - refusal (`not_interested`) → global do-not-contact via CRM `suppressContact` (every account's pending outreach is
    cancelled, conversations closed, no reply drafted);
  - voluntarily provided phone / WeChat → `lead.contact` + CONTACT_ACQUIRED;
  - appointment intent → `upsertAppointment` (time resolved in the dealer timezone) + APPOINTMENT;
  - `qualifyLead` after every reply;
  - a reply draft built ONLY from Dealer Brain answers (`answerFact`: inventory, price + cash offers, finance, lease,
    trade-in, model highlights; store address/hours for visits — never the store phone), in the owning account's persona
    greeting, ≤ 300 characters, verified with `verifyClaims` and DM platform rules.
- Hands the conversation to a human (`needs_human`, `status handed_off`) when the reply reached a non-owner account,
  contains bargaining/complaints, the manual-mode AI turn limit (`max_ai_conversation_turns`) is reached, the lead is closed, the user is
  on the do-not-contact list, or the draft fails verification.
- `approveReply` / `markReplySentManually`: the REVIEW_REQUIRED path. `pollInbox`: provider inbox polling.
- `ingestJuguangLeads`: 聚光「私信API对接」lead records → leads with voluntarily provided contact.
- `listConversations`: console list (needs-human first).

## Owning agent
`conversation-agent` (skill category `sales`).

## Inputs
- `processInboundMessage(ctx, {account_id, platform_user_id, username?, content, received_at?, provider_message_id?, source: 'provider'|'manual', actor?})`
- `approveReply(ctx, messageId, actor, editedText?)`, `markReplySentManually(ctx, messageId, actor)`, `pollInbox(ctx, accountId, {respectBackoff?})`
- `ingestJuguangLeads(ctx, leads: JuguangLead[], {dealer_id, actor})`, `listConversations(ctx, {dealer_id, needs_human?, account_id?, limit?})`
- Skill input `{action: 'process_inbound'|'poll_inbox'|'approve_reply'|'mark_sent_manually', …fields of the chosen function}`.

## Outputs
- `InboundResult {conversation, message, lead, intents, slots, reply_draft, actions, duplicate}` — `actions` lists what
  happened (`lead_created`, `stage:REPLIED`, `contact_suppressed`, `contact_acquired`, `appointment_proposed`,
  `sales_qualified`, `handoff:<reason>`, `reply_drafted`, `reply_sent`, `duplicate_ignored`).
- `approveReply` / `markReplySentManually` → the updated `ConversationMessage`.
- `pollInbox` → `{status, processed, reason, deferred?, coverage?}`; `ingestJuguangLeads` → `{created, updated, suppressed_skipped, rejected}`.
  Live coverage separates discovery (including the rendered stranger-folder view) from individual completed
  history reads. A discovery-only result keeps the account hold and is recorded for the console.
- Rows: `conversations`, `conversation_messages` (inbound `received`; outbound `draft` → `sent` | `sent_manually` with `sent_by`),
  lead signals/stage/contact, appointments; `agent_decisions` of type `conversation_reply` for every processed inbound message
  (inputs, intent evidence with verbatim quotes, draft text, FactRefs, verification result, auto-send outcome);
  audit events `conversation.message_received`, `lead.contact_acquired`, `reply.approved`, `reply.sent`, `reply.send_failed`,
  `reply.sent_manually`, `inbox.polled`, `lead.juguang_imported`.

## Validation & guarantees
- Inputs validated (`v.*`); timestamps normalized to ISO; our own managed accounts can never be treated as customers.
- Idempotent: a repeated `provider_message_id` (also under a UNIQUE race) or the same manually entered text within two
  minutes returns `duplicate: true` without writing.
- A reply is `sent` ONLY with a provider-confirmed message id. Approval always keeps the
  draft as `draft` (with a `reply.approved` audit event, since `MESSAGE_STATUSES` has no approved state) and a human
  records `sent_manually`. Generation never auto-sends.
- Before approving or recording a send the blocking checks are re-run: do-not-contact, ownership (active assignment),
  blocking account health, `verifyClaims` against the draft's FactRefs (edits that add unverifiable numbers are refused) and
  DM platform rules (no phone / WeChat / QQ / links).
- Dealer facts come only from Dealer Brain rows; missing facts are stated honestly by `answerFact` text; landing prices are never
  computed; times containing digits are not echoed into replies (a human confirms them).
- DNC is global (`contact_suppressions` unique per platform user). 聚光 records of suppressed users are skipped.

## Runtime entry points
- Workflow `reply_processing` and the independent sales inbox loop use the guarded provider read and respect account backoff.
- Console 对话 page: manual entry of replies a salesperson received in the Xiaohongshu app (`source: 'manual'`),
  approve / edit / "我已在小红书发送".
- `POST /webhooks/juguang` → `parseJuguangLeadPush` → `ingestJuguangLeads`.

## Failure modes
- Unknown account / lead / message → `NotFoundError`; invalid input → `ValidationError`.
- Managed-account sender → `PolicyError('managed_account_identity')`.
- Approve/send of a non-draft → `PolicyError('reply_not_pending')`; suppressed → `contact_suppressed`; wrong account →
  `not_owner`; blocked account → `account_blocked`; failed checks → `reply_verification_failed` (nothing written).
- Provider send failure → message stays `draft`, `reply.send_failed` audit event with the provider reason.
- `pollInbox` reports a safe reason for failed reads. Partial ingestion returns `UNAVAILABLE` and counts the messages that committed.

## Tests
`test/unit/conversation/conversation.test.ts`: verified price and inventory drafts (白外红内 35L from inventory rows), global
suppression cancelling another account's pending outreach, contact acquisition, appointment with Asia/Shanghai time,
duplicate provider ids, non-owner hand-off, turn limit, honest `pollInbox` with the unavailable provider and the scripted
simulation inbox, approve / edit refusal / manual send / provider send, AUTO policy send, 聚光 intake, listing and the skill wrapper.

## Worker responsibilities and account resources
See `ARCHITECTURE.md` §10.8 and `src/operator/account-duties.ts`. Worker tasks require explicitly assigned responsibilities and an authorized account from the same dealer. Accounts remain shared identity/session resources; their legacy duty fields are compatibility metadata. Ordinary business entry points retain their existing identity, capability and review guards. Workers V1 cannot send messages, reply, like or publish, regardless of assigned responsibility.

## Mandatory human review for private messages (supersedes legacy AUTO behavior)
Generating outreach or processing an inbound message only creates an unsent draft, even when stored policy is AUTO.
DISABLED remains blocking. Outreach approval records the human reviewer and does not send; sending requires a
separate explicit action. Legacy policy:AUTO approvals cannot send until reviewed again by a human. Conversation
reply submission requires review and explicit confirmation in the console. No generation, polling, or scheduled
workflow may send a private message as a side effect. Existing content publication policies are unchanged.

## Console queue semantics
The server's read-only `message-queue.ts` classifies each outbound message. Draft replies without audit evidence
need review; approved manual replies need sending; confirmed retryable failures are failed; unresolved attempts
need human reconciliation. Closed conversations and suppressed leads contribute no active reply work.
Inbox tabs count conversations, whereas the workspace and Rovi count individual work items. This projection
does not change approval/send guards or authorize a send.

## Contact provenance and corrections
Inbound and 聚光 writers reuse CRM `updateLeadContact`. Per-field source preserves the phone's original message
when WeChat arrives later; imports use import provenance and never claim a conversation message. Operator-cleared
or replaced values are not automatically restored. Ambiguous correction wording or multiple phone candidates hand
off with “联系方式需核对” while retaining original evidence; NLU recognition remains unchanged. Contact badges and
filters derive from actual current fields, independent of the forward-only attained stage. Manual corrections use
PATCH `/api/leads/:id/contact?dealer=...` with explicit null clears, reason, expected_updated_at and the additive
expected_contact_version returned as contact_version by lead GET/PATCH. See ARCHITECTURE for the full contract.
Phone ambiguity uses `contactPhoneCandidates(text)` from conversation/nlu.ts, sharing the exact existing phone
pattern and text/digit normalization. Distinct formatted numbers require review; one normalized phone repeated as
WeChat is unambiguous. This helper does not change accepted phone recognition.

## Explicit reply delivery safety
`approveReply` is always review only, binding exact content and account in audit; `sendReply(ctx, messageId, actor)` (skill action `send_reply`, POST `/api/messages/:id/send`) alone submits. It revalidates current draft, approval, ownership and facts after capability checks. Both DM paths share durable account exclusion. Active submissions block review and manual registration; unknown/receipt-free/thrown submissions block further send/review until human reconciliation. No automatic send behavior is restored.

If explicit send capability is unavailable, `reply.send_unavailable` records status, reason, check time and `submitted:false`; approval remains valid and a later explicit send rechecks capability. This event is never a delivery attempt or uncertain delivery. Console copy distinguishes unchecked, login required and temporarily unavailable capability. Unknown/submitting drafts hide copy/paste; a browser request with an unknown outcome freezes all draft delivery controls until refresh.

## Recoverable inbox ingestion (migration 23)
`pollInbox` keeps `{status, processed, reason}` and can return provider coverage for a live scoped read. `inbox_poll_checkpoints` stores each account's
last fully processed batch watermark. An ingestion failure leaves that watermark unchanged, even if later
messages succeed. Polls replay five minutes before the saved message timestamp; empty polls never advance to
wall-clock time. Legacy messages do not imply a successful checkpoint. Providers must return the complete
requested interval; this bounded overlap cannot discover arbitrarily delayed messages older than the window.

Each inbound is processed in one synchronous SQLite transaction, including lead/signals, contact, drafts,
qualification, suppression and audits. A failure rolls everything back for that message so replay can retry.
The public function remains async, but its transaction must contain no asynchronous calls. Successful messages
in a partly failed batch remain committed. Pre-migration partial messages are not automatically reconstructed:
their existing IDs remain duplicates because the historical completion state is unknown.

Raw provider message IDs remain unchanged. `provider_account_id` scopes the database UNIQUE index; migration
backfills it from each conversation, including legacy sent messages. All conversation ingestion and explicit
send writers populate the scope. Duplicate lookup also resolves account and customer through the conversation;
a same-account ID attached to another customer or direction fails closed. Wrong-account inbox rows are rejected.
Manual entry without a provider ID retains its two-minute text duplicate behavior.

Overlap duplicates never re-extract or restore contact. When recovering an older failed message, contact extraction
cannot overwrite newer per-field customer evidence or operator correction timestamps; the original message and
its extracted slots remain evidence. CRM rejection history remains authoritative. Ingestion stays separate from delivery.

Regression coverage: `test/unit/conversation/inbox-recovery.test.ts` covers late processing failure rollback and
recovery, overlap/equal timestamps, account collisions and identity conflicts, legacy migration, wrong-account
rows, no automatic sending, operator corrections, and newer-contact preservation during recovery.

## Durable customer memory and grounded question outcomes (migration 24)
`getConversationMemory(ctx, conversationId)` exposes current slots, sourced preference history, all
questions and explicit handoff status. `resolveConversationHandoff(ctx, conversationId, actor, note)`
and `reopenConversationHandoff(...)` persist and audit ownership of human follow-up. Both require
nonempty actor/note; callers must scope conversation IDs to their authorized dealer. Resolution never
marks a question answered, authorizes a stale draft or sends anything.

Questions keep original message ID/text/context and timestamps. `ready` means a sourced answer is in
an unsent draft; `answered` requires confirmed/manual delivery retaining the response; `missing`,
`clarify`, `conflict`, `open` and `deferred` remain outstanding. New inbound defers earlier unsent
answers rather than deleting questions. Model correction clears trim/year; budget and charging
corrections replace current preferences. Customer contact does not end question handling. Late recovery
retains historical questions without rewinding current context or drafting an obsolete response.

Each new draft binds its source inbound and memory version in `grounding`; retrieval snapshots preserve
exact passages and document revisions/source locators. Managed knowledge uses `retrieveKnowledge`
with current brand/model/year/trim/region. Price/stock/financial facts use `answerFact`. Managed conflict
and clarification cannot fall back to vehicle FAQs. Missing or contradictory evidence creates an
honest follow-up and actionable human summary. Unknown question wording remains explicit work.

Approval/send reruns current-context retrieval and compares IDs and exact quotes, in addition to the
existing verifier. Later inbound or changed/expired evidence makes a draft stale. Unknown delivery
attempts remain protected and reconcilable; freshness never removes an attempt or automatically retries.
Tests: `test/unit/conversation/memory.test.ts`, existing conversation/recovery suites and
`test/integration/conversation-memory.test.ts` cover correction, multiple questions, contact follow-up,
scoped evidence, stale drafts, restart persistence and historical unknown-result reconciliation.


### Final boundary contracts
Initial memory may use the same dealer/lead's retained public post/comment signals, extracted from original
customer text in chronological order before the new inbound creates a signal. Optional `initial_signals`
records signal ID, timestamp, original text and extracted slots; these are never fabricated inbound history.
Only carried vehicle/brand context is seeded; a later unsupported signal clears it. Merged lead intent and
another account's reply signals are not seeds. Existing memory is never re-seeded after corrections.
Explicit rejected model/year/trim/use/competitor values are removed; ambiguous replacements leave a cleared
value and durable `clarification_fields` until supplied. Vehicle questions requiring those fields cannot
retrieve an arbitrary replacement. Charging polarity resolves current clauses before historical conditions.
Handoff `reasons` preserves non-question triggers. Its summary includes all unresolved work with original
context and next actions, including unsent prepared answers. Resolve/reopen refreshes the worklist without
marking questions answered. Evidence consumers locate grounding by question ID, separately from delivery
`question_ids`/`draft_id`; unresolved evidence must never be added to answer eligibility just for display.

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

Fresh provider inbound also invokes account-assignment `assignInboundReceiver` inside the ingestion transaction
after refusal/stale-context handling. A new or existing unowned same-dealer customer is assigned to its active
sales receiver; `receiver_assigned` appears in actions. Manual/historical/duplicate input, DNC/refusal, terminal
leads, closed conversations, worker scope and inactive/removed/non-sales receivers do not establish ownership.
An existing owner is never replaced. The normal assignment audit/decision and orphan-outreach cancellation
commit or roll back with the inbound; delivery remains after commit and behind the unchanged ownership guard.
Regression coverage: `test/unit/conversation/inbound-ownership.test.ts` uses truly unseeded first-inbound,
batch overlap, competing receivers, owner/store/cutover/duty/policy boundaries and late-failure rollback.

## Inbox recovery and continued automatic conversations (migrations 26–27)

The live provider read verifies the sender and scoped peers directly. Poll health persists per account with
status, a safe reason, last success, consecutive failures and next attempt. Scheduled reads wait 60 seconds
after the first transient failure, doubling up to 15 minutes. Expired login and safety challenges probe again
after 15 minutes. Verified login makes the next attempt due and preserves the last successful checkpoint.
An explicit poll can bypass the schedule and still performs the same provider checks.

A durable account hold is committed before the provider read. Only a complete batch can advance the checkpoint,
reset health, release the hold and dispatch pending automatic messages. Partial batches commit each successful
message. A restart between those commits preserves the hold and the previous checkpoint until a complete replay.
Replayed provider IDs remain duplicates. Automatic mode skips the legacy lifetime AI turn limit. Manual
mode retains it, and both modes retain existing handoffs and all substantive ownership, refusal and fact checks.

## Peer-scoped live reads and sequence (migration 28)
The live reader's additive coverage identifies the requested, checked and failed peers, with each checked
peer's completion time. It reports known-peer discovery only. Up to three peers are attempted per call, and
automatic dispatch immediately considers the checked peers after ingestion. Durable
`inbox_peer_health` gates each automatic recipient independently, including before the first poll;
freshness expires after five minutes. Unknown/auth/challenge errors invalidate every peer. Checking
B never releases A; successful ingestion for B can proceed while A remains held. Simulation retains
legacy account-batch behavior. The replay checkpoint remains the observation watermark.
`inbox_message_order` separately retains verified decimal StoreID and observation time. Polling sorts
per peer by StoreID, memory compares persisted sequence for late recovery, and duplicate replay may
attach newly verified sequence evidence without repeating business effects. See ARCHITECTURE.md's
migration 28 contract for the transport, lock and first-touch limitations.


The account and conversation pages disclose historical per-customer successful reads and the earliest retry
allowed by the account backoff. The account scope is known customers only. A previous successful timestamp is
not current freshness or evidence that the full inbox, including unknown customers, was read.


## Discovered peers and first-read history (2026-11-03)

The live reader can return unknown customers from authenticated partial conversation-list discovery;
`pollInbox` routes these through the existing atomic inbound lead creation and receiver ownership rules.
Scope remains partial, with separate stranger-folder coverage explicitly unverified. No seed lead is needed.
Validated platform `created_at` supplies `sent_at` while `observed_at` supplies replay/checkpoint ordering;
first recent inbound may follow automatically under the unchanged activation cutover and delivery guards.
For unknown/malformed/future platform times, `history_baseline` stores first complete-thread history without
assignment, appointment or drafting. Contact/refusal still apply; historical questions remain deferred.
Timestamp-less later StoreIDs carry `history_after`, the prior complete read. Automatic handling requires
this lower bound strictly after activation, including across restart. Audit evidence links message and
source signal exclusions so later automatic reply/outreach preparation cannot revive baseline history.


Active inbox scheduling distinguishes real current work from imported conversations. The runtime supplies a
validated subset of known peers with recent non-baseline provider inbound or current post-cutover pending
replies. Three-peer batches reserve active, newly observed/message-changed and fair backlog capacity, with
separate durable cursors. Historical lead creation alone never makes a peer active. Discovery metadata is only
a scheduling hint; message identity/history/cutover verification and per-peer freshness remain unchanged.

Large known scopes use durable account/sender seed windows (migration 29), independently of the browser
discovery cache. Active and historical seeds advance through verified attempts, including local failures;
such progress is separate from both freshness and successful message ingestion. Per-seed replay acknowledgments
are written with the ingestion outcome and do not move on a failed message for that seed. See ARCHITECTURE.md
for the seed limits, fairness and replay contract.
