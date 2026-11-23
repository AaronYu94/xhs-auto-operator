# Architecture & Module Contract

Automotive Xiaohongshu AI Operations & Lead Acquisition System — an AI operations employee for
dealer groups running fleets (5+) of Xiaohongshu (小红书, "XHS") accounts.

This file is the **binding contract** between modules. Signatures here are the public API other
modules import. Additive changes (new optional params, new exports) are fine; breaking changes
must update this file and every caller.

---

## 1. Stack & conventions

| Concern | Decision |
|---|---|
| Runtime | Node ≥ 24 running TypeScript natively (type stripping). **Erasable syntax only**: no `enum`, no `namespace`, no constructor parameter properties, no decorators. Use `as const` arrays + union types. |
| Imports | Relative imports MUST include the `.ts` extension. Type-only imports use `import type`. |
| Persistence | `node:sqlite` via `src/db/database.ts` (`Db`, typed `Table<T>`). Entities are snake_case, 1:1 with columns. JSON/boolean columns auto-converted (`TABLE_META`). |
| Transactions | `ctx.db.tx(() => …)` wraps **synchronous** work only. Never `await` inside. Do provider/LLM calls first, then persist in a tx. |
| Time | Always `ctx.clock.now()` / `ctx.clock.iso()` — never `new Date()` / `Date.now()` in business logic (tests use `ManualClock`). Dealer-local dates via `src/core/time.ts` (`localDateKey`, `startOfLocalDay`, tz = `dealer.settings.timezone`). |
| IDs | `newId(prefix)` — prefixes: `grp dlr kn veh inv ofr acc per hlth plan post q run ppost pcmt lead sig lsc asg out conv msg appt cvn trn sup scfg goal wf step sch dec evt cap rb eng rpt usr demo`. |
| Context | Every skill function takes `ctx: AppContext` first (`src/app/context.ts`): `db, clock, audit, xhs, llm, decision, skills, log, runId`. No globals. |
| Validation | `src/core/validate.ts` (`v.object`, …) for skill inputs, API bodies, fixture imports. |
| Errors | `NotFoundError`, `ValidationError`, `PolicyError(code, msg)` from `src/core/errors.ts`. |
| Audit | Important AI decisions → `ctx.audit.decision({...})` (agent, skill, decision_type, subject, inputs, evidence, output, confidence, engine). State changes → `ctx.audit.event({...})`. |
| Tests | `node:test` + `node:assert/strict`. Files `test/unit/**/<name>.test.ts`, `test/integration/**`, `test/e2e/**`. Use `createTestContext()` from `test/helpers/context.ts` (in-memory DB, `ManualClock` at `2026-09-12T02:00:00Z` = Sat 10:00 Shanghai). Run one file: `node --test test/unit/x/y.test.ts`. Typecheck: `npx tsc --noEmit -p tsconfig.json`. |
| LLM | Optional. `ctx.llm.status().status === 'AVAILABLE'` gates use. Deterministic engines are the baseline and must be complete on their own. LLM output is validated (quotes must be verbatim substrings; facts must verify). |
| Language | Generated customer-facing text (posts, outreach, replies) is Simplified Chinese. UI is Chinese-first. Code/comments English. |

## 2. Directory layout & ownership

```
src/
  core/            types.ts ids.ts clock.ts time.ts text.ts validate.ts errors.ts logger.ts      [foundation]
  db/              schema.ts database.ts                                                         [foundation]
  audit/           audit.ts                                                                      [foundation]
  app/             context.ts (foundation) · config.ts bootstrap.ts (wave D)
  domain/          automotive-lexicon.ts                                                         [A3]
  providers/
    xhs/           types.ts unavailable.ts (foundation) · simulation.ts mcp-client.ts
                   mcp-provider.ts juguang-webhook.ts index.ts                                   [A2]
    llm/           types.ts (foundation) · anthropic.ts evidence-guard.ts index.ts               [A5]
  skills/
    registry.ts                                                                                  [foundation]
    index.ts       registers every skill                                                         [D1]
    research/      xhs-research competitor-research automotive-market-research trend-detection   [B3]
    content/       account-strategy content-planning                                             [B3]
                   post-generation content-review publishing engagement                          [C4]
    acquisition/   intent-detection                                                              [A3]
                   lead-scoring                                                                  [A5]
                   lead-deduplication lead-research                                              [B1]
                   automotive-query-generation                                                   [B2]
                   account-assignment                                                            [B5]
                   lead-discovery                                                                [C1]
    sales/         conversation/nlu.ts                                                           [A3]
                   outreach follow-up                                                            [C2]
                   conversation qualification appointment                                        [C3]
    operations/    dealer-brain account-brain account-health                                     [A1]
                   crm compliance                                                                [A4]
                   analytics                                                                     [B4]
                   reporting optimization                                                        [D1]
  operator/        workflow-engine.ts scheduler.ts                                               [A6]
                   goal-parser.ts planner.ts operator.ts workflows.ts                            [D1]
  server/          http server, JSON API, server-rendered UI                                     [D2]
                   UI MUST follow docs/UI_DESIGN.md + docs/design/ui-reference.png (binding visual spec)
  cli.ts                                                                                         [D4]
fixtures/
  dealers/hangzhou-bmw-group.json                                                                [A1]
  xhs/simulation-corpus.json                                                                     [A2]
test/helpers/      context.ts (foundation) · fixtures.ts (A1: loadDealerFixture)
```

Each skill lives in `src/skills/<category>/<skill-name>/index.ts` and exports (a) plain typed
functions for direct use and (b) `export const skill = defineSkill({...})` for the Operator.
Each skill directory has a `SKILL.md` (responsibility, inputs, outputs, validation, runtime entry,
tests) — written by the module owner.

## 3. The two operating loops

```
CONTENT OPERATIONS
 research ─► account strategy ─► content plan (cross-account de-cannibalized)
 ─► post generation (Dealer-Brain facts only) ─► fact review + duplicate review + compliance
 ─► approval policy ─► schedule/publish (provider or READY_TO_PUBLISH) ─► engagement
 ─► performance collection ─► optimization (by leads & sales, not likes)

LEAD ACQUISITION
 dealer goal ─► query generation (5 classes) ─► provider search ─► public posts + comments
 ─► cheap prefilter ─► intent detection (evidence-preserving) ─► signal scoring
 ─► identity resolution / dedup (1 lead per user per group) ─► lead score ─► CANDIDATE/QUALIFIED
 ─► lead research (public profile, authenticity) ─► fleet controller (exclusive owner)
 ─► personalized outreach ─► 10 pre-send guards ─► SENT | READY_FOR_REVIEW | BLOCKED
 ─► replies ─► conversation (intents, slots, fact-grounded drafts) ─► qualification
 ─► contact / appointment ─► visit ─► negotiation ─► WON/LOST ─► attribution & search intelligence
```

## 4. Funnel (CRM) rules — `src/skills/operations/crm`

Stages (order = depth): `DISCOVERED CANDIDATE QUALIFIED ASSIGNED OUTREACH_READY CONTACTED REPLIED
SALES_QUALIFIED CONTACT_ACQUIRED APPOINTMENT VISITED NEGOTIATING WON LOST`.

- Forward moves to any deeper non-terminal stage are allowed (one transition row records the jump).
- Requesting a stage the lead has already reached or passed is an idempotent no-op (`changed:false`).
- `WON` allowed only from `CONTACTED` or deeper. `LOST` allowed from any non-terminal stage.
- `WON` is terminal. `LOST` can only be left via `reopenLead` (operator actor, not suppressed).
- Every change writes `lead_stage_transitions` + `audit_events(action='lead.stage_changed')`.

## 5. Scoring calibration (binding for A3 intent detection and A5 lead scoring)

Weights (max points, sum 100, configurable per dealer in `scoring_configs`):

| factor | max | rule |
|---|---|---|
| explicit_purchase_intent | 25 | `round(25 × detection.strength)` |
| transaction_questions | 15 | 0 questions → 0 · 1 → 12 · ≥2 → 15 |
| model_match | 12 | model stated & dealer carries → 12 · inferred from post context & carried → 8 · comparison involving a carried model → 6 · brand match only → 4 · else 0 |
| inventory_match | 10 | asked inventory & matching in_stock (trim/colour when specified) → 10 · asked & only in_transit → 7 · trim specified & in stock (no inventory question) → 7 · model in stock **only when the signal carries inventory context** (inventory/colour question or a specified trim/colour) → 4 · asked but none → 2 · else 0 |
| location_match | 10 | stated city = dealer city → 10 · stated province = dealer province → 6 · IP 属地 province = dealer province → 5 · else 0 |
| purchase_stage | 12 | awareness 0 · research 3 · comparison 5 · price_shopping 8 · active_shopping 10 · dealer_selection 11 · purchase_imminent 12 |
| recency | 6 | ≤3d 6 · ≤7d 5 · ≤14d 4 · ≤30d 3 · ≤90d 1 · older 0 |
| authenticity | 5 | default 4 · verified real local user 5 · marketing/industry account 0 |
| dealer_relevance | 5 | brand carried → 5 · competitor brand but compares with a carried model → 3 · else 0 |

Non-purchase signals (`is_purchase_signal=false`, incl. prefilter failures):
`score = round((recency + authenticity) × 0.2)` (e.g. "帅" → 2).

Detection `strength` anchors: awareness 0.1 · research 0.2 · comparison 0.4 · price_shopping 0.88 ·
active_shopping / dealer_selection / purchase_imminent 1.0.

Default thresholds: `candidate 20 · qualified 60 · high_intent 80 · immediate 92`.

Reference fixtures (post context "宝马i3现在值得买吗？", dealer 杭州 BMW with white/red i3 eDrive35L in stock, signal ≤3 days old, no IP):

| comment | expected score | tier |
|---|---|---|
| 帅 | 2 (<10) | none |
| 这车后排空间怎么样 | ≈30 (20–45) | candidate |
| 现在优惠多少 | ≈65 (60–79) | qualified |
| 现在i3优惠多少 | ≈69 (60–79) | qualified (≥ previous) |
| 杭州i3 35L落地多少 | ≈91 (85–97) | high_intent |
| 杭州i3 35L白外红内有现车吗？这周想去看看 | ≈99 (≥95) | immediate |

Lead aggregate score = `min(100, max(signal scores re-scored at now) + min(5, 2 × (qualifying signals − 1)))`.
"Qualifying" signals are **purchase signals** (`is_purchase_signal=true`) scoring ≥ candidate; non-signals never add corroboration.

### 5.1 Author roles (binding — fixes docs/PREVIEW_FINDINGS.md F1/F2/F4)

`IntentDetection.author_role` ∈ `asker | owner | creator | marketing | unknown` (`AUTHOR_ROLES`):
- **marketing** — prefilter solicitation / dealer-sales account → `is_marketing=true`, `is_purchase_signal=false`, evidence `marketing_account`.
- **creator** — informational or creator content, typical in posts: 攻略 · 测评/评测 · 体验 · 实拍 · 分享 · 合集 · 干货 · 一次说清 · 必看 · 避坑 · 科普 · 探店 · 整理了 · 给大家 · 粉丝问我 · 开了一周/N天(试驾报告) — and nickname hints (测评/攻略/探店/车评/说车/买车指南) — unless the author ALSO asks a first-person buying question for themself (我想买/求推荐/帮我选 + ？). → `is_purchase_signal=false`, evidence `content_creator`.
- **owner** — purchase already completed: 提车了/终于提啦/已提/提车N个月/车主/开了半年/开了一年/用了N个月/入手了 + past tense, 已经买了/已经提了 (competitor or ours), 人生第一台…提啦 — unless they explicitly shop for another car (换车/增购/再买一台 + question). → `is_purchase_signal=false`, evidence `already_purchased`. (Owners are referral / customer-story material, not acquisition leads.)
- **asker** — a prospective buyer's need/question → normal purchase-signal rules.
Non-signals of any role are scored with the non-signal formula.

### 5.2 Out-of-area cap (binding — F3)

When a location is **explicitly stated** (city or province not in `inferred_fields`) and its province ≠ the dealer's province,
the signal score is capped at `thresholds.qualified − 1` (never Qualified for that dealer) and the scorer emits a component
`{factor: 'out_of_area_cap', points: <negative delta>, max: 0, reason: '异地买家（深圳），不在本店服务范围'}` so components still
sum to the score. IP 属地-only mismatches are not capped (IP is noisy) but earn no location points.

### 5.3 Group-level dealer matching (binding — F5)

Discovery evaluates every signal against **every dealer profile in the query dealer's group** and routes the lead to the
dealer with the highest signal score (ties → the query's dealer). The per-dealer scores are recorded in the `lead_score`
decision inputs. An existing lead only moves dealer when it has no active assignment and the new dealer scores strictly higher.

## 6. Pre-send guard pipeline (outreach, follow-ups, conversation replies)

Order and semantics (`GuardResult.blocking=true` → `BLOCKED`; `false` → route to `READY_FOR_REVIEW`):

1. `ownership` – sender is the lead's active assigned account (blocking)
2. `negative_feedback` – global `contact_suppressions`, lead suppressed, not_interested (blocking)
3. `duplicate` – another live first-touch exists for this lead from ANY account (blocking; also DB unique index)
4. `previous_contact` – first-touch after any prior sent touch; follow-up beyond `max_unanswered_touches` or before `follow_up_after_days` (blocking)
5. `account_health` – disabled/RESTRICTED (blocking); AT_RISK or auth `requires_auth` (review)
6. `rate_limit` – daily limit reached / min interval not elapsed (review; never auto-send)
7. `factual_verification` – `verifyClaims` against Dealer Brain (blocking)
8. `platform_rules` – no phone/WeChat/QQ/links/"加微信" (XHS rule since 2025-01-07; use 留资卡/名片), no prohibited claims, length ≤ 300 chars, no near-identical mass template (blocking)
9. `approval_policy` – DISABLED (blocking) · REVIEW_REQUIRED (review) · AUTO below `auto_send_min_score` (review)
10. `provider_capability` – `send_messages` not AVAILABLE for the account (review — a human sends it)

Only when every check passes is the message sent through the provider; the outreach becomes `SENT`
only with a provider-confirmed `provider_message_id`. A human can record a manual send
(`SENT_MANUALLY`) after blocking guards are re-checked.

## 7. Xiaohongshu provider capability truth table

| capability | simulation | live (`xiaohongshu-mcp`, per-account instance) | none |
|---|---|---|---|
| search_public_content | AVAILABLE | `search_feeds` → AVAILABLE if logged in else REQUIRES_AUTH | UNAVAILABLE |
| read_public_post | AVAILABLE | `get_feed_detail` | UNAVAILABLE |
| read_public_comments | AVAILABLE | `get_feed_detail(load_all_comments)` | UNAVAILABLE |
| read_public_profile | AVAILABLE | `user_profile` (needs xsec_token) | UNAVAILABLE |
| publish_content | configurable | `publish_content` (no note id returned); a post with `video` goes through `publish_with_video` (one local file, no images) | UNAVAILABLE |
| read_engagement | AVAILABLE | `get_my_profile` feeds interactInfo (no views) | UNAVAILABLE |
| read_notifications | **UNAVAILABLE** (a notification centre exists only for a real account) | `list_notifications` + `get_unread_count` (§7.2) | UNAVAILABLE |
| reply_comments | configurable | `reply_comment_in_feed` | UNAVAILABLE |
| receive_messages | configurable (scripted inbox) | **UNAVAILABLE** by default; opt-in `dm_reader` adapter requires executable/session + authenticated local account. The bundled reader discovers candidates from authenticated browser conversation lists and verifies individual thread history; list/folder coverage remains partial. | UNAVAILABLE |
| send_messages | configurable (default UNAVAILABLE) | **UNAVAILABLE** by default – no authorized API for DMs to users; **AVAILABLE** only where `dm_sender` is configured (see below) | UNAVAILABLE |

Additionally `juguang-webhook.ts` parses the official 聚光 "私信API对接" lead push (lead records incl.
voluntarily provided phone/WeChat) into CRM updates.

Public note detail reads use a 60-second connector work deadline (startup, page creation, navigation and comments), with an outer bounded wait for CDP stalls. Page close and verified session/browser cleanup use independent contexts; account ownership is released only after cleanup is acknowledged. The production MCP caller timeout is 120 seconds, leaving cleanup reserve. A work timeout is not evidence of logout and never authorizes deleting an account lock or replaying an uncertain send.

### 7.1 Sending a DM at all (`dm_sender`, opt-in)

What the platform offers, checked against the official docs: the **IM / 私信 API is open only to approved third-party
客服服务商** (qualification review since 2025-02; a brand connects through such a vendor, not with its own code), the
**聚光 Marketing API** covers ad accounts, delivery, reports, creatives and 客资 collection but has no message
sending, the **千帆 / 电商 open platform** is shop-scoped, and **pro.xiaohongshu.com** does not share the instance's
session (it demands its own login). So a store that is not an IM vendor has exactly one channel it can operate
itself: the account's own logged-in browser session — the same one that already publishes notes and replies to
comments.

`XHS_DM_SENDER` (+ `XHS_MCP_DATA_DIR`, optional `XHS_DM_SEND_TIMEOUT_MS`) points at the built `tools/xhs-dm-send`
and turns `McpProviderConfig.dm_sender` on. Then, for an account whose instance is on this host, whose
`cookies.json` exists, whose helper is executable and whose fresh own-session identity is verified, `send_messages` becomes AVAILABLE and `sendMessage` runs the helper: open the recipient's
profile → open the conversation → type the reviewed text → send. `SENT` requires a provider-confirmed message id.
The Go helper verifies both participants, loads the server-advertised history range before submission,
then requires a new outgoing platform message ID with exact text and reads that same ID in a separate browser
with a fresh ephemeral profile. An unverified outcome returns `SEND_UNKNOWN` for human reconciliation.
It never generates an id from a recipient or timestamp. A trusted helper reporting `SEND_OK` must return exactly one
nonempty receipt id and exit successfully; missing/contradictory receipts fail closed. The helper also reports the recipient's avatar as their conversation header
shows it (`peer_avatar=`, accepted only from `*.xhscdn.com / *.rednotecdn.com`); `sendOutreach` stores it on a lead that had none, which
is the only way a lead first seen in a DM ever gets a face. A pre-send failure is UNAVAILABLE + retryable (nothing was sent); anything
after typing is `REQUIRES_REVIEW` carrying `DM_SEND_UNKNOWN_MARK`, never retryable, and the console then hides
「通过平台发送」 for that outreach — a human checks Xiaohongshu and either registers or cancels it. A DM-like tool on
the instance still wins over everything (REQUIRES_REVIEW), remote instances and accounts without a local session are
refused, and each instance's sends are serialized on its own lane. With the flag unset — the default — nothing
changes: no DM is ever sent by the system.

Before the external call, outreach synchronously reserves the approved row with `DM_SEND_IN_PROGRESS_MARK`
in SQLite. Concurrent submissions for that outreach or account, and conflicting approve/edit/cancel/manual actions,
are refused. The reviewed row is re-read after capability awaits; changed state/content cannot be submitted.
Receipt-free success, provider exceptions and review-required outcomes persist `DM_SEND_UNKNOWN_MARK`;
reapproval/edit/resend are refused. Once an attempt returns unknown, a person may verify the account's conversation
and either register `SENT_MANUALLY` or cancel after confirming non-delivery. This never auto-retries.
A process crash during submission leaves the durable in-progress reservation locked, including after restart.
There is no automatic lease expiry or crash-recovery UI: administrator investigation must establish that the
helper has stopped and verify the actual conversation before a separately audited repair permits reconciliation.
Do not erase that reservation or regenerate the message while its outcome remains uncertain.

Capability checks establish local sender readiness only, independently of send receipt verification and receiving
new replies. The opt-in inbox adapter below is independent; manual inbound entry and the existing 聚光 lead
webhook remain available. Repository tools and cookie-file existence are not live acceptance evidence.

Whether or not sending is on, each store records **where its own salespeople send DMs by hand**:
`dealer.settings.dm_channel` — `'app'` (小红书 App / 网页版, the default when the setting is absent) or
`'pro'` (the 专业号 customer-service workbench, `PRO_WORKBENCH_URL` =
`https://pro.xiaohongshu.com/im/multiCustomerService`). It is set in 设置 → 运营策略 (`PATCH /api/dealers/:id`
with `dm_channel`) and only changes the wording of `OutreachQueueItem.manual_send_instructions`, the item's
`send_channel` / `workbench_url` and the console's copy. Neither value unlocks sending: `SENT` still needs a
provider-confirmed message id, and Steer never drives either surface.

The simulation provider is clearly labelled `mode: 'simulation'` everywhere it surfaces (UI banner,
capability report, audit). It is for tests and demos only.

### Opt-in inbox adapter and durable ingestion

`McpProviderConfig.dm_reader` uses the same `{helper_path,data_dir,timeout_ms?}` shape as the sender;
`XHS_DM_READER` / `XHS_DM_READ_TIMEOUT_MS` configure it independently. `DmReadRequest` and `DmReadOutcome`
in `src/providers/xhs/dm-read.ts` define the child-process boundary. Stdout is exactly one version-1 JSON
object, with expected platform `account_id` and either `status:ok,messages:XhsInboundMessage[]` or
`status:requires_auth|unavailable,reason`. IDs, account identity, timestamps, duplicate IDs and output size
are validated; malformed or incomplete output is never treated as an empty inbox. The provider validates
platform account identity, then maps message account IDs to its internal caller ID before ingestion.
The Go reader implements this contract for known customer seeds plus authenticated browser-discovered peers. It reads verified incoming DOM messages
and observes normal browser history responses to establish range completion. It never issues private API requests
or uses message framework stores. Quiet DOM alone is not completion. Known peers include sent/manual outreach,
current same-account conversations, and pending outreach with a current same-account assignment. It cannot prove
full conversation-list or stranger-folder discovery. Each call scans up to three peers with a durable rotation
cursor and 15-second per-peer deadline. Validated
messages receive durable first-observation timestamps (`timestamp_source:observed`); replay includes cached
observations across all scoped peers so rotation cannot discard unreturned messages. Deleted ranges or gaps
without verified coverage fail closed.

`XHS_DM_AGENT_SOCKET` and matching `XHS_DM_AGENT_INSTANCES` select a privilege-separated local service executing fixed helpers for allowlisted
instances. The application never needs cookie-file access. Both directions share the agent's per-instance
lane; disconnects do not release active work or retry sends. `XHS_DM_POLL_INTERVAL_MS` enables a separate,
nonoverlapping poller only for active accounts explicitly assigned `sales`. It does not turn on the general
scheduler. When automatic messaging is enabled, it defaults to 60 seconds and may dispatch after a complete read.

Helpers serialize on the same normalized endpoint lane as other MCP calls and reverify own-session identity inside
that lane before execution. When advertised, `get_my_identity` must provide a fresh authenticated root UID and own-profile nickname;
a failed legacy CSS login probe cannot veto that evidence. Dedicated identity failure never falls back to note authors or cached identity. A typed failure from this tool
may identify expired login or a visible safety challenge through a structured snapshot of the trusted explore
page without own links. Malformed or contradictory evidence is unavailable. The diagnostic itself is discarded.
Legacy connectors without that tool require a fresh successful login probe plus own-profile verification. Both capability projections
and actual operations enforce the same identity rule, and the helpers independently verify the expected sender and peer. Sender timeout/oversized-output outcomes remain unknown, never retryable;
process groups are terminated on supported POSIX hosts so browser children cannot hold the account lane
indefinitely. Only stdout can provide a send receipt; stderr is bounded diagnostic output.

Schema 23 adds `inbox_poll_checkpoints` and account-scoped `conversation_messages.provider_account_id`
with backfilled historical rows. Raw provider IDs remain unchanged. `pollInbox(ctx,accountId)` advances
its checkpoint only after all returned messages process, replaying a five-minute timestamp overlap.
The reader must return the complete requested interval; arbitrary late messages beyond that overlap are
not guaranteed by this timestamp protocol. First poll does not infer completeness from legacy rows.
Each inbound ingestion is one synchronous transaction, so a late failure cannot leave a message row that
would suppress retry of its contact extraction. Migration 26 adds `inbox_poll_health` keyed by account. It keeps
the last successful poll time, consecutive failures, a safe reason, and the next permitted background attempt.
Transient failures back off 60, 120, 240, 480, then 900 seconds. Login and challenge recovery probes wait
900 seconds. An explicit poll may bypass the delay and still performs fresh sender and peer verification.
Migration 27 adds a durable delivery hold before the provider read starts and preserves the existing
checkpoint, failure count and schedule. A complete read commits the checkpoint and releases the hold together.
Verified same-account login makes the next tick due. The inbox and account pages show account-specific
recovery steps while retaining captured results and all prior messages.

### 7.2 The notification centre (`read_notifications`)

Xiaohongshu tells every account who commented or @-mentioned it (`mentions`), who liked or collected a note (`likes`)
and who started following (`connections`). This is the store's only inbound path that needs no searching, and the
provider exposes it as `getUnreadCounts` / `listNotifications` / `replyToNotification` / `likeNotificationComment`
(all optional on `XhsProvider`; only the live provider implements them).

Facts the code depends on:
- **`list_notifications` clears that tab's unread badge**, exactly as opening the page in the app does.
  `get_unread_count` does not, so `syncAccountNotifications` always reads the counts first.
- The payload's `filtered` counts entries the platform hid (deleted comment, note under review). It is stored and
  shown: the list is allowed to be shorter than reality, but never silently.
- Every item carries what the follow-up action needs: `comment_id` (reply / like), `feed_id` + `feed_xsec_token`
  (open the note), the sender's `xsec_token` (open their profile). There is **no avatar** in this payload.
- `reply_notification` and `like_notification` confirm by returning the JSON record of what they did, not the word
  成功 — hence the provider's `write_json` call mode. An error result still throws and stays a failure.
- A logged-out instance answers `get_unread_count` with `context deadline exceeded`, like every other read (§7).
- Kinds are derived from the platform's `type` (`comment/item`, `liked/item`, `faved/item`, `follow/you`) with its
  Chinese wording as the fallback, so an unseen type lands in the right bucket instead of defaulting to a like.

The `notification-inbox` skill stores one `xhs_notifications` row per notification (unique per
`(account_id, provider_notification_id)`), and comment notifications that are buyer signals become leads through the
normal pipeline — screened by the same LLM screen as discovery, then `upsertLeadFromSignal`. A like, a collect or a
follower is **never** a lead by itself (no text = no purchase signal); a human can still promote one by hand, which
is recorded as a `reply` signal with `data_mode: manual`. The workflow step is `sync_notifications` in
`reply_processing` (every 30 min); the console shows the three tabs beside 私信 on the 对话 page.

## 8. Module API contract (signatures other modules rely on)

### A1 · `src/skills/operations/dealer-brain/index.ts`
```ts
export interface DealerBrainBundle { group: {key: string; name: string}; dealers: DealerSeed[]; vehicles: VehicleSeed[];
  inventory: InventorySeed[]; offers: OfferSeed[]; knowledge: KnowledgeSeed[]; accounts: AccountSeed[] } // seeds reference natural keys
export interface ImportSummary { group_id: string; dealer_ids: Record<string,string>; account_ids: Record<string,string>;
  vehicle_ids: Record<string,string>; counts: Record<string, number> }
export function importDealerBrain(ctx, bundle: DealerBrainBundle): ImportSummary            // idempotent upsert by natural keys
export function getDealer(ctx, dealerId: string): Dealer
export function listDealers(ctx, groupId?: string): Dealer[]
export function getDealerProfile(ctx, dealerId: string): DealerProfile
export function findVehicles(ctx, groupId: string, q: {brand?; model?; trim?; include_archived?: boolean}): Vehicle[]   // archived trims excluded
export function resolveVehicle(ctx, groupId: string, q: {brand?; model?; trim?; include_archived?: boolean}): Vehicle | null
export interface InventoryMatch { inventory: Inventory; vehicle: Vehicle }
export function findInventory(ctx, dealerId: string, q: {model?: string; trim?: string; vehicle_id?: string;
  exterior_color?: string; interior_color?: string; statuses?: InventoryStatus[]}): InventoryMatch[]
export function getActiveOffers(ctx, dealerId: string, q?: {model?: string; vehicle_id?: string; types?: OfferType[]}): Offer[]
export function getKnowledge(ctx, dealerId: string, categories?: KnowledgeCategory[]): DealerKnowledge[]
export function getProhibitedClaims(ctx, dealerId: string): {phrase: string; reason: string; knowledge_id: string}[]
export type FactQuestionKind = 'price'|'inventory'|'offer'|'finance'|'lease'|'trade_in'|'store'|'spec'|'highlights'
export interface FactQuestion { kind: FactQuestionKind; model?: string; trim?: string; exterior_color?: string; interior_color?: string }
export interface FactAnswer { found: boolean; text: string; facts: FactRef[]; missing: string[] }
export function answerFact(ctx, dealerId: string, q: FactQuestion): FactAnswer              // text built ONLY from rows
export interface ClaimCheck { passed: boolean; issues: string[]; verified: FactRef[]; unverified_claims: string[] }
export function verifyClaims(ctx, dealerId: string, text: string, declared: FactRef[]): ClaimCheck
export const skill
```
`FactRef.claim` holds the exact phrase used in text (e.g. "指导价35.39万"). `verifyClaims` extracts money
(`35.39万`, `8000元`, `2万`), rates (`3.99%`, `0息`), terms (`36期`), down payments (`首付3成`/`30%`),
inventory claims (`现车`/`有货`/`库存`), expiry dates, and prohibited phrases; every claim must match a
declared, currently-valid FactRef belonging to that dealer.

### A1 · `src/skills/operations/vehicle-brain/` (车型库 / Vehicle Brain)
```ts
export interface VehicleCard { vehicle: Vehicle; inventory_recorded: boolean; display_name: string; price: {msrp; current: number|null; price_cut: number|null};
  powertrain_label: string|null; colors: {exterior_color; interior_color; status; quantity; inventory_id}[];
  in_stock: number; in_transit: number; offers: Offer[]; finance_offers: Offer[]; fact_refs: FactRef[]; archived: boolean }
export function listVehicleCards(ctx, dealerId, opts?: {include_archived?; brand?; model?; model_year?; query?}): VehicleCard[]
export function getVehicleCard(ctx, dealerId, vehicleId): VehicleCard
export interface VehicleMatch { card: VehicleCard; score: number; matched_on: string[] }
export function retrieveVehicles(ctx, dealerId, q: {text?; brand?; model?; trim?; limit?; include_archived?}): VehicleMatch[]
export function matchVehicle(ctx, dealerId, q): VehicleCard | null
export function vehicleContext(cards, opts?): { text: string; fact_refs: FactRef[]; cards: VehicleCard[] }   // 事实 / 素材 block
export function vehicleFaqAnswer(card, question: string): { faq: VehicleFaq; score: number } | null
export function updateVehicle(ctx, vehicleId, patch, actor): Vehicle                 // facts + prose, human-authored
export function archiveVehicle(ctx, vehicleId, actor): Vehicle                        // and restoreVehicle
export function parseVehicleRows(text: string): VehicleImportRow[]                    // JSON array or CSV/TSV (zh/en headers)
export function importVehicles(ctx, dealerId, rows, actor, addVehicle): VehicleImportResult
// knowledge.ts
export function generateVehicleKnowledge(ctx, dealerId, vehicleId, actor, opts?): Promise<VehicleKnowledgeResult>
export function allowedMeasurements(card: VehicleCard): Set<string>
export function unsupportedMeasurements(text, allowed, modelYear): string[]
export const skill  // name 'vehicle-brain'
```
The card is the store's line-up as it is sold: the `vehicles` row plus that dealer's live `inventory` and the
`offers` that apply to it. **Facts** (price, 当前售价, specs, colours, stock, finance terms) come only from those rows
and carry `fact_refs`; **prose** (description, highlights, target customers, competitor notes, FAQ, content angles)
may be LLM-written and is verified before it is stored.

Retrieval is deterministic and lexical, not vector search: a brand / model / trim from intent detection scores 1
(`matched_on: 'model:i3'`); free text is scored on the query's **discriminating** character bigrams — those at least
one card has and not every card has — and a card must contain ≥ `MIN_TEXT_TERM_HITS` (2) of them and
≥ `MIN_RETRIEVAL_SCORE` (0.5) of them. `matched_on` records why it matched. Archived trims are out of the line-up everywhere:
retrieval, `findVehicles` / `resolveVehicle`, content material, outreach, answers, lead value and the setup step.

`generateVehicleKnowledge` runs two guards on every generated string and drops what fails (never rewrites it):
`verifyClaims` (the Dealer Brain verifier) and `unsupportedMeasurements` — every 数字+单位 (万/元/公里/度/马力/秒/座/期/
成/%/台) must match a value on the card, with 万↔元 and 成↔% resolved, and the model year exempt. `rejected[]` names
each dropped string and the guard that dropped it. Without an LLM it returns UNAVAILABLE and stores nothing.

Consumers: content (`post-generation` material + angle), outreach (`composeOutreachMessage` vehicle match),
conversation (`composeReply` FAQ answer when no fact kind covers the question), lead pipeline (lead value).

### A1 · `src/skills/content/account-voice/` (账号语言风格 / Account Voice)
```ts
export interface AccountVoiceProfile { account_id; dealer_id; sample_count; sample_note_ids: string[];
  metrics: VoiceMetrics; rules: {rule; basis}[]; vocabulary: {openers; closers; cta_phrases; tags; phrases; emojis};
  examples: {platform_note_id; title; excerpt; why}[]; avoid: string[]; engine; analyzed_at; newest_sample_at }
export function learnAccountVoice(ctx, accountId, actor, {limit?, use_llm?}): Promise<VoiceLearnResult>
export function refreshDealerVoices(ctx, dealerId, actor, {force?}): Promise<VoiceLearnResult[]>   // stale = older than 7d
export function collectAccountNotes(ctx, accountId, {limit?})      // own profile list → detail per note
export function getAccountVoice(ctx, accountId): AccountVoiceProfile | null
export function voicePromptBlock(profile, {examples?, compact?}): string
export function voicePronoun(profile) / applyVoicePronoun(text, profile)
export function voiceCopyCheck(ctx, accountId, text): CopyCheck
// analyze.ts (pure): measure, vocabulary, deriveRules, pickExamples, checkCopy, usableSamples
export const skill  // name 'account-voice'
```
A persona is what the store decided an account should sound like; a voice profile is what it measurably sounds like,
learned from that account's own notes. **One profile per account** (UNIQUE on `account_id`), never shared or merged.

Guarantees: notes this system published are excluded (a voice never learns from its own output); every measurement is
a median or a share and a habit becomes a rule only with support in ≥ `RULE_SUPPORT` (0.4) of the notes, so one odd
post cannot move a voice; below `MIN_SAMPLES` (3) usable notes nothing is stored and the result says why; every rule
carries its basis; LLM-added rules must quote a passage that appears verbatim in that account's notes and may not
contain a price or a spec number; few-shot examples are the notes closest to the account's own median, never the most
popular. **Imitation is not reuse**: `voiceCopyCheck` refuses generated text at ≥ `COPY_SIMILARITY` (0.55) similarity
to, or ≥ `COPY_RUN_CHARS` (18) characters of verbatim overlap with, one of that account's own notes — enforced in
post generation and in DM polishing regardless of what the model was told.

Consumers: `post-generation` (rules + examples in the prompt, copy check on the candidate), `sales/outreach`
(compact block in the polish, copy check, pronoun), `sales/conversation` (pronoun). Refreshed weekly by the
`learn_account_voice` step of `refresh_dealer_data`, or from the 账号 card (`POST /api/accounts/:id/voice`).

### A1 · `src/skills/operations/account-brain/index.ts`
```ts
export interface AccountPerformance { posts_published_30d: number; avg_engagement_30d: number; leads_owned_active: number;
  outreach_sent_30d: number; replies_30d: number; reply_rate_30d: number; appointments_90d: number; won_90d: number;
  conversion_rate_90d: number; negative_feedback_7d: number }
export interface AccountBrain { account: XhsAccount; persona: AccountPersona; health: AccountHealth | null;
  performance: AccountPerformance; recent_posts: Post[] }
export function getAccountBrain(ctx, accountId: string): AccountBrain
export function listFleet(ctx, q: {dealer_id?: string; group_id?: string}): AccountBrain[]
export function getAccountPerformance(ctx, accountId: string): AccountPerformance
export interface OutreachPolicy { policy: ApprovalPolicy; daily_limit: number; min_interval_minutes: number;
  max_unanswered_touches: number; follow_up_after_days: number; auto_send_min_score: number; timezone: string }
export function effectiveOutreachPolicy(ctx, accountId: string): OutreachPolicy
export function effectivePublishPolicy(ctx, accountId: string): { policy: ApprovalPolicy; daily_limit: number; timezone: string }
export function updatePersona(ctx, accountId: string, patch: Partial<AccountPersona>, actor: string): AccountPersona
```

### A1 · `src/skills/operations/account-health/index.ts`
```ts
export function computeAccountHealth(ctx, accountId: string): AccountHealth     // upsert today's snapshot + decision
export function computeFleetHealth(ctx, dealerId: string): AccountHealth[]
export function getLatestHealth(ctx, accountId: string): AccountHealth | null
export function isAccountOperable(ctx, accountId: string): { ok: boolean; blocking: boolean; reason: string }
```
### A1 · `test/helpers/fixtures.ts`
```ts
export function loadDealerFixture(ctx): ImportSummary   // imports fixtures/dealers/hangzhou-bmw-group.json
```

### A2 · `src/providers/xhs/*`
```ts
// simulation.ts
export interface SimulationCorpus { notes: SimNote[]; profiles: SimProfile[]; inbox_scripts: SimInboxScript[] }
export interface SimulationOptions { send_messages?: boolean; publish?: boolean; receive_messages?: boolean;
  reply_comments?: boolean; auth_required_accounts?: string[] }
export class SimulationXhsProvider implements XhsProvider {           // name 'simulation', mode 'simulation'
  constructor(clock: Clock, corpus: SimulationCorpus, opts?: SimulationOptions)
  static fromFile(clock: Clock, path: string, opts?: SimulationOptions): SimulationXhsProvider
  /** demo harness: record that a human sent a message so scripted replies can be released */
  recordManualContact(accountId: string, platformUserId: string): void
  sentMessages(): {account_id: string; to: string; text: string; at: string}[]
}
// mcp-client.ts — minimal MCP streamable-HTTP JSON-RPC client (initialize, tools/list, tools/call), injectable fetch
export class McpHttpClient { constructor(opts: {url: string; token?: string; fetchImpl?: typeof fetch; timeoutMs?: number}) ... }
// mcp-provider.ts — maps to xiaohongshu-mcp tools; one endpoint per managed account + a research endpoint
export class McpXhsProvider implements XhsProvider { constructor(clock: Clock, cfg: McpProviderConfig, fetchImpl?: typeof fetch) }
//   also implements the optional XhsProvider.getNoteWithComments(ref, opts?, accountId?) → {note, comments}: one
//   get_feed_detail page load instead of getNote + getComments. lead-discovery uses it when present, else falls back.
// juguang-webhook.ts
export function parseJuguangLeadPush(body: unknown): JuguangLead[]
// index.ts
export function createXhsProvider(clock: Clock, cfg: XhsProviderConfig): XhsProvider
```

### A3 · `src/domain/automotive-lexicon.ts`
Canonical names: brand `BMW` (宝马); models `i3` · `i4` · `iX3` · `X1` · `X3` · `X5` · `3 Series` (3系) ·
`5 Series` (5系); competitors `Tesla Model 3/Model Y`, `BYD Han`, `Xiaomi SU7`, `NIO ET5`, `Mercedes-Benz C-Class (C级)/GLC`,
`Audi A4L/Q5L`, `Volvo XC60`, `Lexus NX`. Trims: `i3 eDrive35L (35L)`, `i3 eDrive40L (40L)`,
`X3 xDrive25L`, `X3 xDrive30L`, `3 Series 325Li`, `3 Series 330Li`.
```ts
export function findBrands(text: string): {brand: string; brand_zh: string; quote: string}[]
export function findModels(text: string): {brand: string; model: string; quote: string}[]
export function findTrims(text: string, model?: string): {model: string; trim: string; quote: string}[]
export function findLocation(text: string): {city?: string; province?: string; quote: string} | null
export function provinceOfIp(ipLocation: string | null | undefined): string | null
export function competitorsOf(brand: string, model: string): {brand: string; model: string; model_zh: string}[]
export function modelDisplayName(brand: string, model: string, lang?: 'zh'|'en'): string   // 'BMW i3' / '宝马3系'
export const CITY_PROVINCE: Record<string, string>
```
### A3 · `src/skills/acquisition/intent-detection/`
```ts
// nlu.ts (pure)
export function prefilter(text: string, context?: SignalContext): PrefilterResult
export function detectIntentRules(text: string, context?: SignalContext, dealer?: DealerProfile): IntentDetection
// index.ts
export async function detectIntent(ctx, input: {text: string; context?: SignalContext; dealer?: DealerProfile;
  subject?: {type: string; id: string}}): Promise<IntentDetection>     // rules; optional LLM refinement; decision when subject
export const skill
```
### A3 · `src/skills/sales/conversation/nlu.ts` (pure)
```ts
export function detectConversationIntents(text: string): { intents: ConversationIntent[]; evidence: Evidence[] }
export function extractSlots(text: string, opts: { now: Date; tz: string; previous?: ConversationSlots }): ConversationSlots
export function resolveAppointmentTime(text: string, now: Date, tz: string): { at: string | null; text: string | null }
export function detectContactInfo(text: string): { phone?: string; wechat?: string }
```

### A4 · `src/skills/operations/crm/index.ts`
```ts
export const STAGE_INDEX: Record<LeadStage, number>
export const STAGE_WIN_PROBABILITY: Record<LeadStage, number>
export function canTransition(from: LeadStage, to: LeadStage): boolean
export function transitionLead(ctx, leadId: string, to: LeadStage, meta: {reason: string; actor: string}):
  { lead: Lead; changed: boolean; transition: LeadStageTransition | null }
export function reopenLead(ctx, leadId: string, to: 'CANDIDATE'|'QUALIFIED', meta: {reason: string; actor: string}): Lead
export function isSuppressed(ctx, platformUserId: string, platform?: Platform): ContactSuppression | null
export function suppressContact(ctx, input: {platform_user_id: string; reason: string; source: string; actor: string}):
  { suppression: ContactSuppression; leads_updated: string[]; outreach_cancelled: string[]; conversations_closed: string[] }
export function recordConversion(ctx, input: {lead_id: string; outcome: 'won'|'lost'; amount?: number; vehicle_id?: string;
  lost_reason?: string; actor: string}): Conversion
export function computeNextAction(ctx, lead: Lead): string   // LOST → '已流失：' + lostReasonText(lost_reason)
// src/server/pages/decision-view.ts: decisionTitle(type), decisionText(decision) — Chinese one-liner per
//   agent_decisions row (outreach_guard / lead_score / lead_qualification / lead_dedup_merge / lead_prefilter have
//   output-built summaries; then reason/summary/headline/message, then evidence; never an id)
export const LOST_REASON_LABEL: Record<string, string>       // machine codes ('llm_screen', 'industry_account') → Chinese
export function lostReasonText(reason: string | null): string // the code stays in the column; text a human wrote passes through
export function refreshNextAction(ctx, leadId: string): Lead
export function getLeadTimeline(ctx, leadId: string): { transitions: LeadStageTransition[]; events: AuditEvent[]; decisions: AgentDecision[] }
export const skill
```
### A4 · `src/skills/operations/compliance/index.ts` (pure)
```ts
export interface RuleIssue { code: string; message: string; quote?: string }
export function checkPlatformRules(text: string, opts: { prohibited: {phrase: string; reason: string}[]; max_length: number;
  channel: 'dm'|'comment'|'post' }): { passed: boolean; issues: RuleIssue[] }
export function detectContactInfoLeak(text: string): RuleIssue[]
export function isNearDuplicate(text: string, others: string[], threshold?: number): { duplicate: boolean; max_similarity: number }
```

### A5 · `src/skills/acquisition/lead-scoring/index.ts`
```ts
export const DEFAULT_WEIGHTS: ScoringWeights
export const DEFAULT_THRESHOLDS: ScoringThresholds
export function tierFor(score: number, t: ScoringThresholds): ScoreTier
export function getScoringConfig(ctx, dealerId: string): ScoringConfig             // ensures active v1 exists
export function updateScoringConfig(ctx, dealerId: string, patch: {weights?: Partial<ScoringWeights>;
  thresholds?: Partial<ScoringThresholds>}, actor: string): ScoringConfig          // new version
export interface SignalScoreInput { detection: IntentDetection; signal_at: string; now: string; dealer: DealerProfile;
  authenticity?: { score: number; reasons: string[] } }
export function scoreSignal(input: SignalScoreInput, cfg: Pick<ScoringConfig,'weights'|'thresholds'>):
  { score: number; tier: ScoreTier; components: ScoreComponent[] }                 // pure
export function scoreLead(ctx, leadId: string): LeadScore                           // persists + updates lead + decision
export const skill
```
Authenticity is derived from lead evidence codes written by lead-research: `industry_account` → 0,
`verified_local_user` → 5, otherwise 4 (always on the 0..5 calibration scale).
`detectionFromSignal` prefers the persisted v2 columns (`is_purchase_signal`, `strength`, `transaction_questions`,
`author_role`); rows with `strength = 0` and no transaction questions are legacy-shaped and fall back to evidence codes.

### A5 · `src/providers/llm/`
```ts
export class AnthropicLlmProvider implements LlmProvider { constructor(opts: {apiKey: string; model?: string; baseUrl?: string;
  fetchImpl?: typeof fetch; timeoutMs?: number; maxRetries?: number}) }
export class OpenRouterLlmProvider implements LlmProvider { constructor(opts: {apiKey: string; api?: 'openrouter' | 'vercel'; model?: string; baseUrl?: string;
  fetchImpl?: typeof fetch; timeoutMs?: number; maxRetries?: number}) }   // additive: OpenAI-compatible chat completions
export function createLlmProvider(env: Record<string, string | undefined>): LlmProvider
// LLM_PROVIDER=openrouter|anthropic|vercel|none; unset selects the first configured key:
// OPENROUTER_API_KEY, ANTHROPIC_API_KEY, AI_GATEWAY_API_KEY. An explicit choice without its key disables text.
// Vercel uses LLM_MODEL (default 'openai/gpt-4.1-mini') at the fixed official /v1/chat/completions endpoint.
// OpenAI-compatible JSON uses strict json_schema. Only OpenRouter adds provider.require_parameters.
// All LLM providers re-validate the ORIGINAL schema.
// providers/decision — decision models (typed questions → probabilities, no prose) for lead screening:
export interface DecisionProvider { name; status(): DecisionStatus; evaluate(req: DecisionRequest): Promise<DecisionResult> }
//   DecisionRequest {purpose, state: unknown, questions: Record<string, {type:'boolean', instructions, criteria?:{true,false}}
//   | {type:'choice', instructions, criteria: Record<option, string>}>}; DecisionResult {ok:true, model, answers,
//   input_tokens} | {ok:false, reason}. Every answer is checked against its question (key, type, 0..1, offered option);
//   one bad answer fails the call. VercelDecisionProvider posts to {AI_GATEWAY_BASE_URL}/evaluate (Vercel AI Gateway;
//   its chat endpoint rejects decision models); retries 408/429/5xx only.
export function createDecisionProvider(env): DecisionProvider
// DECISION_PROVIDER=vercel|none; unset → AI_GATEWAY_API_KEY set ⇒ vercel, else disabled. DECISION_MODEL default
// 'typesafe-ai/jev'. AppContext.decision (createAppContext default: DisabledDecisionProvider).
// lead-discovery/buyer-screen.ts — lead screening (purpose 'lead_screening'): rules nominate candidates, the decision
//   model gets one request per candidate: `state` is a transcript string (transcript(note, item, brands): note title and
//   opening, 【被回复的评论】 with who wrote it, 「要判断的这条」 with the author's role and IP 属地, 【同一个人在这篇笔记下的
//   其他评论】), `questions` is one choice `who` (buyer | owner | dealer | advice | chatter | unclear, the labelling guide's
//   own words). BUYER_THRESHOLD (0.6) on P(buyer) decides; the likeliest other option (unclear → chatter) only names why a
//   non-buyer is not one. The question and the transcript must call the judged text the same name (JUDGED). Thread facts
//   come from threadContext(noteAuthorId, comments, current) → ScreenItem.reply_speaker / is_note_author /
//   other_by_author. Against one human's labels on 388 comments: P 0.88 / R 0.84 at 0.6, 0.92 / 0.80 at 0.7, AUC 0.958 (see
//   buyer-screen.ts; the fixture's own labels are AI-written, not human). Verdict {role, location (findLocation on the
//   text), quote (verbatim excerpt), reason, probability}. With a decision model, only 'buyer' becomes a lead; failed /
//   malformed calls leave the candidate unscreened (no lead, never a rules fallback); without one the rules decide.
//   Evidence code stays 'llm_screen' (label 「AI 复核：…」). Buyers outside the goal area
//   (targetAreaFor: GoalSpec.nationwide → anywhere; else goal place, else store area; stated place > IP province) and
//   texts older than LEAD_FRESH_DAYS (7) never become leads.
// lead-discovery/rescreen.ts — rescreenLeads(ctx, {dealer_id, limit?, apply_area?}) → {checked, kept, closed,
//   closed_by_role, unscreened, failures}: re-screens open never-screened leads and closes non-buyers (LOST 'llm_screen').
```

### Foundation helpers (already implemented — import, do not re-implement)
```ts
// src/core/evidence.ts
export function isVerbatimQuote(sources: string | (string|null|undefined)[], quote: string|undefined|null): boolean
export function keepVerbatimEvidence(sources, evidence: Evidence[], opts?: {allowUnquoted?: boolean}): Evidence[]
export function dedupeEvidence(evidence: Evidence[]): Evidence[]
// src/domain/dealer-profile.ts   (A1's getDealerProfile simply re-exports/wraps this)
export function buildDealerProfile(ctx, dealerId: string): DealerProfile
// src/core/text.ts: normalizeText stripEmoji meaningfulChars meaningfulLength charNgrams jaccard textSimilarity findAll truncate escapeHtml clamp round formatCny
// src/core/time.ts: DEFAULT_TZ DAY_MS localParts localDateKey localTimeKey tzOffsetMs zonedTimeToUtc startOfLocalDay addDays addMinutes daysBetween addDaysToKey
// src/providers/xhs/unavailable.ts: UnavailableXhsProvider, buildReport(provider, mode, accountId, clock, states, fallback?)
```

### A6 · `src/operator/workflow-engine.ts`, `src/operator/scheduler.ts`
```ts
export interface StepContext { ctx: AppContext; run: WorkflowRun; input: Record<string, unknown>;
  outputs: Record<string, Record<string, unknown>>; progress(p: Record<string, unknown>): void;
  isCancellationRequested(): boolean }
export interface WorkflowStepDef { key: string; agent: AgentName; skill: string; description: string;
  run(sc: StepContext): Promise<Record<string, unknown>> | Record<string, unknown>; retries?: number; optional?: boolean }
export interface WorkflowDef { name: string; description: string;
  steps: WorkflowStepDef[] | ((input: Record<string, unknown>) => WorkflowStepDef[]) }
export class WorkflowEngine {
  constructor(defs?: WorkflowDef[])
  register(def: WorkflowDef): void
  list(): WorkflowDef[]
  start(ctx, name: string, input: Record<string, unknown>, opts: {trigger: WorkflowTrigger; dealer_id?: string|null;
    goal_id?: string|null}): Promise<WorkflowRun>
  resume(ctx, runId: string): Promise<WorkflowRun>     // same run id; SUCCEEDED/SKIPPED steps skipped; outputs reloaded
  recoverInterrupted(ctx): WorkflowRun[]              // after crash: CANCELLED if requested, otherwise FAILED(interrupted)
  cancel(ctx, runId: string, meta: {actor: string; reason: string}): WorkflowRun
  getRun(ctx, runId: string): { run: WorkflowRun; steps: WorkflowStep[] }
}
export const DEFAULT_DAILY_SCHEDULE: { workflow: string; cron: string }[]
export class Scheduler {
  constructor(engine: WorkflowEngine)
  ensureSchedules(ctx, dealerId: string, plan?: {workflow: string; cron: string}[]): Schedule[]
  due(ctx, now: Date): Schedule[]
  tick(ctx): Promise<WorkflowRun[]>
  start(ctx, intervalMs: number): () => void
}
```

Run status: all steps SUCCEEDED/SKIPPED → `SUCCEEDED`; an `optional` step failed → `PARTIAL`; a required step failed → `FAILED` (later steps stay PENDING).

Cancellation of an active workflow records the first request and audit event in SQLite before acknowledging it.
The run remains RUNNING until its current operation settles; cancellation never abandons an in-flight provider call
or undoes completed work. The engine checks before each step/attempt and during finalization; retry delays are woken
locally. Long cooperative steps use `isCancellationRequested()` between operations and may throw
`WorkflowStepCancelled(partialOutput)` to retain genuine results while leaving the step eligible for explicit resume.
Explicit resume clears the request. Discovery retains the input of any note with unfinished screening, scoped to its
workflow and query, so its recent fetch cannot hide incomplete work from resume. Crash recovery finalizes interrupted
runs with a request as CANCELLED.
Worker manual tasks retain their independent Worker controls and do not support workflow cancellation.

Authenticated business history items, workflow run detail and cancellation responses expose
`cancellation: { supported, can_cancel, requested_at }`. The timestamp is present only while cancellation is
pending; actions are offered only for supported RUNNING runs without a request. The cancel endpoint returns 202
while the run is still settling, or 200 for a cancelled run. Repeating an accepted request preserves its original
actor, reason and timestamp. A run that already succeeded or partially completed cannot be cancelled.

Cron: `'HH:MM'` dealer-local daily; `'every:N'` minutes.
`DEFAULT_DAILY_SCHEDULE` (workflow names D1 must register): `refresh_dealer_data 08:00` · `market_research 08:30` ·
`account_planning 09:00` · `lead_discovery 09:30` · `signal_processing every:60` · `reply_processing every:30` ·
`content_publishing every:60` · `performance_collection 18:00` · `evening_analysis 20:00`.

### B1 · `src/skills/acquisition/lead-deduplication/index.ts`
```ts
export interface SignalInput { source_type: SignalSourceType; public_post_id?: string|null; public_comment_id?: string|null;
  post_title?: string|null; content: string; signal_at: string; search_run_id?: string|null; query_id?: string|null;
  detection: IntentDetection }
export interface UpsertLeadResult { lead: Lead; signal: LeadSignal | null; created: boolean; merged: boolean;
  stage_changes: LeadStage[] }
export function upsertLeadFromSignal(ctx, input: { dealer_id: string; identity: {platform_user_id: string; username: string;
  profile_url?: string|null}; signal: SignalInput; attributed_post_id?: string|null }): UpsertLeadResult
export function mergeIntents(base: AutomotiveIntent, next: AutomotiveIntent): AutomotiveIntent
export function findLeadByIdentity(ctx, groupId: string, platformUserId: string): Lead | undefined
export const skill
```
Persistence rules: every stored signal writes `is_purchase_signal`, `strength`, `transaction_questions`, `author_role` from the
detection and `evidence` unchanged (plus `signal_score` computed with `scoreSignal`). A signal with
`is_purchase_signal=false` never CREATES a lead (PolicyError `not_a_purchase_signal`) unless `source_type` is `reply` or
`import`; on an existing lead it is stored for history but never raises score or stage. Identities equal to a managed
account's `platform_account_id` are rejected (PolicyError `managed_account_identity`). Suppressed identities are stored
with `suppressed=true` and never advance past their current stage.
### B1 · `src/skills/acquisition/lead-research/index.ts`
```ts
export interface LeadResearchResult { lead_id: string; status: 'researched'|'skipped'; reason: string;
  authenticity: {score: number; reasons: string[]}; added_signals: number; industry_account: boolean }
export async function researchLead(ctx, leadId: string): Promise<LeadResearchResult>
export const skill
```
### B2 · `src/skills/acquisition/automotive-query-generation/index.ts`
```ts
export interface QueryPlanInput { dealer_id: string; goal: GoalSpec; goal_id?: string | null }
export function generateQueries(ctx, input: QueryPlanInput): SearchQuery[]           // persists, dedup by text
export interface QueryEffectiveness { query: SearchQuery; runs: number; posts_discovered: number; comments_scanned: number;
  users_evaluated: number; candidates: number; qualified: number; high_intent: number; lead_density: number;
  candidate_rate: number; appointments: number; won: number; conversion_rate: number; smoothed_density: number }
export function getQueryEffectiveness(ctx, dealerId: string, opts?: {from?: string; to?: string}): QueryEffectiveness[]
export function evolveQueries(ctx, dealerId: string): { reprioritized: number; derived: SearchQuery[]; retired: SearchQuery[] }
export function selectQueriesToRun(ctx, dealerId: string, limit: number, goalId?: string|null, queryIds?: readonly string[]): SearchQuery[]
export const skill
```
`lead_density = qualified / max(1, users_evaluated)`.

### B3 · research & strategy & planning
```ts
// research/<kind>/index.ts
export async function runXhsResearch(ctx, input: {dealer_id: string; models?: string[]; location?: string|null; window_days?: number}): Promise<ResearchBrief>
export async function runCompetitorResearch(ctx, input): Promise<ResearchBrief>
export async function runMarketResearch(ctx, input): Promise<ResearchBrief>
export function runTrendDetection(ctx, input): ResearchBrief
// content/account-strategy/index.ts
export function buildAccountStrategy(ctx, accountId: string, opts?: {goal?: GoalSpec; goal_id?: string|null}): ContentPlan['strategy']
// content/content-planning/index.ts
export function planContent(ctx, input: {dealer_id: string; period_start: string; days?: number; goal_id?: string|null}):
  { plans: ContentPlan[]; posts: Post[] }        // PLANNED post slots for every active account, de-cannibalized
```
### B4 · `src/skills/operations/analytics/index.ts`
```ts
export interface AnalyticsFilters { dealer_id?: string; account_id?: string; brand?: string; model?: string; location?: string;
  from?: string; to?: string; source_type?: SignalSourceType; stage?: LeadStage }
export function resolvePeriod(ctx, f: AnalyticsFilters): { from: string; to: string }   // default: dealer-local today
export function getDashboard(ctx, f: AnalyticsFilters): DashboardMetrics
export function getLeadInbox(ctx, f: AnalyticsFilters & {tier?: ScoreTier; open_only?: boolean; limit?: number; offset?: number}): LeadCard[]
//   LeadCard.avatar_url (leads.avatar_url, migration v5) and assigned_account.avatar_url (the account's own
//   platform_profile.avatar_url): the console proxies both through /media/xhs-image
//   open_only hides LOST / WON (ignored when filters.stage is set); LeadCard.source also carries the search that
//   found the lead: {query_text, search_run_id, workflow_run_id, searched_at}
export function getLeadDetail(ctx, leadId: string): LeadDetail
export function getContentAttribution(ctx, f: AnalyticsFilters): ContentAttributionRow[]
export function getFunnel(ctx, f: AnalyticsFilters): { stage: LeadStage; count: number; conversion_from_prev: number }[]
export function getAccountsOverview(ctx, dealerId?: string): AccountOverviewRow[]
```
### B5 · `src/skills/acquisition/account-assignment/index.ts` (Fleet Controller)
```ts
export function rankAccountsForLead(ctx, lead: Lead): AssignmentCandidate[]
export function assignLead(ctx, leadId: string, opts?: {reassign_to?: string; actor?: string; reason?: string}):
  { assignment: LeadAssignment | null; candidates: AssignmentCandidate[]; changed: boolean; reason: string }
export function getActiveAssignment(ctx, leadId: string): LeadAssignment | undefined
export function releaseAssignment(ctx, leadId: string, reason: string, actor: string): void
export function releaseAccountLeads(ctx, accountId: string, reason: string, actor: string):   // inside ctx.db.tx
  { leads: string[]; outreach_cancelled: string[] }
export const GONE_ACCOUNT_REASON: string
export const skill
```
**A lead belongs to the store, never to an account.** The assignment is only who works it now: when the owning account
leaves the fleet (row deleted, or archived with `removed_at`), `removeAccount` calls `releaseAccountLeads` and every
lead goes back to the dealer's pool with its score, stage, signals, evidence and history untouched — nothing about a
lead is stored on the account. `assignLead` then treats a departed account as gone: an active assignment of one is
released and re-ranked, and a **sticky** account that left no longer blocks the lead (a sticky account that merely
became unavailable still asks for a human, unchanged). The hourly `assign_leads` step scans every stage in
`ASSIGNABLE_STAGES` (QUALIFIED … NEGOTIATING, never WON / LOST) without an active assignment, so an orphaned lead is
re-owned on the next run instead of waiting for a new signal.
Routing: rank the accounts of `lead.dealer_id` (section 5.3). Only when that dealer has no eligible account are other
group dealers' accounts ranked (with location points 0). Only leads with `score ≥ qualified`, not suppressed, not LOST/WON
are assigned; everything else returns `assignment:null` with a reason.
### C1 · `src/skills/acquisition/lead-discovery/index.ts`
```ts
export interface DiscoveryLimits { max_posts?: number; max_comments_per_post?: number }
export async function runSearchQuery(ctx, input: {dealer_id: string; query_id: string; limits?: DiscoveryLimits}): Promise<SearchRun>
export async function runDiscovery(ctx, input: {dealer_id: string; goal_id?: string|null; query_ids?: string[]; search_area?: {city: string|null; province: string|null}|null; max_queries?: number; limits?: DiscoveryLimits}):
  Promise<DiscoveryResult>
export function ingestPublicContent(ctx, input: {dealer_id: string; notes: (XhsNoteDetail & {comments: XhsComment[]})[];
  search_run_id?: string|null; query_id?: string|null}): Promise<IngestSummary>     // also the manual JSON import path
export const skill
```

Discovery reports an exhausted, partial, blocked or cancelled batch and records selected, attempted and fully
completed query counts. Exhaustion describes the selected batch. Empty search results can be complete.
Failed note or comment reads leave coverage incomplete even when the provider returned search results.
On retry, historical successful rows with failed reads use the recorded failed-note IDs or legacy audit examples.
When the remaining original coverage cannot be recovered, the batch reports incomplete coverage and stops automatic retries once recoverable reads finish.
### C2 · `src/skills/sales/outreach/index.ts`, `src/skills/sales/follow-up/index.ts`
```ts
export async function prepareOutreach(ctx, leadId: string, opts?: {kind?: OutreachKind; actor?: string}): Promise<Outreach>
export function runSendGuards(ctx, input: {lead: Lead; account_id: string; message: string; fact_refs: FactRef[];
  kind: OutreachKind; human_approved?: boolean; capability: CapabilityStatus}): GuardResult[]
export async function approveOutreach(ctx, outreachId: string, actor: string, editedMessage?: string): Promise<Outreach>
export async function sendOutreach(ctx, outreachId: string): Promise<Outreach>
export function markOutreachSentManually(ctx, outreachId: string, actor: string): Outreach
export function cancelOutreach(ctx, outreachId: string, actor: string, reason: string): Outreach
export async function planFollowUps(ctx, dealerId: string): Promise<Outreach[]>
```
### C3 · `src/skills/sales/{conversation,qualification,appointment}/index.ts`
```ts
export interface InboundResult { conversation: Conversation; message: ConversationMessage; lead: Lead; intents: ConversationIntent[];
  slots: ConversationSlots; reply_draft: ConversationMessage | null; actions: string[]; duplicate: boolean }
export async function processInboundMessage(ctx, input: {account_id: string; platform_user_id: string; username?: string|null;
  content: string; received_at?: string; provider_message_id?: string|null; source: 'provider'|'manual'}): Promise<InboundResult>
export async function pollInbox(ctx, accountId: string, options?: { respectBackoff?: boolean }):
  Promise<{ status: CapabilityStatus; processed: number; reason: string; deferred?: true }>
export async function approveReply(ctx, messageId: string, actor: string, editedText?: string): Promise<ConversationMessage>
export async function sendReply(ctx, messageId: string, actor: string): Promise<ConversationMessage>
export function markReplySentManually(ctx, messageId: string, actor: string): ConversationMessage
export function qualifyLead(ctx, leadId: string): { sales_qualified: boolean; reasons: string[]; missing: string[] }
export function upsertAppointment(ctx, input: {lead_id: string; account_id: string; conversation_id?: string|null;
  time_text?: string|null; scheduled_for?: string|null; vehicle_interest?: string; notes?: string}): Appointment
export function confirmAppointment(ctx, appointmentId: string, actor: string, scheduledFor?: string): Appointment
export function markVisited(ctx, appointmentId: string, actor: string): Appointment
export function markNoShow(ctx, appointmentId: string, actor: string): Appointment
```
Public inbound intake checks current sales authorization. When an authorized inbox read completes after its sales
grant is revoked, the response still records inbound evidence and applies contact or refusal handling. New
qualification, appointments, reply drafts and automatic sends require current authorization.

### C4 · content production
```ts
export async function generatePost(ctx, postId: string): Promise<Post>                 // PLANNED → DRAFTED
export function reviewPost(ctx, postId: string): Post                                 // → IN_REVIEW | APPROVED+SCHEDULED | CHANGES_REQUIRED
export function approvePost(ctx, postId: string, actor: string): Post
export function rejectPost(ctx, postId: string, actor: string, reason: string): Post
export async function publishDuePosts(ctx, dealerId: string): Promise<{ published: Post[]; ready_to_publish: Post[]; skipped: {post_id: string; reason: string}[] }>
export function markPublishedManually(ctx, postId: string, input: {platform_note_id?: string|null; url?: string|null}, actor: string): Post
export async function collectPerformance(ctx, dealerId: string): Promise<{ updated: number; status: CapabilityStatus; reason: string }>
export function recordPostMetrics(ctx, postId: string, metrics: Partial<PostMetrics>, actor: string): Post
export async function draftEngagementReplies(ctx, dealerId: string): Promise<EngagementReply[]>
```
### D1 · operator
```ts
export function parseGoal(text: string, dealer: Dealer, now: Date): GoalSpec
export class AutomotiveOperator {
  constructor(engine: WorkflowEngine)
  submitGoal(ctx, input: {dealer_id: string; text: string; actor: string; confirmation?: GoalConfirmation}, opts?: {background?: boolean}): Promise<{ goal: OperatorGoal; run: WorkflowRun }>
  runDaily(ctx, dealerId: string): Promise<WorkflowRun[]>
}
export function buildWorkflows(): WorkflowDef[]
export function registerAllSkills(registry: SkillRegistry): SkillRegistry
export function generateOperatorReport(ctx, dealerId: string, date?: string): OperatorReport
export async function runOptimization(ctx, dealerId: string): Promise<Record<string, unknown>>
```

### Wave B additive exports & behaviour notes (integration gate — additive; the signatures above are unchanged)
- **A5 lead-scoring (§5.2/§5.3):** `listGroupDealerIds(ctx, dealerId): string[]` (given dealer first) ·
  `evaluateSignalForDealers(ctx, {dealer_ids, text, context, signal_at, authenticity?, preferred_dealer_id?}):
  {results: DealerSignalEvaluation[]; best: DealerSignalEvaluation}` (each dealer's own profile, active config and timezone;
  ties → `preferred_dealer_id`, then input order) · `statedAreaMatch` · `isLegacySignalRow` · `OUT_OF_AREA_FACTOR`.
  `detectIntentRules(text, context?, dealer?, opts?: {now?: Date; tz?: string})`. The `lead_score` decision records
  `inputs.group_dealer_scores[]` and `output.out_of_area_capped / out_of_area_place`; the §5.2 cap also holds at lead level
  (a purchase signal stating an out-of-area place and none stating an in-area place keeps the lead ≤ qualified − 1).
- **B1 lead-deduplication:** `UpsertLeadResult` adds `duplicate`, `dealer_rerouted` · `isPurchaseDetection`,
  `nonPurchaseReason`, `selectPrimarySignal`, `resolveSignalTime` · PolicyError `signal_identity_conflict` (the referenced
  public post/comment was written by another user). `signal_at` is an ISO instant with an offset or a dealer-local wall
  clock; more than 15 min in the future is rejected. A negative / marketing / owner / creator detection never creates a lead;
  the managed-identity guard also matches `xhs_accounts.platform_user_id`. Decisions `lead_qualification`,
  `lead_dedup_merge`; events `lead.created`, `lead.signal_added`, `lead.dealer_rerouted`.
- **B1 lead-research:** `detectIndustryAccount`, `STALE_NOTE_DAYS`; an industry account below CONTACTED is closed LOST and its
  assignment released through `releaseAssignment`.
- **B2 query generation:** `planQueries` (preview, no writes) · `EvolveResult` adds `paused, evaluated,
  best_smoothed_density, changes` · `QueryEffectiveness` adds `failed_runs, last_run_at` · a goal lifts / reactivates a
  shared query only the first time that goal is planned for the dealer (daily re-planning never undoes `evolveQueries`).
- **B3:** `planContent(ctx, input, opts?: {replace?: boolean})` counts every live post of an account in the period toward
  its cadence, so rolling daily plans never over-post · `runTrendDetectionWithProvider` is the skill entry
  (`runTrendDetection` stays synchronous) · `latestBrief(ctx, dealerId, kind, maxAgeDays?, {with_data?})` · headlines label
  synthetic data `【模拟数据】` / `【含模拟数据】` · evidence `source_ref` = `note:<platform_post_id>` |
  `comment:<platform_comment_id>` | `offer:<id>` | `inventory:<id>` · decision `research` with `subject_type:
  'research_brief'` · an xhs brief does not count buyer questions that name only models outside `scope.models`
  (`namesOnlyOutOfScopeModels`).
- **B4 analytics:** `resolvePeriod` returns `{from, to, timezone, is_today}` · funnel rows add `reached` ·
  `AccountOverviewRow.persona_name: string | null` · the skill returns `{kind, result}` for kinds
  `dashboard|inbox|funnel|attribution|accounts|lead_detail` · the plain functions are read-only.
- **B5 account-assignment:** `classifyLeadIntent`, `assignmentConfidence(candidates, chosenAccountId?)`, `summarizeFactors` ·
  industry / dealer-sales leads below CONTACTED are never assigned; CONTACTED-or-deeper leads are exempt from the score guard ·
  a new owner cancels every other account's undelivered outreach for the lead · `releaseAccountLeads` frees a departing
  account's leads (event `lead.assignment_released`, reason `GONE_ACCOUNT_REASON`); leads are never deleted with an account.
- **Gates:** `test/integration/contracts-wave-b.test.ts` (compile-time + runtime §8 B checks) and
  `test/integration/acquisition-core.test.ts` (the real acquisition chain over the simulation corpus).

## 9. Fixture canon (shared by A1 dealer fixture, A2 corpus, tests and demo)

- Group key `zj-bmw-group` "浙沪宝马经销商集团". Dealers: `hz-bmw` 杭州宝马中心 (杭州/浙江) and `sh-bmw` 上海宝马中心 (上海/上海).
- `hz-bmw` accounts (platform_account_id → type · nickname · focus):
  - `xhs-hz-official` official · 杭州宝马中心官方 · all models
  - `xhs-hz-sales-wang` salesperson · 销售小王·杭州宝马 · i3, 3 Series (salesperson_name 王磊)
  - `xhs-hz-sales-li` salesperson · 李姐聊宝马 · X3, X1 (salesperson_name 李娜)
  - `xhs-hz-i3` model_specialist · i3电车研究所 · i3, i4
  - `xhs-hz-guide` local_guide · 杭州买车攻略君 · all, Hangzhou buying guides
  - `xhs-hz-story` customer_story · 宝马车主故事馆 · customer stories
- `sh-bmw` accounts: `xhs-sh-official` official · 上海宝马中心官方; `xhs-sh-sales-zhao` salesperson · 赵哥说车·上海宝马 · X3, 5 Series.
- `hz-bmw` inventory includes: i3 eDrive35L 白/红 ×1 in_stock, i3 eDrive35L 黑/黑 ×2 in_stock, i3 eDrive40L 灰/黑 in_transit,
  X3 xDrive25L 白/棕 ×2 in_stock, X3 xDrive30L 黑/黑 ×1 in_stock, 3 Series 325Li 蓝/黑 ×1 in_stock.
- Own published notes (`posts.platform_note_id`): `note-own-hz-i3-001` (by `xhs-hz-i3`), `note-own-hz-x3-001` (by `xhs-hz-sales-li`).
- Corpus users: `u-hz-buyer-001` … ; the SAME user `u-hz-buyer-001` comments on ≥3 different notes (dedup); `u-negative-001`
  later replies "不需要，别再发了" (suppression); `u-dealer-spam-001` is a competitor salesperson ("私信我底价") — never a lead.
- The fixture is **fictional demo data**. Production dealers are configured by importing their own Dealer Brain bundle
  (`node src/cli.ts dealer import <file>` or the 系统 → Dealer Brain page); nothing in `src/` hard-codes a dealer.

## 10. Production, real data & deployment contract (v3)

### 10.1 Data provenance (migration v3)
- `DATA_MODES = live | simulation | import | manual | unknown` on `public_posts`, `public_comments`, `search_runs`, `leads`.
  `live` = fetched from Xiaohongshu by a provider whose `mode === 'live'`; `simulation` = synthetic corpus; `import` =
  operator-supplied JSON of real public content (`ingestPublicContent` without a provider); `manual` = typed by a human.
- `leads.data_mode` = mode of the signal that created the lead; becomes `live` as soon as any live signal merges.
- Every lead keeps its exact source: `lead_signals.public_post_id/public_comment_id` → `public_posts.url`
  (`https://www.xiaohongshu.com/explore/<note_id>?xsec_token=…`) + comment id + verbatim `content`. The console links to it.
- `APP_ENV=production` refuses `XHS_PROVIDER=simulation` at startup and the demo seeder refuses to run. There is no silent
  fallback from `mcp` to simulation: an unreachable / logged-out instance surfaces as UNAVAILABLE / REQUIRES_AUTH.

### 10.2 Actor classification (before scoring)
- `ACTOR_TYPES = BUYER | OWNER | CREATOR | DEALER_OR_SALES | ENTHUSIAST | UNKNOWN`,
  `classifyActor(detection, prefilter?)` in `src/domain/actor-classification.ts` (pure), first match wins:
  marketing (`is_marketing`, role `marketing`, evidence `marketing_account|industry_account`) → DEALER_OR_SALES ·
  role `owner` / evidence `already_purchased` → OWNER · role `creator` / evidence `content_creator` → CREATOR ·
  `is_purchase_signal` → BUYER · prefilter passed, automotive, not negative → ENTHUSIAST · else UNKNOWN.
- Persisted on `lead_signals.actor_type` and `leads.actor_type` (BUYER once any buyer signal exists; lead-research
  `industry_account` → DEALER_OR_SALES). Only BUYER signals create leads (unchanged `is_purchase_signal` rule).
- Dealer store / sales accounts are recognised by naming convention, never by brand (`DEALER_ACCOUNT_NAME_RE` in the
  automotive lexicon: `…销售服务中心`, `…汽车…店`, `<品牌>汽车 | 小李`, `福利官`, `销冠`), by store phrasing and contact
  homophones (`品鉴`, `展车到店`, `厚台`/`🐍信`) and by stacked promotion terms (≥ 3, or 2 without a question). Calibrated
  on the first live capture (`test/unit/nlu/fixtures/xhs-live-dealer-posts.json`, 19 of 23 texts from sellers).

### 10.3 One Xiaohongshu session per managed account
- Endpoint per account: env `XHS_MCP_ACCOUNTS` (wins) or `xhs_accounts.mcp_endpoint_url` (unique). Bearer tokens only via env.
- `xhs_accounts.platform_user_id` (verified id of the logged-in XHS user), `auth_checked_at`, `auth_detail`; `auth_state` is
  refreshed from live capability probes, never assumed.
- Optional provider auth API `XhsProvider.auth` (live provider only): `status(accountId|null)`,
  `loginQrcode(accountId|null) → {already_logged_in, image_data_url, expires_at}` for in-console QR login.
- Login window (additive): Xiaohongshu rejects QR logins scanned from the instance's headless browser. With
  `XHS_LOGIN_HELPER` + `XHS_MCP_DATA_DIR` configured, `auth.visibleLogin.start(accountId|null)` / `.status(…)` →
  `XhsVisibleLoginJob {state: running|succeeded|failed, instance, started_at, finished_at, expires_at, detail}` runs
  `tools/xhs-visible-login` for a **loopback** instance only, writing `<XHS_MCP_DATA_DIR>/<instance>/cookies.json`
  (instance = `research` or the platform account id; the running instance reads it on its next call). Skill:
  `startLoginWindow(ctx, accountId|null, actor)` (audit `account.login_window_opened`) / `loginWindowStatus(ctx, …)`;
  API `POST /api/accounts/:id/login-window[/status]`, `POST /api/research-session/login-window[/status]`. Remote
  instances: `scripts/xhs-mcp-fleet.sh login <instance>` on their own host. The job also carries
  `qr: {stage: login|verify, image_data_url} | null` — the QR code the real window shows right now (the helper's `-qr`
  copy; `verify` = Xiaohongshu's identity check after a login from a new device), so the console dialog can be scanned
  where the window cannot be seen. `visibleLogin.windowHere` is false where nobody watches the window: with
  `XHS_LOGIN_AGENT_DIR` the windows are opened by the login agent (`node src/cli.ts login-agent`,
  `src/providers/xhs/login-agent.ts`), which runs as the instances' user and talks to the console only through that spool
  directory (`<instance>.request` → `.running` → `.result`, `<instance>.qr.png`).
- Instance pool (additive): `XHS_MCP_POOL` (`name=url,…`, e.g. a server's systemd slots) → `auth.instancePool.list()`.
  `startAccountInstance` binds an account without an instance to a pool instance no account row (removed ones included)
  has ever used (audit `account.instance_assigned`, PolicyError `xhs_instance_pool_exhausted` when none is left); an
  account bound to a pool URL logs in under the pool name.
- Removing an account (migration v6, additive): `removeAccount` always succeeds. It first releases every lead the
  account owns (`releaseAccountLeads`) and cancels that account's undelivered drafts. An account that never contacted a
  customer and published nothing is then deleted outright; one that did (sent DM, conversation, appointment, post,
  comment reply) is **archived**: `removed_at` is set, `status` becomes `disabled` (so it is ineligible everywhere),
  `platform_account_id` / `mcp_endpoint_url` / `platform_user_id` / `platform_profile` / auth fields are cleared so the
  same Xiaohongshu account can be added again, and the row stays only so its history keeps an author. Fleet listings
  (`getAccountSessions`, `listFleet`, `accountsInScope`, `getAccountsOverview`, the console's account pickers) exclude
  `removed_at IS NOT NULL`; name lookups for history do not. Audit: `account.deleted` / `account.archived` with
  `leads_released`.
- Adding an account (additive): where the console's own host runs the instances (`XHS_MCP_BIN` + `XHS_MCP_DATA_DIR` +
  `XHS_MCP_TOKEN`, loopback), `auth.localInstance.start(accountId, {reserved_ports?, known_port?})` →
  `XhsLocalInstance {instance, url, port, pid, started, detail}` starts that account's own instance in the fleet-script
  layout (`<XHS_MCP_DATA_DIR>/<instance>/{cookies.json,server.log,pid,port}`, first free port above
  `XHS_MCP_BASE_PORT`, `AUTH_TOKEN` = `XHS_MCP_TOKEN`, detached, reported only after its `/health` answered). Skill
  `startAccountInstance(ctx, accountId, actor)` binds it with `setAccountEndpoint` (audit `account.instance_started`);
  API `POST /api/accounts/:id/instance`; console 账号 → 启动本机实例. One process per cookies file: a healthy instance
  is reused (`started: false`), a live but silent one is reported, env-pinned accounts are refused. The instance starts
  logged out — `auth_state` stays `unknown` until a probe runs. Hosts that run instances elsewhere (systemd slots,
  Docker, another machine) leave `XHS_MCP_BIN` unset and keep using `scripts/xhs-mcp-fleet.sh` + the endpoint field.
- Account profile (migration v4, additive): `auth.status` also returns `profile: XhsOwnProfile | null` parsed from the
  same `get_my_profile` call (`profileFromMyProfile`: nickname, red_id, avatar_url, bio, ip_location, follows, fans,
  liked_and_collected, own notes with cover / likes; counts the web leaves empty are null, never 0).
  `syncAccountAuth` stores it on `xhs_accounts.platform_profile` (JSON) + `platform_profile_at` only when the account's own
  session is confirmed (never on a wrong-account or bound-elsewhere login). The console renders images through
  `GET /media/xhs-image?src=` (session required; `*.xhscdn.com / *.rednotecdn.com` only, https, no redirects, image types, ≤ 2 MB) because
  the console CSP allows same-origin images only; signed cover URLs expire and are refreshed by the next login check.
- One call at a time per instance: the live provider queues `tools/call` per instance URL; concurrent `auth.status`
  probes of one instance share one probe; while a QR / window login is pending, a logged-out status skips
  `get_my_profile` (it hangs 60 s when logged out).

### 10.4 Human send accountability
- `outreach.sent_by` / `conversation_messages.sent_by` record the operator who sent a message by hand (`SENT_MANUALLY`,
  `sent_manually`). `SENT` / `sent` still require a provider-confirmed message id.

### 10.5 Runtime
- `src/app/config.ts` (`loadConfig(env)`, validated, secrets redacted in logs) · `src/app/bootstrap.ts`
  (`createRuntime(config) → {ctx, engine, scheduler, operator, close}`; migrates, recovers interrupted runs, registers skills
  and workflows, ensures schedules) · `src/server/` (JSON API + console, `/healthz` liveness, `/readyz` DB + provider
  readiness, cookie session auth required when `APP_ENV=production`) · `src/cli.ts` (serve, migrate, dealer import/export,
  seed-demo, goal, run, doctor, xhs-login).

### 10.6 Integration notes (binding)
- **Provenance is written by `upsertLeadFromSignal` for every signal path** (discovery, lead research, replies, 聚光
  imports, direct callers): `lead_signals.actor_type = detection.actor_type ?? classifyActor(detection)`;
  `SignalInput.data_mode` (optional) → else the linked public comment / post row's `data_mode` → else `import` (import
  signals) · `manual` (replies) · provider mode (profile signals) · `unknown`. `leads.actor_type = aggregateActorType(...)`
  (industry evidence → DEALER_OR_SALES; lead research also sets it), `leads.data_mode` upgrades to `live` and never
  downgrades. Lead discovery's own provenance update is kept and idempotent.
- **Console CSRF**: state-changing requests pass with `x-console-request: 1`, or browser fetch metadata
  `Sec-Fetch-Site: same-origin`, or a same-origin `Origin`; cross-site fetch metadata is always rejected.
  `Referrer-Policy: same-origin` (a `no-referrer` policy made browsers send `Origin: null` and broke the login form).
- **Unverified state is never shown as fact**: an account's login pill reads 登录未检测 until a live probe has set
  `auth_checked_at` (imported `auth_state` is a declaration, not a verification). The console's default dealer is the
  one operating the largest active account fleet.
- **Live login checks are never reused**: capability probes and `auth.status` always ask the instance, so a session that
  just logged in or expired is seen immediately (syncing N accounts on one shared instance costs N browser checks).

### Console-owned post image uploads (2026-10-28)

`POST /api/posts/:id/upload-image` accepts one binary PNG/JPEG/WebP raster, at most 2 MiB, through the existing authenticated and CSRF-protected console router. The server assigns a random filename in `DATA_DIR/post-media` and attaches it through the existing `setPostImages` status guard and audit path. SVG and arbitrary files are refused. Upload does not approve or publish a post. Existing `/images` JSON contract remains unchanged and handles ordering/removal.

`GET /api/posts/:id/image/:name` is authenticated and serves only server-managed raster files still attached to that exact post. It cannot read arbitrary supplied filesystem paths. Uploads are stored on the console host; a publisher running on a different host must use shared storage or existing URL-based image inputs. Video remains the existing publisher-host file-path workflow; no browser video upload is claimed.


### 10.7 Scan-first account binding and explicit duties (migration v13)

`account_onboarding` reserves a private login endpoint independently of `xhs_accounts`. POST
`/api/dealers/:id/account-onboarding` accepts optional `source_account_id` for configuration fork; GET and DELETE
`/api/account-onboarding/:id` inspect/cancel the actor-owned attempt. POST `.../:id/confirm` accepts
`salesperson_name`, optional `account_type`, and explicit `duties`. It creates a managed account only after a fresh
platform identity probe and transactional duplicate check. Confirmation is idempotent. Identity/profile/endpoint
are never accepted from client input. Login attempts expire after 15 minutes. Cancelled reservations are released
only after the helper ends and logout succeeds; interrupted cleanup is quarantined until 15 minutes beyond attempt
expiry before retry. Reservation tombstones survive dealer deletion to prevent accidental session reuse.

`auth.status(accountId, {freshIdentity:true})` bypasses nickname-based identity caching and waits for existing normal
probes before starting a new identity read. Scan verification and confirmation both use it. The confirmation step
cannot resurrect a cancelled attempt. Legacy manual-add APIs remain supported.

The v13 account `duties` and `forked_from_account_id` columns remain for compatibility. V14 moves operational responsibilities and the user-facing Fork operation to Workers (§10.8). Scan confirmation now needs identity and owner only; old clients may still supply duties or a source account. No binding operation enables the scheduler or grants sending/publishing approval.

The onboarding GET starts identity verification in the background and reports an additive `phase` immediately; subsequent polls return the verified identity or an actionable error. Observable helper progress distinguishes waiting for scan, phone confirmation, extra security checks, session saving, and unresolved page transitions. Absence of a QR never implies success. Confirmation still performs a fresh identity check, and completion is shown only after persisted binding succeeds. The client shows a compact progress bar with separate login and profile-reading stages, hides stale QR images, bounds requests, and reconciles uncertain POST results with GET rather than automatic resubmission.

### 10.8 Workers and shared account resources (migration v14)

Workers are dealer-scoped execution configurations, independent of platform accounts. `workers` stores name, instructions, explicit duties, active/paused status and fork ancestry; `worker_account_grants` records many-to-many access to managed accounts. `worker_tasks` stores explicit requests, account/target, request key, status, attempts, actual output/error and workflow run linkage. Existing account/business tables are preserved. Legacy explicit account duties become paused worker configurations; archived accounts do not become runnable resources.

Worker Fork copies configuration and selected grants into a paused worker. Credentials, account identities, history and live jobs are never copied. Account onboarding remains scan → fresh platform identity → owner confirmation. The account page no longer assigns duties or offers account Fork.

Management API: GET/POST `/api/dealers/:id/workers`, PATCH `/api/workers/:id`, POST `/api/workers/:id/fork`. Execution API: GET/POST `/api/workers/:id/tasks`, POST `/api/worker-tasks/:id/retry`. All use existing console authentication, CSRF and actor audit. Task request keys prevent duplicate submissions; reusing a key with different inputs is rejected.

Global task tray: authenticated GET `/api/dealers/:id/task-progress` is a read-only presentation projection of that dealer's Workers. It includes active tasks plus terminal results from the previous 24 hours (up to 50 rows), sanitized worker/account names, recorded result summaries, timing, recovery state and dealer-scoped task/result links. It never schedules, retries, sends or publishes. Queue/running/result stages reflect persisted task status only; no synthetic percentage or invented provider sub-stage is exposed. The shared header component preserves the last snapshot during network failure, uses a bounded request timeout and pauses polling in hidden pages. Task links use `view=history#task-<id>`; the Worker history opens that exact record. Draft results link to the existing draft review page and never imply publication.

V1 allows only manual `research`, `discovery`, `voice`, `draft` and `qualification` actions, mapped to existing skills. Duties select eligible actions; grants select eligible accounts. Draft/qualification targets must belong to the same dealer and selected account where applicable. Jobs run serially and persist workflow evidence. Eligible transient or restart-interrupted tasks can resume automatically for up to three total attempts. Creating, activating or forking a worker starts no task.

Worker discovery selects up to eight queries. Retries resume the original run with the saved query membership, texts
and area. Completed queries and pending note checkpoints are carried forward. An empty scope can be selected again
after configuration. Cancellation or lost Worker authorization stops subsequent operations.

The scoped provider allows selected-account reads and denies platform writes, including messages, publication, comments, likes and session mutation. Runtime authorization is rechecked around provider calls and before local mutations. Removing grants, pausing a worker or deactivating an account blocks subsequent operations, without pretending to undo already completed work. Ordinary non-worker business interfaces retain their existing review/capability protections. A configured responsibility does not imply platform availability or permission to send.

Instructions supplement supported model prompts; deterministic skills retain typed contracts. Workers V1 does not expose arbitrary skill/tool calls, recursive subagents or autonomous scheduling. Results must disclose actual data/provider availability rather than infer successful live execution from a completed task alone. See `docs/WORKERS.md` for operation.


### Dual-site read-only account testing

`XHS_MCP_REDNOTE_POOL` adds explicitly designated Rednote instances alongside the unchanged `XHS_MCP_POOL`. Onboarding accepts `site: mainland|rednote` (default mainland), reserves only a matching site's endpoint, and refuses a different-site active attempt. The Rednote instance uses its own cookie directory, sidecar and isolated reader binary; no cookie domains are translated and no existing mainland process is replaced. Verified profiles persist `site` metadata and own-note URLs use that site. Fresh identity checks, owner confirmation, duplicate identity detection and cancellation quarantine remain mandatory. The Rednote test reader advertises only login status, own profile/notes, and logout for session cleanup; searches, messages, notifications and publication are unavailable. Legacy account preparation only allocates mainland slots.

### Replacing unfinished login attempts

A new onboarding POST supersedes unfinished attempts for the same actor/store, including another site. Starts and explicit cancellation are serialized per actor/store. Old attempts are invalidated before replacement, and late identity/confirmation results cannot resurrect them. Cleanup is shared per runtime and an in-progress cleanup claim is never overwritten. A reserved endpoint is released only after acknowledged helper termination and successful logout. The login agent consumes cancellation requests, aborts the helper process group, removes stale QR artifacts and acknowledges only after exit. Unknown detached helpers after an unmanaged agent restart remain quarantined. The production unit explicitly uses `KillMode=control-group` and declares `XHS_LOGIN_AGENT_MANAGED_GROUP=1` so startup can trust service-manager termination of the previous invocation. Standalone operators must stop orphan helpers before manually resolving orphan markers. UI replaces the previous dialog, labels the site, displays preparation progress and offers “更换二维码”. Completed accounts and other operators' attempts are not superseded.

### Onboarding recovery
The console supplies a random `bind_<UUID>` request ID for provisional creation. Retrying a lost creation response reuses that ID; the server validates actor/store and request parameters before replaying the existing attempt. A replaced/cancelled attempt cannot be revived by retry. Client polling discards responses for older attempts. Transient failures use bounded backoff; repeated identity verification failures keep their recovery budget across no-progress responses. Opted-in dual-site instances retain the same browser and onboarding attempt across trusted HTTPS Xiaohongshu/Rednote redirects. The helper verifies the actual site on a fresh page before committing its site marker; cookies are never translated between sites. The agent publishes only the verified site marker to the provider, which restores restrictions after restart. Rednote calls remain limited to own-profile/status reads and session cleanup. Existing single-site instances are not automatically opted in. Confirmation response uncertainty triggers GET reconciliation only, never automatic confirmation resubmission. Phone authorization and explicit account ownership confirmation remain user actions.

### 10.11 Identity-first binding and background notes (migration v15)

Optional `XhsAuthApi.identity(accountId)` reads basic authenticated identity without feeds; `profile(accountId)` reads full own-profile/notes. The MCP adapter exposes `get_my_identity` and shares concurrent reads per endpoint/kind. Binding and confirmation each perform a fresh lightweight check, with legacy-provider fallback. Root authenticated `userId` supports zero-note accounts; missing/mismatched IDs cannot overwrite a bound profile.

The binding transaction queues `account_profile_sync` with the bound identity and endpoint snapshot. The server processes one readonly profile read at a time, rechecks that snapshot before and after the call, and never changes binding success on note failures. Jobs retry at most three times with delay and recover interrupted reads on restart. `GET /api/accounts/:id/profile-sync` exposes queued/running/succeeded/failed states and proxied note previews through existing authentication. Both the completion dialog and account page show independent note progress; no scheduler, messaging, or publishing is enabled.

### Live workspace aggregate (2026-10-31)

Authenticated `GET /api/workspace?dealer=…` returns a read-only dealer-scoped aggregate for the React workspace. It explicitly selects display fields, proxies account avatars and excludes connection credentials. Unknown dealers return 404; an omitted dealer follows the console default. Content is bounded to 200 records with pending review first, goals to 50 and runs to 20. Counts cover the full dealer. Loading the endpoint starts no workflow. Existing mutation/CSRF/capability APIs remain unchanged; operational UI links retain dealer context. `/operations` retains the previous goal console. `frontend/dist` contains only build assets and is served under `/assets/workspace/`.

`operations` is the workspace's read-only operational projection. Today counts use `ctx.clock` and the dealer timezone (created leads/content and actual published timestamps, never inferred qualified leads). Activity is the latest 12 of 20 dealer runs with existing step/Worker output summaries and measured finished duration. Attention includes the latest observed failure/blockage per workflow+goal or Worker+action in those 20 runs and active accounts requiring authentication; it is a review aid, not an unresolved-incident ledger. Subsequent success for the same responsibility suppresses its earlier failure. Running and pending jobs remain distinct. Schedule descriptions use the existing evaluator; disabled scheduling never advertises a next execution timestamp. Reading this projection neither schedules nor executes work.

Queue item display context includes the owning account nickname (scoped to the selected dealer) and stored customer handoff/appointment context. Appointment titles identify the customer rather than only the requested vehicle. Single-item workspace actions deep-link directly to the item; multi-item categories retain counted queue navigation. Activity business links are explicitly general work surfaces unless a precise association exists; an aggregate count never implies a run-specific set of customers.

### Business-page review and recovery presentation

The CRM lead detail delegates pending reply editing/sending to the conversation workbench so the same failed/unknown-send protections apply at both entry points. Missing conversation links show a recovery destination scoped to the selected dealer. Do-not-contact reply drafts remain stored but are excluded from the actionable reply-approval queue; human handoff records remain visible for review.

Content approval remains the existing `IN_REVIEW → SCHEDULED` transition after revalidation. The console states this consequence and shows configured media, schedule freshness, current scheduler availability, and the latest recorded publishing failure; these are presentation facts, not a promise of successful publication. Failed posts retain the existing manual publication reconciliation route.

`/operations` is the operating-goal register and creation entry. It shows all stored goals and separates goal status from the latest run. Prior analytics remain in an auxiliary disclosure; the shared workspace queue owns current intervention counts. Account authorization and account enabled status do not imply a fresh authenticated session or available platform capabilities.

## Mandatory human review for private messages (supersedes legacy AUTO behavior)
Generating outreach or processing an inbound message only creates an unsent draft, even when stored policy is AUTO.
DISABLED remains blocking. Outreach approval records the human reviewer and does not send; sending requires a
separate explicit action. Legacy policy:AUTO approvals cannot send until reviewed again by a human. Conversation
reply submission requires review and explicit confirmation in the console. No generation, polling, or scheduled
workflow may send a private message as a side effect. Existing content publication policies are unchanged.

### System maintenance and human attention (2026-11)

`operator/system-maintenance.ts` owns a serialized background loop independent of business scheduling. It never sends or publishes. Migration 16 stores maintenance attempts, backoff and results. Active, non-removed account sessions are checked automatically; concurrent manual/background checks share one request. Network/identity uncertainty is not a logout. Login entry points prepare a missing isolated environment before presenting the QR code. Explicit phone authorization remains human.

Interrupted read/research/qualification tasks can recover within three total attempts, subject to current Worker grants, account scope and pause state. A completed workflow is reconciled without rerunning. A started draft is retained, never automatically overwritten. Outbound sends and publishes are excluded from recovery.

Unknown publication outcomes are read back from the verified owning profile, then matched using exact title/body, author and publication time. Only unambiguous evidence marks publication successful. Three successful but inconclusive reads request human confirmation; transport failures back off automatically. Requeue is blocked during verification. Missing data, reviews and final send/publish decisions remain human; stale checks and historical technical failures do not belong in the action queue. No global scheduler or approval policy is enabled by this maintenance loop.

### Draft image composition
The optional `AppContext.contentImages` renderer produces private PNG text cards under `DATA_DIR/post-media`. Runtime wires an isolated headless browser renderer; its documents have no scripts or external resources. Post generation attaches rendered cards plus same-group, matching-model vehicle photos and records provenance in `post.images_generated`. This is typesetting of existing verified copy, not a claim that a generative image model is configured. `POST /api/posts/:id/generate-images` backfills DRAFTED / CHANGES_REQUIRED / IN_REVIEW copy, preserves user media, deduplicates in-flight work, rejects concurrent edits, and clears review by returning to DRAFTED. Existing authenticated post-image serving and publication approval gates apply.


### Reference-based draft media (migration 17)
`AppContext.sceneImages?: SceneImages` provides `generate(prompt, references): Promise<{path, model}>`; `ContentImages.attach` copies reviewed reference files to private post media. Reference assets are dealer-group scoped, with brand/model/year/angle/source provenance. `composeVisuals` chooses official images or reference-guided AI scenes, and `post_visual_jobs` records running/ready/succeeded/failed phases and manifests. `GET /api/posts/:id/visual-status` follows existing post authorization. No generation path sends, approves or publishes. Gateway configuration is opt-in through `IMAGE_PROVIDER=vercel`, `IMAGE_MODEL` and the existing private gateway credential.

The vehicle reference library adds authenticated `POST /api/vehicle-references?dealer&brand&model&year&angle`, `POST /api/vehicle-references/:id/replace?dealer&version`, and `GET /api/vehicle-references/:id/image?dealer`. Upload bodies are bounded PNG/JPEG bytes; replacement checks a path-derived version before and after I/O. Prior source files and already-copied draft media are retained. No inventory or publication state is changed.

### Content creation workspace (migration 18)
`operator/content-creation.ts` owns manual, persistent creation jobs independently of autonomous Workers. `/content/create` and authenticated `/api/creations` create 1–3 reference-guided portrait images with optional copy. Dealer-scoped idempotency keys deduplicate requests; references are snapshotted, generated image versions are immutable, and one active job per creation is enforced in SQLite. The queue processes jobs after the response and persists each image before the next. Restart interrupts uncertain in-flight requests without recharging automatically, while queued work resumes. Explicit retries preserve completed images and versions. Images-only results persist without a platform account; saving a post requires an active account in the same dealer, complete images and copy. Saved posts always return to DRAFTED with REVIEW_REQUIRED; content review cannot auto-schedule studio posts even on an AUTO account. No creation route sends or publishes. Copy follows the primary LLM choice, including explicit disablement. When Vercel AI Gateway is selected, `STUDIO_TEXT_MODEL` optionally overrides the primary text model for copy; Gateway requests for Studio copy are retried only through the creation job.

### Expanded reference catalog (migration 19)
Reference assets carry optional `caption` and `color` metadata. Imports validate every image and source before a single transactional append, deduplicate by group/source URL, and never update existing assets or inventory. The library groups by model, shows one cover, and loads the year/angle gallery on disclosure. Filters update covers without expanding every model. Creation deep links carry model/year; automatic references distinguish model suffixes (e.g. `+`) and prefer distinct angles and an explicitly requested color. Secondary references explain geometry; the first reference controls paint/trim.

### Console business run outcomes

`src/server/pages/run-view.ts` owns the derived `RunView.outcome` (`pending | running | completed | partial | blocked | failed | cancelled`) and `outcome_label`. Goal execution labels, run lists/details and workspace activity use these fields; persisted workflow status remains unchanged. A successful workflow with blocked business work is `blocked`; completed business work with unavailable later steps is `partial`. Explicit idle skips count as completed work. Missing historical output is displayed as `结果未记录`, never inferred zero counts. Workspace operational evidence exposes the same outcome fields for frontend rendering.

### Goal search scope (2026-11 remediation)

`GoalSpec.category?: 'new_energy' | 'electric'` records explicit category intent. Generic category goals produce
brand-independent buyer queries: new_energy includes EV/PHEV/EREV, electric means EV. Province-only goals never
inject the dealer city; nationwide goals never inject dealer geography. Search geography is independent of service
geography; §5.2 scoring and §5.3 routing remain binding.

`selectQueriesToRun(..., queryIds?)` filters membership before ranking/exploration; an explicit empty list selects
nothing. Goal workflows persist `goal_spec`, `query_ids`, and `search_area` in `ensure_queries` output, then pass the
IDs and area to discovery (including shared texts whose original goal_id belongs to an earlier goal). Direct discovery
with a goal and no explicit IDs matches the current buildQueryPlan texts against persisted rows; it never fills spare
slots with unrelated queries. Unknown/foreign goal IDs and foreign query IDs fail validation.

Before provider calls, `discovery.scope_selected` records the selected query IDs/texts and search area on the run-bound
audit event. Workflow outputs and audit events are historical snapshots; goal/catalog edits do not rebuild them.
A discovery batch executes its selected query text snapshots and fixed area even if rows change between calls.

Named brand/model/category intersections are binding too: catalog powertrain (lexicon fallback) must satisfy the goal;
new_energy accepts EV/PHEV/EREV and electric only EV. Incompatible or unconfirmed explicit models/competitors fail with
visible scope correction rather than dropping the category or model. Brand/category scope with no eligible catalog
models also requires correction. Named-category query texts include the energy category, and fuel competitors are
excluded. Detectable unresolved explicit brand intent, including ordinary `浙江未收录品牌客户`, raises a Chinese scope
clarification before fallback; plain geographic goals and references to 本店品牌 remain valid generic goals.

### Task lead attribution (console)

`getTaskLeadResults(ctx, dealerId, workflowRunId)` in `src/server/lead-task-results.ts` returns
`{ lead_ids, new_lead_ids, repeated_lead_ids, unattributed_count }`. Run/goal membership is store-validated.
`workflow_signal_hits` records each run/signal pair once inside dedup's synchronous transaction, including exact
signal duplicates; creation attribution is preserved on subsequent hits. First-touch query/search fields never change.
Historical signal/search-run links and exact `discover.leads_touched` output prove membership; unknown historical
creation attribution contributes to `unattributed_count`, never new/repeated. Present lead ownership gates access
if a lead moved stores. Recently cached notes skipped without ingestion remain skipped, not repeated-customer claims.

`workflow_signal_searches` (migration 21) snapshots each observed run/signal/query text inside the same synchronous
transaction, including repeated signals and different queries in one task. No historical query association is backfilled.
The read-only `lead-origins.ts` projection accepts an older signal query only for its own recorded search-run task;
other task hits retain an unknown search term. Unknown task/search evidence is displayed explicitly. `LeadCardView.origins`
adds task title/time and matching signal references; scoped cards select their quote/evidence from that projection.

`/leads` and `/api/leads` accept `workflow_run_id`, `goal_id`, `search_term`, `discovered_from`, `discovered_to`.
`search_term` is an exact retained query-text match in the same selected task/goal scope, applied before pagination.
Discovered bounds are dealer-local dates, inclusive days converted to half-open UTC bounds on `leads.created_at`;
existing `from/to` retain last-signal semantics. Every predicate applies before pagination; API `total` and page
counts use that same predicate. Task links include closed leads and retain scope through detail/return navigation.

### Console message queue classification

`src/server/message-queue.ts` exports `MessageQueueFilter = 'review'|'ready'|'sent'|'failed'|'needs_human'|'all'`,
`messageQueueBucket(status: OutreachStatus, outcomeUnknown: boolean)` and the read-only `messageQueue(ctx, dealerId)` projection.
Cancellation removes active work before considering stale unknown evidence; confirmed sends retain their provenance.
Unresolved sends (including in-progress reservations) belong to `needs_human`, never ready or retryable failed.
Reply drafts use the latest `reply.approved` / `reply.send_failed` audit evidence, not draft status alone.
Work queue totals count **待办项** (messages plus separate handoffs/content/appointments); inbox tabs and positions
count **会话**, grouping all matching messages without dropping older outreach or drafts. `filter=review` only means
unreviewed messages. Inbox account/task scopes use `account_id` and `workflow_run_id`, validate dealer ownership,
and survive tabs, back and next links; invalid scopes return zero matches and invalid filters show an error.

### Outreach batch review (T5)
`POST /api/outreach/batch-review` is authenticated and CSRF-protected. Body: `{ dealer_id,
action: 'approve'|'reject', items: [{ id, expected_updated_at, snapshot_token }] }` (1–50 unique
outreach ids). `outreachReviewToken(row)` supplies an opaque SHA-256 complete-row snapshot;
timestamp and token are both required, including for same-millisecond content edits. Foreign-dealer
ids reject the entire batch before writes. Ordered results use `applied|unchanged|conflict|blocked|not_found`
and fixed human-facing reasons. Missing ids and individual failures do not undo other results.
`reviewOutreachBatch(ctx, dealerId, items, action, actor)` only reviews current DRAFT/READY_FOR_REVIEW
outreach, never conversation replies and never sends. Unknown/in-progress send outcomes remain locked.
`approveOutreach(..., editedMessage?, expected?)` and `cancelOutreach(..., reason, expected?)` accept
optional `OutreachReviewVersion {expected_updated_at,snapshot_token}`. Approval rechecks the complete
row after capability awaits and inside its commit transaction. Replays using an old snapshot conflict;
an up-to-date already processed snapshot is unchanged with no writes or duplicate audit.

### Contact availability and correction (additive, 2026-11-02)

`Lead.contact.phone/wechat` are current availability, independent of attained CRM stage. Historical
conversation slots are evidence only and cannot restore or qualify a cleared number. `contact=any|phone|wechat|none`
on `/leads` and `/api/leads` filters actual trimmed fields before pagination and totals; badges expose presence only.

`src/skills/operations/crm/contact.ts` exports `contactVersion(lead): string` and
`updateLeadContact(ctx, leadId, {phone?:string|null,wechat?:string|null}, options): Lead`.
Options require `dealer_id`, `actor`, `reason`, `source` (`conversation|juguang|operator`), optionally
`reference`, `provided_at`; operator writes require `expected_updated_at` **and** `expected_contact_version`.
`PATCH /api/leads/:id/contact?dealer=<selected dealer>` accepts the same field patch, reason and both expected
values. Obtain the opaque `contact_version` from GET `/api/leads/:id` or a successful PATCH. This additive
version is required because timestamps can repeat within one millisecond. A stale version returns 409 and writes
nothing; omitted fields stay unchanged, null explicitly clears, empty values fail validation. Manual phone input
normalizes spaces/dashes; WeChat accepts explicit IDs or phone-as-WeChat. The UI retains input on errors and
requires the user to reload/review a conflict rather than retrying over a newer edit.

Contact JSON has additive `revision`, per-field `provenance` (source, recorded/provided times, source reference,
actor, reason), and `rejected_values`. Immutable `lead.contact_updated` audit events contain field before/after
and provenance before/after. Unproven old metadata is explicitly legacy; imports never invent message references.
Conversation references must resolve to an inbound message of this lead. Replaced/cleared operator values cannot
be restored by subsequent extraction/import; an explicit operator correction may restore one after review.
Unchanged resubmissions do not invent provenance or events. Transactional contact/audit/forward CRM changes
roll back together. Clears preserve stage, terminals and DNC. Ambiguous corrections/multiple phone candidates
stay as inbound evidence and require human contact review; deterministic NLU recognition is unchanged.


### Inspectable prospecting plans (T9)

`prepareGoal(ctx, dealerId, text)` in `operator/goal-preparation.ts` reads Dealer Brain, parses the input and calls
`buildQueryPlan` without writes, audits, readiness probes or provider calls. POST `/api/goals/preview` accepts
`{dealer_id,text}` and returns `{spec,queries,warnings,fingerprint,summary,addition_suffixes,can_confirm}`. Expected scope
errors return blocking correction warnings and no runnable queries. Explicit unknown geography/brands must be corrected.
`goalScopeSummary(spec,dealer)` presents actual own/competitor/category and province/city/nationwide scope in both preview
and goal rows. It does not label competitor/category goals as the store's entire stock.

POST `/api/goals` retains legacy raw-text callers and readiness checks. The new flow adds `confirmation`:
`{fingerprint,selected_keys:string[],additions:{base_key:string,suffix:string}[]}`. The server rebuilds the plan, verifies
its fingerprint and exact membership, rejects unknown fields/empty final selection, and derives all query metadata itself.
Additions select a server-provided base term plus a fixed buyer-question suffix; arbitrary keyword strings are not accepted.
The fingerprint includes rebuilt terms and service-area/catalog effects; rolling timeframes compare dates so elapsed seconds
do not invalidate an otherwise unchanged plan. A scope change requires another preview.

`GoalSpec.confirmed_search` stores the fingerprint and final server-built `PlannedQuery[]` in the existing goal JSON.
The goal-planning decision saves the explicit selection/additions as inputs and final snapshot as output. `generateQueries`
only accepts this field when it exactly matches the persisted goal owned by that dealer; execution persists only these
approved queries, including additions, and `ensure_queries` snapshots their IDs/text metadata in `goal_spec` plus search area.
Reruns keep this final set. Unconfirmed legacy goals continue using generated defaults. No migration is required.

Workbench “新建寻客任务” and Rovi's goal box lead to the single operations preview form above the goal list. Editing input
invalidates the visible plan; confirmation disables repeat submission. Success links to the returned run and its
`workflow_run_id`-filtered leads. Preview is available before account setup is complete; starting retains readiness gates.
Regression: `test/integration/goal-preview.test.ts`.


T9 review integration: `computeGoalProgress` only credits DISTINCT customers with durable
`workflow_signal_hits → workflow_runs.goal_id` provenance for this goal/dealer. Dealer-wide transitions and overlapping
model/time windows are never attribution; stage transitions are counted only after membership is established. Successful
zero-hit discovery is confirmed zero; absent/blocked/legacy discovery without attributable evidence is unknown.
`GoalProgress.lead_progress_known` and `content_progress_known` distinguish these cases. Content counts require an actual
content-plan `strategy.goal_id`; unrelated published posts do not count. Unknown lead/content progress is displayed as
“产出归属待确认” and cannot complete or fail a goal automatically. The actual run is still available for inspection.
Programmatic suggestion changes dispatch the same input event as typing, invalidating an obsolete preview immediately.
Regressions: `goal-progress-attribution.test.ts`, `goal-preview-script.test.ts`, and the 在售 parser regression.

### Business run history (console, T10)

`src/server/business-history.ts` exports `businessHistory(ctx, dealerId, query)` and
`presentBusinessRun(ctx, dealerId, run)`. `GET /api/business-history` and `/system` share
validated `business_type` (`prospecting|content|research|operations`), T1 `outcome`,
`needs_attention` (`0|1`), inclusive dealer-local `from`/`to` **start dates**, and
`limit` (1–100, default 20) / `offset`. The response is `{items,total,limit,offset}`;
items contain curated business summaries, T3 distinct new/repeat/unknown counts, a
principal `next_action` (recorded auth/connection blockers route to dealer-scoped account
repair), and scoped result links, never raw run input/output/errors. Dealer/date SQL scoping precedes
T1 evidence evaluation; all matching outcomes are counted before pagination, with no
recent-run cap. Classification uses persisted goal intent, explicit workflows/worker
actions, then goal step evidence (mixed daily work with discovery is primarily prospecting).
Unknown workflows and operational checks remain in “其他运营”. Compact current-work
summaries deliberately retain their recent scope; history uses the separate paged endpoint.

Vehicle catalog presentation (T11): `/vehicles` groups canonical brand → model → model_year → trim. `listVehicleCards` accepts additive `model` and `model_year` filters and scopes cards to dealer operating brands; `VehicleCard.inventory_recorded` reports whether any dealer inventory row exists, independently of sellable quantity. Materials remain independent of catalog/price/stock. Optional human-supplied series grouping is defined below; it does not change model identity or invent stock/price facts.

Reply approval is review only and persists exact-content/account authority in audit. Explicit `sendReply` / POST `/api/messages/:id/send` rechecks current state after capabilities, reserves durably before submission, and shares account exclusion with outreach. Receipt-free or thrown/unknown submission is never retried; active reservations block review/edit/manual registration across runtimes. Manual registration reconciles an unknown result only after the submission has completed.

A reply capability refusal is audited as `reply.send_unavailable` (`submitted:false`, status/reason/checked_at), independently of approval authority. It stays ready with an honest non-submitted explanation and an explicit recheck/send action; it is never projected as an unknown delivery. Unknown/submitting reply controls hide copy/paste, and client-side request uncertainty freezes send/manual/copy/paste until refreshed authoritative evidence is read.

### Optional vehicle series (2026-11-02)

`Vehicle.series?: string | null` is an independent, human-supplied grouping label, trimmed to at most 40 characters. Migration 22 adds a nullable column; existing rows remain unclassified. `addVehicle`, `updateVehicle`, CSV/JSON vehicle imports and dealer bundle import/export accept it; omitted imports preserve existing values, empty/null clears them. `listVehicleCards` and the vehicle-cards API accept a `series` filter within dealer group/brand scope. The console groups explicit series above model/year/trim; unclassified models keep their existing layout. Unique identity remains group/brand/model/trim/year. Reference assets never infer series, price or stock.

### Versioned brand/store knowledge library (layered brain Task 1)

Dealer Brain exports `saveKnowledgeDocument`, `publishKnowledgeDocument`, `archiveKnowledgeDocument`,
`listKnowledgeDocuments`, `retrieveKnowledge`, and `KnowledgeDocument`, `KnowledgeDocumentInput`,
`KnowledgeQuery`, `KnowledgeRetrieval`. Each immutable content revision is a unique dealer_knowledge row
whose data.library carries logical document ID, version, applicability, publication state, source locator
and reviewer/time. Transactional writes/audits enforce optimistic latest-version edits and latest-draft
publication; publication archives prior active evidence. No migration or runtime dependency is introduced.
Brand scope requires same group and carried brand; store scope requires exact dealer ownership.

Only typed retrieval serves managed documents; legacy getKnowledge excludes them. Deterministic lexical
ranking retains verbatim passages; omitted applicability yields clarification and different same-topic
content yields conflict. Official product topic identifiers require brand scope, operational topic identifiers
require store scope. Canonical topic identifiers preserve known underscores (`store_policy`, `business_hours`,
`appointment_process`); read-time canonicalization also covers earlier normalized rows in authority checks
and UI labels. Managed documents cannot establish structured price/stock/scheduling facts. Existing
FactRefs use the revision row ID; verifier rechecks publication, scope, validity, verbatim content and conflicts.
Because verifyClaims takes dealer/text only, conversation callers must additionally rerun scoped retrieval
against current customer context before review/send; a prose-only reference cannot prove conversational
model/year/trim/region applicability by itself.

### Durable conversation memory (layered brain Task 2)

Migration 24 adds nullable JSON `conversations.memory` and `conversation_messages.grounding`.
Conversation exports `getConversationMemory(ctx, conversationId): ConversationMemory`,
`resolveConversationHandoff(ctx, conversationId, actor, note): ConversationMemory` and
`reopenConversationHandoff(ctx, conversationId, actor, note): ConversationMemory`, plus the
`ConversationMemory`, `ConversationQuestion`, `ConversationReplyGrounding` and
`ConversationRetrievalEvidence` types. Server callers must apply their existing dealer authorization
before using a conversation ID. All writes and audit events are synchronous and transactional.

Memory contains `version`, `current: ConversationSlots`, latest inbound message ID/time,
`history: {message_id, at, before, after}[]`, `questions`, `handoff` and `updated_at`.
Current slots add brand/year/home-charging/use to existing model/trim/budget/location/competitors.
Model changes clear old trim/year; explicit corrections exclude rejected model/year/trim/use/competitor
mentions. Rejected current values without an unambiguous replacement are cleared; optional
`clarification_fields` persists required follow-up until supplied, preventing arbitrary vehicle retrieval.
First memory may seed from chronological retained post/comment customer signals for the same lead and
owning dealer, before this inbound is inserted. Only carried model/brand context is eligible; unsupported
later vehicle signals clear seed vehicle context. `initial_signals[]` retains signal ID/time/original text
and extracted slots separately from inbound-message history. Merged lead intent is never a seed, and
existing conversation memory is never re-seeded after corrections. Home-charging polarity is clause-based,
with explicit current corrections overriding historical conditions.
Each question keeps original message ID/text/context, response, FactRefs, draft ID and timestamps.
Statuses are `open` (not yet planned), `ready` (answer in an unsent draft), `answered` (confirmed delivery
retaining that exact answer), `missing`, `clarify`, `conflict`, or `deferred` (not included, superseded
unsent draft, historical recovery or answer removed by human editing). Outstanding questions are never
deleted because another question was answered or contact was captured. Older recovery cannot rewind
current slots/version or propose stale appointments/replies; its questions remain deferred historical work.
Equal timestamps use ingestion order; duplicate provider IDs are ignored before any memory mutation.

Draft grounding stores `memory_version`, `source_message_id`, `context`, included answer `question_ids`
and `retrievals`. Each retrieval retains question text/topic, result status, exact FactRefs, document
revision IDs/version/source/locator, missing fields and conflicts. UI evidence lookup uses question IDs
across retained grounding, independently of `draft_id`/included-answer eligibility; conflict, clarification,
missing and deferred work therefore retains evidence without becoming deliverable. Structured price/stock/finance still
come from `answerFact`; managed prose cannot back those facts. Explicit year mismatches in structured
answers are deferred for human verification. Legacy vehicle FAQ fallback requires exact current
brand/model/trim/year and cannot bypass managed conflict or clarification.

Approval, explicit send (again after awaiting capabilities), and ordinary manual-send registration
reject a stale memory binding. They rerun `retrieveKnowledge` using CURRENT brand/model/year/trim/region
and compare result status, document revision IDs and exact quote evidence. Knowledge revision, expiry,
archive or a changed evidence set invalidates the old draft even if its prose contains no numbers.
Historical unknown-send reconciliation retains its prior durable attempt handling and bypasses only the
new freshness guard; ownership/suppression/account/fact/compliance guards remain. No attempts or old
drafts are deleted to implement freshness. Inbound processing and polling never send.

Handoff has explicit `none|open|resolved` status, summary, timestamp, actor and note, with optional durable
`reasons` for complaint/bargaining/contact-review and other handoff triggers. Summaries include every
outstanding question's original context and next action, distinguishing unsent prepared/deferred answers
from missing/conflicting evidence. New inbound, delivery and explicit resolve/reopen refresh the worklist;
legacy stored summaries are not silently rewritten merely by viewing them. Missing/conflicting
or ambiguous evidence produces a customer follow-up draft and a human summary of questions, applicable
context and needed verification. New drafts never implicitly clear an open handoff. Resolve/reopen
requires a nonempty actor/note and writes `conversation.handoff_resolved`/`conversation.handoff_reopened`.
Resolution changes follow-up ownership only: it never fabricates an answer, marks questions answered,
revalidates an old draft, or sends a message. Pre-migration memory views expose existing slots and handoff;
historical messages are not silently reprocessed or backfilled.

### Knowledge and conversation-context console (layered brain Task 3)
`/knowledge?dealer=...` is reachable under Settings. `GET/POST /api/dealers/:id/knowledge-library`
list accessible revision history / save an immutable draft; `POST /:knowledgeId/publish` and
`POST /:knowledgeId/archive` invoke the existing audited transitions. `POST /search` validates
`KnowledgeQuery` and returns `{result: KnowledgeRetrieval}`. No HTTP handler duplicates retrieval,
applicability, authority or storage rules. Bodies are bounded and validated; review identity comes from
`rc.actor`, never client input. The existing authenticated session / same-origin CSRF pipeline applies.
UTF-8 text/Markdown import runs locally, retains literal text, then uses the same draft-save route.
Publish/archive open an accessible inline confirmation region with distinct confirm/cancel actions and
Escape/focus restoration. Publishing requires explicit source/body/applicability acknowledgement. No
transition is submitted on open, cancellation or saving a draft; native browser confirm is not used.

`POST /api/conversations/:id/handoff/resolve?dealer=...` and `/reopen?dealer=...` require a nonblank
`note` and both lead/account dealer ownership before calling the audited memory exports. The existing
conversation detail API adds `memory`. Context UI reads those exports and stored grounding, counts all
question statuses except `answered` as outstanding, and links history to retained message IDs and source
revisions. Handoff actions never mark questions delivered or send a message. No runtime dependency,
production fixture, scheduler or automatic outbound behavior is added. Local simulation fixture:
`scripts/knowledge-demo-fixture.ts`, guarded CLI requiring an explicit `/tmp` database and opt-in.

## Explicit automatic customer follow-up (2026-11-02)

The user's explicit removal of per-message review supersedes the mandatory-human-review clauses above
**only while this mode is enabled**. Default behavior remains human review plus explicit send. Dealer/account
`DISABLED` is always blocking, including a dealer DISABLED with a non-disabled account override. Worker V1 restrictions and content publication policies are unchanged.

`AppConfig.automatic_messaging?` and `AppContext.automaticMessaging?` expose
`{ enabled: boolean; cutover_at: string | null }`. Environment: `AUTOMATIC_MESSAGING_ENABLED=false` by default;
enabling requires `AUTOMATIC_MESSAGING_CUTOVER_AT`, a fixed timezone-qualified ISO timestamp no later than
startup. `initializeAutomaticMessaging(ctx)` persists `automatic.activated` in the existing audit table and
refuses a different epoch on restart. No schema change or new runtime dependency is needed. Keep this value
in persisted deployment configuration; re-enabling does not reset it. Drafts created at/before the epoch,
first-touch source signals created/observed at/before it, and inbound received at/before it are excluded.
Historical excluded work retains manual handling and never becomes automatic solely because it was polled.

`src/skills/sales/automatic-messages.ts` exports:
- `automaticMessageEligibility(ctx, {kind: 'outreach'|'reply', id})`: read-only
  `{automatic,status,reason,account_id}`, where status is `eligible|waiting|handed_off|sent|disabled|excluded|unavailable`.
  `automatic:false` means default/manual or historical excluded work. `waiting` covers rate/health/reservation;
  `unavailable` means no submission and automatic capability recheck later. UI must not count automatic
  eligible/waiting work as a request for human approval.
- `dispatchAutomaticMessages(ctx, accountId, limit=10)`: bounded snapshot (at most 250 inspected rows), at most 25 sequential submissions;
  returns eligibility/result entries. Only the current source/memory-bound reply is a dispatch candidate.
  `automatic.scan_checkpoint` audit persists a per-account `(created_at,kind,id)` keyset cursor. Each bounded
  page advances past retained exclusions/handoffs and wraps at the end; unselected eligible work stays next
  in line. Restart continues the durable cursor, so a held prefix larger than250 cannot starve later customers.
- `sendAutomaticReply` / `sendAutomaticOutreach`: guarded machine entry points reusing the same delivery
  implementations and durable account reservation as explicit sends. They never call human approval APIs.

Machine permission is `automatic.authorized`, actor `machine:automatic-messaging`, binding exact content,
account and cutover with `human_approved:false`, inside the reservation transaction. It is never a fake human
review or `reply.approved`/`outreach.approved`; machine-created outreach keeps `approved_by/approved_at` null.
`automatic.dispatch_result` records attempted dispatch outcomes. Send guards retain ownership, store identity,
DNC/refusal, sales duty, health, facts/current source freshness, platform rules, duplicate and previous-contact
checks, shared account budgets/minimum intervals, capability, durable reservation and unknown-outcome exclusion.
Automatic first touches must also satisfy `auto_send_min_score`. Account policy review is replaced only by
this explicit machine authority; `DISABLED` never passes. Eligibility is reread after capability awaits and
immediately before reservation. A provider-confirmed receipt is required for `SENT`/`sent` and answered questions.

Confirmed retryable failures and unavailable/not-submitted capability remain pending across restart. Thrown,
receipt-free, in-progress or `REQUIRES_REVIEW` outcomes never auto-retry; any unresolved unknown outcome pauses
that account's automatic sends. Human reconciliation remains available through existing APIs. Ingestion stays
synchronous/transactional. `processInboundMessage` dispatches after commit unless its caller defers delivery.
`pollInbox` uses the provider's guarded read directly, and dispatches after a complete batch commits both
checkpoint and healthy state. A failed or partially ingested read holds pending automatic messages for the
affected account until a complete replay succeeds. Outreach preparation may dispatch after its commit when
the account has no outstanding inbox failure. Enabled mode defaults the independent inbox loop to 60 seconds.
The lifetime `max_ai_conversation_turns` cap applies in manual mode. Automatic mode retains all other handoffs,
including ones already recorded.

Inside inbound ingestion, `assignInboundReceiver(ctx, messageId)` (account-assignment) creates exclusive
ownership for an unowned same-dealer customer whose current provider inbound is strictly newer than the
activation epoch. It requires persisted provider-inbound audit evidence, current conversation memory, an active,
non-removed account with explicit sales duty, non-DISABLED dealer/account policy, and the existing assignment
eligibility checks. Manual input, duplicate replay, stale context, pre-cutover messages, worker scope, closed
conversations, terminal leads, refusal and DNC never create ownership. Any existing active assignment is kept,
even if its account is unavailable; there is no cross-dealer fallback or fleet-ranked replacement. The receiver
is recorded as assignment mode `inbound`, actor `machine:automatic-messaging`, with message/conversation/cutover
evidence in the `account_assignment` decision and the usual `lead.assigned` audit. Existing orphaned-outreach
cancellation and the database's exclusive active-owner index apply. Assignment, inbound, drafts and audits roll
back together on ingestion failure. Ownership is not send authority: all automatic dispatch guards and the
receipt requirement still apply after commit; a batch sends only after successful ingestion/checkpoint commit.

Grounded helpful replies may ask once whether a customer wants a sales adviser to keep following up, while
explicitly allowing continued conversation here. Text-only delivery never promises a contact card, attachment,
or off-platform capability. The optional `ConversationReplyGrounding.follow_up_invitation` semantic marker
(`voluntary_follow_up`) counts only after actual confirmed/manual delivery, independent of account 你/您 voice.
Current contact fields and retained contact/follow-up refusal also prevent repeated invitations. Only actual customer inbound extraction
updates contact/provenance; captured contact does not end subsequent question handling. Missing/conflicting
knowledge, complaints, bargaining, ambiguous contact and existing human reasons hand off. A safe clarification
question may send without fabricating an answer or resolving the handoff.

Simulation verification: `test/unit/conversation/automatic-messages.test.ts` covers receipt-based first touch,
multi-turn contact capture, cutoff/backlog, batch overlap/latest context, restart, retries/unknown, races,
DISABLED/ownership/duty, unavailable capability, DNC, shared budget, refusal and handoff boundaries.


Automatic console projections: `src/server/automatic-message-state.ts` exposes read-only
`automaticMessageView(ctx,{kind,id})` for enabled mode (null in legacy mode). Its presentation
buckets are `following|historical|needs_human|sent`; unknown attempts retain reconciliation,
in-progress sends remain locked, and superseded source/memory bindings are unsent history.
`messageQueue` uses these buckets so workspace/Rovi/nav human queues exclude automatic waiting
and excluded history. `replyState` returns `automatic|historical` with `canSend:false` for these
managed records. Conversation outcome filters `following|contact` are additive; `contact` reads
actual normalized phone/WeChat fields only. Workspace payload adds `automatic_messaging` and
`contact_outcomes` (distinct pending-automatic/human lead counts and actual captured/phone/WeChat
counts). Neither rendering nor fetching any of these projections dispatches, approves, rewrites
memory or activates automatic messaging. Existing guarded reconciliation routes remain available
for uncertain attempts, and disabled-mode review/send semantics are unchanged.

`automaticFollowingLeadIds(messageQueue(...))` is the shared pending-follow-up membership for
workspace totals and the conversation destination: it includes pending automatic replies after
contact capture; sent/history-only customers remain under All or Captured. An open customer/account
handoff owns ordinary automatic exceptions once across workQueue, Rovi and nav. An unknown delivery
with `reconcile:true` remains a separate actionable work item even when that conversation also has a
knowledge/complaint handoff. Counts are independent of includeItems and its item display limit.

### Captured-contact results register
Automatic-mode `/conversations` defaults to actual phone/WeChat outcomes. The historical detail URL also opens this register unless `record=1` explicitly asks for the retained guarded full record. Notifications and `new=1` keep their existing routes. GETs never send or rewrite memory. Results are dealer-scoped, deduplicated by lead, filtered by account/task/contact/handover and paginated50per page. Summaries show retained customer text and confirmed sent messages, never drafts as deliveries. Appointment proposals are presented as intention/time unconfirmed; only confirmed appointment evidence yields a confirmed label.

Migration25 adds `lead_contact_deliveries` keyed by lead, with salesperson display name, accepted timestamp, integer revision and update timestamp. This is human sales handover bookkeeping, not Xiaohongshu account assignment, access delegation, notification, suppression or send authority. `deliverContacts` validates all1–100distinct rows, dealer ownership, actual contact and optimistic revision in one synchronous transaction before updating/auditing. Reassignment clears acceptance; accept/reopen are explicit. `POST /api/contact-results/batch` supports assign/accept/reopen/export through existing authenticated/CSRF request handling. Export rechecks scope/contact and quotes/formula-protects CSV cells. An unknown client response requires refresh; persisted revisions prevent blind duplicate overwrite.

### Connector ownership, peer coverage and thread order (2026-11-03; migration 28)

This contract supersedes account-wide completion for the scoped live inbox reader. The existing
`listInboundMessages(accountId,since)` call remains; its `XhsInboxResult` success/failure may carry
`coverage: XhsInboxCoverage { discovery?, requested_peer_ids, checked_peer_ids, failed_peer_ids, checked_at, peer_checked_at? }`.
The live MCP provider requires success coverage and validates the requested UID set against the union of known seeds and account-bound discovery evidence. The
helper attempts up to three peers per call, advancing the cursor even on a failure. Cached replay of other
peers is evidence ingestion only and never marks those peers checked. Both transports retain coverage and the
live MCP provider preserves `discovery: partial_conversation_list` with validated discovery evidence; legacy scoped helpers remain `known_peers_only`. Empty known seeds still invoke discovery after fresh authentication. The checked
peers have separate completion timestamps. Browser panics, unknown identity, session errors and cache write
failures omit coverage and invalidate the account. A missing history failure can be local after a fresh DOM read
binds the account and attempted thread. The trusted exact thread-opening route localizes a failure when no thread
is active in the ordinary view. The route alone cannot confirm history. The background scheduler has at most two
accounts in flight, gives due accounts least-recently-started priority, and keeps same-account work serialized.
Simulation/none providers without coverage retain account-batch semantics. Live recipients require
peer coverage even before their first poll (including legacy database rows).

`inbox_poll_health.peer_scoped` records this mode; `inbox_peer_health(account_id,peer_id)` persists
`last_success_at` and `needs_complete_read`. The account operation hold remains committed before
reading and through ingestion. Only checked peers whose ingestion succeeded are released. Missing
peers, failed peers and reads older than five minutes hold automatic delivery. Global unknown reads,
throws, authentication and challenges invalidate every peer; a read restarting with a preexisting
in-flight account hold invalidates prior peer freshness before any new result can release it; subsequently checking B cannot release
A. Partial ingestion keeps the account replay checkpoint while independently allowing healthy peers. A live poll
prioritizes automatic delivery for the checked peers directly, so older unrelated drafts cannot consume their
freshness window. Cutover, assignment, opt-out, rate and unknown-delivery guards still apply.
`inboxPeerHoldReason(ctx,accountId,peerId)` is used by automatic eligibility, including its existing
rechecks after capability awaits. Account health projections do not imply every peer is current.
`resolveKnownInboxPeers` also includes pending DRAFT/READY_FOR_REVIEW/APPROVED outreach with an active
assignment to the same account/dealer. A new or empty thread remains held until complete history
is proven. The reader and sender accept an empty history only if a fresh successful platform chats response
explicitly reports zero start/max StoreIDs for the correct sender and peer, there are no contradictory records,
and the selected account, active peer, header and idle history surface agree. A missing chats row or empty DOM
never proves empty history. If the platform omits a range for a new thread, it remains held.

`XhsInboundMessage` and `InboundMessageInput` add optional `provider_sequence` (positive decimal
signed-64-bit platform StoreID, transported as a string) and `observed_at`. The Go reader preserves
StoreID through promotion/replay; the TypeScript inbox processes each peer in sequence order.
Migration 28's `inbox_message_order(message_id,provider_sequence,observed_at)` persists ordering
separately from timestamps. `sent_at` with `timestamp_source:'observed'` remains the first verified
observation watermark, not an invented platform send time. Duplicate replay may attach newly
verified sequence evidence but cannot change an existing sequence or repeat business effects.
Memory compares persisted per-thread sequence before observation times, so a late older message
cannot replace current context; refusal still suppresses. Contact chronology compares each field
against its own source message sequence within the same thread, rather than the latest unrelated
conversation message. Cross-thread/legacy evidence uses timestamps; operator corrections remain protected. Legacy cache versions 1/2 are reverified into version 3 before replay.

`scripts/build-connector-runtime.sh <upstream-source> <output-directory>` builds the MCP runtime,
DM reader/sender and visible-login helper together using `tools/connector-runtime` and the checked
`prepare-connector-runtime.py` overlay. It records source/dependency/overlay/artifact SHA256 manifests.
The overlay makes `browser.NewBrowser` acquire a canonical account-directory operation lease before
browser creation and retains it through actual browser Close plus launcher Cleanup. HTTP timeout,
client abort and client queue release cannot release the server's ownership. Credential mutations
acquire the same lease; writes during login require the precise browser owner capability. The
independent send-receipt browser is a child of the same operation and retains the lease until closed.
The sender exits only in the outer main trampoline after all command/browser defers run, including
confirmed sends, dry runs, preflight failures and unsuccessful reconciliation.
Queues wait at most five seconds and fail unavailable; they never infer logout from contention.

The private `.connector-operation.lock/owner.json` records version, random lease_id, owner PID,
host and acquired_at. Version 2 also records the Linux unified cgroup and boot ID when available.
A process crash, failed close or unknown cleanup leaves a durable lock, preventing restart from
overlapping orphan Chromium. The managed recovery command verifies the recorded containment
before retiring the exact lock. All binaries sharing an account must use this overlay before
activation. Production simulation refusal, sender identity, DNC, ownership,
unknown-send reconciliation and actual receipt requirements remain binding.

### Verified connector session continuity (2026-11-03)

The visible login helper stages a candidate under the account lease, verifies the signed-in UID on a fresh
page at the exact approved site, and atomically publishes the private cookie snapshot together with its verified
UID, site and fingerprint seed. Existing account login requests supply the account's last verified platform UID
independently from its routing label. An unassigned slot can establish an initial verified binding after a scan;
the existing account ownership confirmation still governs onboarding. A mismatch, failed check or interruption
before atomic rename leaves the previous snapshot in place. A legacy session can gain a binding through a fresh
identity probe that supplies and matches its assigned UID. The old site sidecar is used only when there is no
verified snapshot. Rednote tool restrictions are rechecked under browser ownership.

Ordinary browser operations compare the account's cookie jar to its initial state. A changed jar can be saved
only after the same trusted, fresh own-identity evidence matches the bound UID and site under the current lease.
Cookie reads, refresh tab creation and cleanup have a deadline. A changed jar gets the same 35-second evidence
budget as the dedicated identity probe, including its own-profile fallback. The probe samples the home page
up to 80 times at 200 ms intervals while the own link is absent. An own link available at or after
sample 40 gets one current-user check before the bounded 60-sample profile fallback. The final home sample
checks the same trusted link and, only when empty, captures its sanitized failure projection in the same browser
evaluation. A missing projection or failed evaluation cannot authorize retry. Renewal and direct identity reads with
an already verified binding may use one second fresh verification tab within that same deadline after the first
tab has closed, only if the probe found a still-loading home/feed page on the expected site with empty own-link
reads and no login, challenge or error evidence. A bound read uses its saved UID when the caller omits one and
rejects a conflicting UID or site before navigation. Unbound reads, legacy adoption and visible login verification
use one attempt. An unsuccessful attempt cannot publish cookies. DM helpers reserve time for renewal,
page and browser cleanup inside their configured watchdog and refuse to open a browser if the remaining budget
cannot cover it. Late browser results cannot publish a snapshot or release an operation lease.
Explicit logout owns the same lease and atomically clears the jar and UID while preserving site policy. A closed
browser cannot publish. Missing selectors, timeouts, partial loading and contradictory identity evidence remain
unknown; only positive, complete and trusted logout or challenge evidence can classify the session. The MCP
status endpoint and dedicated identity tool use the same Go evidence probe as login verification.

Browser startup is bounded separately from identity. Failure before any launch can release the acquired lease.
A dedicated MCP instance can also release its lease after an observed, completed launch failure if its exact
undelegated systemd cgroup contains only the service's main PID, with no child cgroups. Ambiguous cleanup,
unobserved startup completion and post-spawn errors outside this verified layout leave the lease held.
Such failures are unavailable and can never establish logout.

Build a common MCP/login/DM artifact set from the pinned upstream source plus the tracked dual-site patch and
runtime overlay. The generated SHA256 manifest identifies the exact source and artifacts for every slot. Stale
leases remain held after an owner exits. `scripts/recover-connector-lease.py <instance> <lease-id>` requires a
managed systemd v2 cgroup lease record, stops the account and shared producers, verifies the entire cgroups
are empty, then compares the exact recorded lease again before removal. It also retires remaining leases from
other accounts whose owners match those same verified-empty shared groups. See the runtime README for operation and limits.


### Account recovery and read evidence

The MCP account-session `auth.inspect(accountId)` operation returns account status and capability projections
from one observation. Both `auth.inspect` and `auth.status` prefer the dedicated fresh own-identity tool and
supply the assigned UID where supported. Legacy connectors use one login check and an own-profile read.
Note consumers request `auth.profile` separately; a notes timeout on prepared runtimes is not a login decision.
In-flight account synchronization is shared, but its completed result is not
cached for subsequent checks. The actual DM operations still verify the assigned sender in their own lane.
Identity-only synchronization preserves the last full profile. A confirmed login-window job triggers
account synchronization in the background; the account login status API exposes that job's
`confirmation` (`checking`, `verified`, `unverified` or null). A matching verified identity clears only
the inbox's login/challenge delay and wakes the normal bounded inbox scheduler; prior checkpoints and
per-peer send guards are preserved. Read disclosures use stored per-peer success times and the
earliest account retry time, with scope explicitly limited to known customers. A newer inconclusive connection
check describes an older inbox login hold as history while preserving that hold and all send gates.


### Unknown inbound discovery and safe first-read chronology (2026-11-03)

The live reader discovers candidates independently of CRM leads on the trusted `/chat` page. It observes
only normal fresh browser responses from the captured `/api/im/web/v3/chats` and
`/api/sns/v1/im/web/get_recent_chats` paths and rendered c2c conversation rows. Chats rows must bind
`user_id` to the fresh sender; recent-chat rows must explicitly exclude groups. Own-page identity and
absence of login/challenge/error blockers are rechecked before candidates persist. Candidate IDs alone
never prove incoming messages: the unchanged selected-peer/header/direction and complete StoreID history
checks must succeed before ingestion or peer freshness release.

Discovery is bounded to twelve seconds per call, with four ordinary scroll steps and a separate sample of
at most 256 rendered stranger-folder rows. The public web client groups some stranger conversations behind
the `__stranger_folder__` entry and exposes a heading and back control. When the entry is available, the reader
opens it, validates the visible folder, samples its c2c rows, and returns to the ordinary view. The folder
renders the current shared chat list's strangers and has no separate pager in the observed client. Its entry
can be absent when the client places strangers in the ordinary list. The private account/sender-bound cache
persists separate ordinary scroll and folder row offsets, up to 5,000 total candidates, and the fair read
cursor. Scroll stalls and folder cursor resets are traversal decisions. Loaded rows and captured pagination
fields never prove terminal coverage. Each read attempts at most three threads with independent 15-second
deadlines. A thread scan starts the history monitor before one normal `openUid` navigation. When the
route lacks active-row and header proof, the reader retries the exact c2c folder row in that same document
as shared pages arrive. The ordinary view remains available within the same deadline.

`XhsInboxCoverage.discovery='partial_conversation_list'` carries `discovery_evidence` with the sender,
candidate peer IDs, `source:'browser_conversation_list'`, and the fresh account check timestamp.
`stranger_folder` reports `partial` for a sampled folder view, `empty` for the displayed
`暂无陌生人消息` state, or `unavailable` when the entry or usable folder view could not be obtained.
Legacy evidence remains `unverified`. New evidence includes `stranger_peer_ids`, the durable subset of
candidates observed inside the folder. This subset can retain earlier observations when the current view
is empty or unavailable. The provider validates the subset, timestamps and sender on both transports.
Only `checked_peer_ids`/`peer_checked_at` mean freshly completed individual history. Unknown result peers
must be in the union of configured seeds and discovery evidence. With no candidates the read returns
unavailable, with discovery status only and no completed threads. The console shows the latest recorded
folder view separately from successful thread reads.

The captured history response's numeric `created_at` is used only for integer epoch seconds or milliseconds
in disjoint plausible ranges from 2013 through the current verified observation. Fractional, quoted,
missing, microsecond and future values supply no platform time. Valid values set `timestamp_source:platform`
and `sent_at` to the actual platform time; `observed_at` and StoreID remain independent. This permits the
first genuinely recent unknown inbound to enter the existing ownership/automatic cutover checks while old
messages remain excluded. Replay filtering and the ingestion checkpoint use `observed_at` when present,
so newly discovered old facts cannot be lost behind a newer platform timestamp from another thread.

When platform time cannot be validated, the first complete thread scan fixes a durable StoreID baseline.
Those messages carry `history_baseline:true`: ingestion still creates the dealer-bound lead/conversation,
retains original text, slots, contact provenance, refusal/DNC and deferred historical questions, but creates
no appointment, ownership or reply draft from that baseline. Subsequent StoreIDs retain their prior complete
read timestamp as `history_after`. Timestamp-less arrivals whose lower bound is not strictly after the
activation epoch remain excluded, including across restart/downtime. Actual platform time does not use this
fallback interval. Audit evidence persists baseline/lower-bound and source signal IDs; automatic reply,
automatic outreach and receiver-assignment guards recheck it. Replays do not repeat business effects.
Existing operator corrections and cross-thread contact evidence cannot be overwritten by undated baseline
history. None of these changes relax opt-out, ownership, per-peer freshness, receipt or unknown-send guards.


### Active, changed-message and backlog inbox capacity (2026-11-03 review fix)

Three-peer live batches reserve one slot each for active business conversations, newly observed/message-changed
candidates and fair historical backlog. Empty slots are redistributed without duplicate attempts. Active and
backlog cursors persist independently; attempts advance their lane even on peer-local failure. A failed recent
attempt leaves the pending queue but remains in ordinary backlog (and active scope when applicable). Limits
below three rotate lane priority across calls; the production limit remains three.

`DmReadRequest.priorityPeerPlatformUserIds` is optional and must be a subset of known seeds in both transports
and the helper CLI (`-priority-peer-uid`). `resolvePriorityInboxPeers` keeps recent non-baseline provider inbound
and current pending replies with post-activation non-baseline source evidence active. Imported historical
conversations remain known but never become active solely by existing in the database. Eligible pending first-contact
outreach also receives active capacity when assignment, post-cutover draft/source signal, nonhuman engine and
non-DISABLED policies agree; baseline signal evidence remains excluded. Other known outreach stays in fair backlog.

The helper queues a peer only on first discovery or changed observed `max_store_id`/`last_msg_time` evidence.
`update_time` is deliberately excluded because read/status changes can update it. New discovery/change
generations precede older pending work; within a generation strictly plausible platform last-message time
orders the queue, so a first page containing 100 old threads and one current arrival visits the current arrival
promptly. These fields are scheduling hints only: incoming direction, full history and per-message timestamps
still require their existing independent evidence. Static retained list observations do not renew priority after a read.

At the 5,000-candidate cap, new/changed admissions replace older retained candidates; current-generation
recency selects among a single oversized batch. This prevents a full historical cache permanently refusing
new recent or unknown-time candidates. Eviction changes discovery scope only; baseline/history observations
are retained and known DB peers remain eligible for the seed window below. Discovery stays explicitly partial. Finite read
capacity does not promise five-minute freshness if genuinely active demand itself exceeds available slots.

### Bounded known inbox seeds (migration 29)

Direct-process and privileged-agent reads accept at most 1,000 entries per seed or priority list, including
duplicates in the input bound. Both deduplicate before sending, validate fixed-size UIDs and require priorities
to be a subset of known seeds. The Go CLI enforces the same seed limit. The transport and output limits
remain independent of the DB conversation count and discovery's 5,000-candidate cache cap.

After known scope exceeds 1,000 UIDs, a durable account/sender window supplies up to three active and three
historical seeds in independent keyset order. Once started, this mode persists even if the account's known
scope shrinks. The helper retains the three-attempt cap and dedicated active and changed-message slots.
When there is both known and discovered backlog, the remaining slot alternates between them; spare slots
go to other available work without duplicate attempts. Durable application cursors advance only through
the contiguous attempted prefix of each sent lane, including verified peer-local failures. They do not
advance on account failures without coverage or establish freshness. Result scope is exactly the sent
seed batch union account-bound discovery evidence. Known DB peers outside the batch are not implicitly
authorized, and evicted discovery entries remain eligible through their own durable DB seed rotation.

The account watermark at window activation fixes the initial replay floor for rotated seeds. Subsequent
successful ingestion acknowledges cached replay separately per account/sender/seed, with the existing
five-minute overlap. Failed ingestion does not acknowledge that peer. A freshly checked discovery peer
that was previously sent as a seed still uses its last supplied seed floor when it is outside the current
window. This keeps older pending cache observations in scope without treating replay as fresh coverage.
All receipt, identity, complete-history, cutover, DNC and per-peer freshness checks continue to apply.

### Sales grants and explicit lead follow-up

`hasSalesAuthorization(ctx, accountId)` is the shared explicit authority used by inbox
scheduling, inbound ownership, automatic delivery and console projections. A current
sales Worker must be active, belong to the account's dealer, and hold the account
grant. Accounts with no Worker configuration may retain explicit pre-Worker sales
duties. A paused migration Worker, deleted grant or changed duty cannot reactivate
stale metadata. Existing manual workflows can still use unmanaged accounts without
legacy duty metadata when automatic messaging is disabled. Scoped Worker calls
are checked against their specific account and task, and cannot read the private
inbox or send platform messages. Automatic assignment considers same-dealer
accounts only and retains already assigned ownership until an operator changes it.

Authenticated, CSRF-protected `POST /api/leads/:id/start-followup` returns
`{status, conversation_url, reason, account_name}`. The status is `started` after
preparation, `existing` for a reusable first touch or prior conversation, or
`blocked` when the action cannot proceed. The internal conversation URL is present
only when a thread or relevant outreach history exists. The action reuses same-dealer
assignment and first-touch guards, and rechecks prior first-touch records within the
write transaction. It does not submit a message, retry an unknown delivery or make
historical lead evidence eligible. Existing inbox dispatch handles any eligible new
draft under the same receipt requirement and account budgets.

A completed or partially completed Worker discovery run can hand off newly created,
post-cutover, same-dealer search signal hits for qualified leads to the ordinary sales
runtime. Authority is rechecked before each lead and before draft persistence.
Handoff uses the same idempotent preparation and selects an explicitly authorized
sales account independently of the discovery account.
