# Xiaohongshu integration research (verified from source code, 2026-09)

Findings from reading the tool-definition source of the open-source projects (not only READMEs).
Items that could not be verified are marked UNVERIFIED.

## Official IM correction — verified 2026-11-02

The September findings below are historical, not a complete description of current official messaging capabilities. The commercial platform publicly documents **私信三方** (`third_im`) and both third-party provider and brand self-developed IM onboarding. Do not equate this message channel with the separate lead-record webhook, or promise arbitrary stranger outreach based on the existence of IM APIs.

Primary sources inspected in the official browser UI:
- https://ad-market.xiaohongshu.com/docs-center?bizType=945&articleId=3197 — `third_im` authorization scope.
- https://ad-market.xiaohongshu.com/docs-center?bizType=945&articleId=3754 — onboarding guide, updated 2026-01-15. Third-party requirements include more than 50 IM customers and more than 10 Xiaohongshu customers (including interested customers); brand self-use is currently limited to annual-contract customers. Required materials include privacy policy, recent information-security graded-protection filing and assessment, ICP operating license and business license. AI integration requires at least 200 conversation samples for assessment. Eligibility remains subject to actual platform review.
- https://ad-market.xiaohongshu.com/docs-center?bizType=943&articleId=4437 — common commercial OAuth flow and refresh-token lifecycle. This is different from restoring a browser cookie session.

The IM onboarding guide explicitly describes account binding in 聚光 and separate authorization allowing Xiaohongshu to push messages to the provider. Its linked complete IM interface document was not readable through web retrieval in this audit, so exact sending endpoints, unsolicited-contact permissions and message windows remain unverified. Do not implement guessed endpoints or assume general login OAuth grants IM access.

Production read-only check in this audit: operator, DM agent and slot3 MCP services active; both retained account records require authentication and inbox health also reports REQUIRES_AUTH. This establishes the current recorded failure class, not the cause of repeated session expiry. No session, permission, credential or production configuration was changed.

## Connector investigation — 2026-11-03 (read-only production inspection)

New confirmed defect: the application lane protects the client promise, not the lifetime of remote browser work. `McpHttpClient` defaults to a 120-second abort; `McpXhsProvider.callTool` releases its lane on rejection. There is no cancellation acknowledgement before the next operation starts. The connector feed-detail operation permits 10 minutes.

Production slot2 journal correlates the defect (UTC; in America/New_York these are November 2, 20:59–21:09):
- 2026-11-03 01:59:00.891: feed-detail operation starts.
- 02:01:00.895: login check starts, while that feed-detail operation is still running.
- 02:06:05.846: own-profile check starts and later times out.
- 02:09:01.478: original feed-detail finally terminates after 10 minutes.

An isolated loopback HTTP reproduction used the actual provider/client classes, a shortened 60-ms client timeout and a 250-ms remote task. It observed `server_start(slow_read) → client timeout → server_start(login_check), active=2 → login_check finish → slow_read finish`. No browser, real account, credentials or production writes were involved. Existing focused tests for same-instance serialization and inbox/send exclusion both still pass (2/2): those tests do not cover remote work continuing after client abort. Reproduction saved at `/tmp/xhs-timeout-lane-diagnosis.mjs` during this investigation.

Additional verified implementation details: headless_browser delegates to Rod's default random temporary user-data directory and invokes launcher cleanup on close. MCP and DM helpers create separate browser instances; DM helpers do not save session cookies and normal MCP reads do not call saveCookies. This is a session-continuity limitation, not evidence that token rotation actually caused the observed logout. The cookie writer uses direct `os.WriteFile`, not atomic rename; no production parse/load failures were observed in the inspected window, so a truncated-file incident is not established.

Earlier confirmed diagnostics remain: the selected slot3 executable hash matches source `session-identity-ca19551`; its legacy login-status method still waits one second then treats a missing selector as logged out. Current dedicated identity failures are stricter and the observed “请使用该小红书账号重新扫码登录” status requires a completed expected-origin page with a visible login container and no identity/error/challenge indicators. Therefore historical transient misclassification and present rejected sessions must not be conflated.

Recommended repair order: (1) remote per-account operation exclusion and bounded cancellation acknowledgement, including cross-process helpers and login; keep the lane held/blocked while termination is unknown, (2) unified evidence-based logged-in/logged-out/unknown/challenge states, (3) controlled persistent account browser state with atomic verified-session persistence. Avoid merely increasing the HTTP timeout or adding automatic retries. Still unproven: whether concurrent activity triggered platform enforcement, whether the platform revoked a token, and whether another device login occurred. No production restart, credential mutation, live message or deployment was performed for this investigation.

## Extended connector and inbox audit — 2026-11-03

Scope: login/session persistence, operation lifetime and exclusion, identity classification, inbox coverage/order, recovery/dispatch, host capacity and regression coverage. Production inspection was read-only; diagnostic executions used local fake transports or pure Go functions. No live messages, login attempts, restarts or deployment were performed. Findings below describe the checked implementation; simulated defects are not evidence of their occurrence for a particular customer.

### Confirmed implementation defects and limitations

| Priority | Finding and evidence | Required correction / acceptance |
| --- | --- | --- |
| P0 | Remote operation outlives the HTTP timeout and client lane, confirmed by production timestamps and loopback reproduction above. Login starts its helper directly (`startVisibleLogin`), outside `runOnLane`; login-agent and DM-agent queues do not provide shared exclusion with MCP. | A per-account server-side owner spanning login/read/send; cancellation must acknowledge termination before the next owner starts. Test HTTP abort, agent restart, simultaneous login/read/send and cancellation failure. |
| P0 | Partial inbox success clears account-wide recovery hold. Go `pollScoped` scans one peer and returns `ok`; provider drops coverage metadata; `pollInboxBatch` calls `recordInboxPollSuccess`, clearing `needs_complete_read`, then dispatches account messages. Existing Go test deliberately demonstrates a failing peer followed by a healthy peer returning success. | Return checked-peer scope, coverage/freshness and per-peer failures. Gate each recipient's dispatch on their own verified current read; do not starve healthy recipients or clear other recipients' holds. Test A unread/failed and B healthy, ensuring A cannot send. |
| P0 | Batch message chronology is lost. `promoteHistory` sorts message IDs lexically; `ingest` assigns identical observation time to the batch; `replay` breaks timestamp ties by message ID, despite available `StoreID`. A pure-function diagnostic using old StoreID=1/id=z-old and new StoreID=2/id=a-new reproduced new-before-old delivery. Actual platform IDs being monotonic is not an established contract. | Preserve verified platform sequence and distinguish observation time from message time. Test late batches and corrections/opt-outs in actual order; latest conversation memory must reflect the latest platform message. |
| P1 | Credential replacement occurs before fresh-page login verification in `tools/xhs-visible-login/main.go`; upstream cookie writer uses direct write rather than atomic replacement. No observed corrupt-file incident. | Stage candidate credentials, verify expected account, atomically publish, retain last verified snapshot on failure. Test failed verification, interrupted write and wrong identity. |
| P1 | Legacy missing-selector login check can falsely label slow/changed pages logged out; current dedicated identity failure is stricter. Different connector executables run in slots 2 and 3. | Unify versioned identity evidence and statuses (authenticated, explicit logout, challenge, unknown). Never turn timeout/missing DOM into definitive logout. |
| P1 | Browser storage continuity is limited to cookie replay in disposable browser profiles, with no cookie updates persisted by normal reads/DM helpers. | Use controlled per-account persistent state, or explicitly verified snapshot refresh, under the same operation owner. Whether this caused actual platform expiry remains unproven. |
| P1 | Inbox only covers previously contacted/database-known peers. No complete conversation-list/stranger-folder discovery exists; no known peers returns successful empty data. One peer per polling tick also scales poorly: default 60-second ticks imply roughly N minutes per N peers in an ideal no-delay rotation. Global sequential account polling can add delay. | Expose coverage honestly; implement verified discovery/pagination where supported, bounded fair scheduling and per-peer freshness metrics. An empty known-peer scope must not mean the entire inbox is empty. |
| P2 | `parseHelperOutput` accepts the first LOGIN_OK even with exit code 1, signal termination, or later LOGIN_FAILED. Reproduced directly with the real parser in all three cases. This can falsely mark the login job successful; later identity checks are still a separate safeguard. | Require successful exit and one unambiguous terminal verdict; test conflicting/truncated/aborted output. |
| P2 | Recovery checks and capability probes duplicate browser work. Auth maintenance and inbox recovery have separate 10-/15-minute retry timing; UI has coarse account-level status rather than peer coverage/last verified receipt. | Consolidate evidence and recovery wakeups, retain error categories, expose last successful receipt and next retry. Explicit logout still requires valid reauthorization, not blind retry. |

### Checks that did not support proposed causes

- Services were running with no restart count in the inspected snapshot; current process snapshot showed no leftover browser processes. Rod enables Leakless by default, so process-group differences alone do not establish a browser leak.
- Disk used 19%, available memory approximately 6.6 GB, swap unused at inspection. Last-24-hour inspected service journals showed no OOM, file-descriptor exhaustion, no-space or cookie parse/load errors. Historical incidents outside this window are not excluded.
- Current account cookie files were valid JSON, private mode 0600, and distinct between the two active accounts. Cookie presence/future expiry is not proof of server-side session validity.
- Observation cache already uses temp-file + fsync + rename. Its publication timestamp is assigned after successful history verification, so the older hypothesized watermark loss from incomplete scans was not supported.
- Actual server session revocation reason (platform expiry, enforcement, another-device login, etc.) remains unknown. No evidence justifies claiming concurrent work caused platform enforcement.

### Verification evidence

- Existing timeout/lane focused tests: 2 passed, yet the remote-continuation diagnostic reproduced overlap.
- Inbox recovery, login-agent and DM-agent Node suites: 18 passed, 0 failed (`/tmp/xhs-deep-diagnostic-tests.log`). These do not establish cross-layer partial-coverage safety.
- Both Go helper test suites and builds passed through `scripts/build-dm-helpers.sh /tmp/xhs-dm-build-source /tmp/xhs-diagnostic-helpers-20261103`.
- Pure Go chronology diagnostic and existing partial-peer recovery test both passed as diagnostic assertions demonstrating the current problematic behavior; these are not fixed-behavior regression tests.
- Parser diagnostic returned `ok:true` for LOGIN_OK with exit code 1, signal termination, and conflicting subsequent LOGIN_FAILED.

Delivery gate: implement P0 exclusion/coverage/order first, then verified state persistence and unified identity. Repeat fault-injection tests and an authorized real two-peer/multi-turn recovery test after a valid session is available. Current evidence supports specific repairs; it does not support calling the connector stable or the logout root cause fully established.

## Implementation follow-through — 2026-11-03

The confirmed implementation defects above are addressed in commits `6c295e7`, `daa23dd`, `30cf979`, `256e25e` `00a4216`, `6bd9e8a` and `892f470`, with separate P0/P1/P2 review gates. Details and public contracts are in ARCHITECTURE.md and tools/connector-runtime/README.md. The original audit above remains a record of pre-fix behavior, not a claim that those defects remain in the patched code.

- P0: server-owned cross-process browser leases, per-recipient read coverage/freshness and verified platform message order, including late contact corrections and crash recovery holds.
- P1: identity-verified atomic snapshots and refresh, complete refresh/cleanup deadline budgets, explicitly scoped inbox batching, fair account scheduling and containment-proven abandoned-lease recovery (including interrupted shared-agent work).
- P2: strict helper verdicts, consolidated fresh identity checks, verified-login recovery wakeup, scoped historical/read/retry disclosures, and coordinated app plus four-binary deployment verification.
- Final implementation test run: 1,957 Node tests passed, 0 failed; typecheck passed. Four offline recovery fixtures pass; all four Linux artifacts built and match manifest `662cb63acef8710ca044a0a1927a473642a7edfd3cb04343a7643866fc04c4e5`. Whole-branch review and the scoped startup-race review passed. Production activation and Computer Use evidence are recorded in the delivery plan.

External limits remain explicit: this is a known-customer/pending-outreach reader, not verified full conversation-list/stranger-folder discovery. A new empty thread only progresses with fresh, correctly bound, explicit complete zero-range history evidence; universal first-touch support has not been established on live accounts. Expired platform authorization still needs a valid login. Neither passing offline tests nor application readiness proves a real send/reply/contact-acquisition cycle.

## Gateway and unknown inbound delivery — 2026-11-03

This supersedes the earlier known-customer-only limitation above. The primary LLM now accepts the existing Vercel AI Gateway configuration; installed-provider synthetic text and strict JSON requests passed. The reader discovers previously unknown peers from authenticated browser conversation-list evidence and ingests verified inbound through the existing lead/contact flow. Recent validated platform-time messages can activate normal automatic follow-up; undated first history remains a non-sending baseline.

Active/recent/backlog read capacity and durable bounded known-seed windows preserve progress beyond the former1,000-peer Unix-agent limit; a5,002-peer regression passes. Final Node suite:1,980 passed. Runtime manifest`1cdb8f21747ff046e647fd271a976f12be60629e8aa9afba2ed7159a16dcd86c` is deployed with migration29. See the gateway-stranger-inbox delivery plan for full release evidence.

Live limits: both business accounts still require login. Unknown-peer discovery is implemented and fixture-tested, but a fresh authenticated positive stranger cycle is not claimed. Separate hidden-folder and complete-pagination coverage remain unverified; the console distinguishes capability/pending checks from historical coverage.

## Historical September headline (superseded where noted above)
- **No open-source MCP server can send a DM or read the DM inbox.**
- Official DM access exists only for **inbound** conversations via 私信通 (pro.xiaohongshu.com/im) and approved
  三方客服 vendors (requires 蓝V + 聚光). There is **no authorized API to cold-DM arbitrary users.**
- 聚光 "私信API对接" pushes **lead records** (not messages) as JSON POST webhooks when an agent marks a valid DM lead.
- Since **2025-01-07** 专业号 messages may not contain WeChat IDs or phone numbers; contact exchange must use
  名片 / 留资卡. Sending contact details directly can fail and risks the account.
- All open-source tools drive the logged-in web account (browser automation or signed private web API).

## xpzouying/xiaohongshu-mcp (Go, most mature; recommended live adapter)
- Transport: **streamable HTTP only**, `http://localhost:18060/mcp`, stateless, plain JSON responses (clients may
  skip `initialize`). `/health`. Flags `-port :18060 -headless=true -token`. Env `AUTH_TOKEN` → `Authorization: Bearer`.
  `COOKIES_PATH` selects the login session → **one instance per managed account** (different port + cookies path).
  (The server also has proxy / fingerprint-seed options — this system deliberately does NOT use them.)
- Login: `get_login_qrcode` (text + PNG, 4-min timeout) or login binary. Same account logged in elsewhere on web kicks the session.
- Tools (18 in source):
  1. `check_login_status` → text "已登录 / 用户名: …" (or 未登录)
  2. `get_login_qrcode` → text + image/png
  3. `delete_cookies`
  4. `publish_content` {title, content, images[] (URL or abs path, required), tags[], schedule_at (ISO, 1h–14d), is_original, visibility: 公开可见|仅自己可见|仅互关好友可见, products[]} → text "内容发布成功: …" — **no note_id returned**
  5. `list_feeds` → `{feeds: [Feed], count}`
  6. `search_feeds` {keyword, filters{sort_by: 综合|最新|最多点赞|最多评论|最多收藏, note_type: 不限|视频|图文, publish_time: 不限|一天内|一周内|半年内, search_scope, location: 不限|同城|附近}} → `{feeds, count}`
  7. `get_feed_detail` {feed_id, xsec_token, load_all_comments: bool, limit=20, click_more_replies: bool, reply_limit=10, scroll_speed} → `{feed_id, data: {note, comments}}`
  8. `user_profile` {user_id, xsec_token, tab: note|fav|liked} → `{userBasicInfo{gender, ipLocation, desc, imageb, nickname, images, redId}, interactions[{type, name, count}], feeds[Feed]}`
  9. `post_comment_to_feed` {feed_id, xsec_token, content} → text
  10. `reply_comment_in_feed` {feed_id, xsec_token, content, comment_id | user_id} → text "评论回复成功 …"
  11. `publish_with_video` {title, content, video, tags, schedule_at, visibility, products}
  12. `like_feed` · 13. `favorite_feed`
  14. `get_my_profile` {tab} → same shape as user_profile (own notes with interactInfo)
  15. `get_unread_count` → `{mentions, likes, connections, unread}`
  16. `list_notifications` {tab: mentions|likes|connections, limit} → `{tab, filtered, items:[{id, type, title, time, from{user_id, nickname, xsec_token}, comment_id, comment_text, liked, feed_id, feed_xsec_token, feed_title}]}` (clears unread mark)
  17. `reply_notification` {comment_id, content} · 18. `like_notification`
- Shapes (types.go):
  - **Feed**: `{xsecToken, id, modelType, index, noteCard{type, displayTitle, user{userId, nickname, nickName, avatar}, interactInfo{liked, likedCount, sharedCount, commentCount, collectedCount, collected}, cover, video?}}` — list items have no desc/timestamp; counts are strings.
  - **note**: `{noteId, xsecToken, title, desc, type, time (ms), ipLocation, user{userId, nickname}, interactInfo{likedCount, collectedCount, commentCount, sharedCount}, imageList[], video?}`
  - **comments**: `{list:[Comment], cursor, hasMore}`; **Comment**: `{id, noteId, content, likeCount (string), createTime (int64 ms), ipLocation, liked, userInfo{userId, nickname}, subCommentCount (string), subComments[Comment], showTags[]}`. Without load_all_comments only ~10 top-level comments.
- Risk notes: each call launches a headless browser (slow; treat as one call at a time). Built-in human-like delays.
  Avoid 引流 (steering off-platform) and 搬运; new accounts may get 实名认证 prompts. Web publishing can be blocked by risk control.

## haoyu-haoyu/xhs-mcp (Python, stdio, read-only)
Tools: `xhs_search` {keywords[], sort, page, note_type}, `xhs_detail` {note_ids[], xsec_tokens[], get_comments, comment_count},
`xhs_creator` {user_ids[], note_count}, `xhs_login`, `xhs_status`. No write actions. Caches search 15 min / detail 24 h / creator 7 d.
Treats HTTP 461/471 as CAPTCHA. Non-commercial license.

## Algovate/xhs-mcp (TypeScript, npm `xhs-mcp`)
stdio or HTTP (`--mode http --port 3000`, `/mcp`). Tools: `xhs_auth_login|logout|status`, `xhs_discover_feeds`,
`xhs_search_note {keyword}`, `xhs_get_note_detail {feed_id, xsec_token}`, `xhs_comment_on_note`, `xhs_publish_content`,
`xhs_get_user_notes`, `xhs_delete_note`. No DMs, no comment replies, no notifications. Payloads are raw camelCase page state.

## puyujian/xhssx, XHS-YYDS
Tampermonkey scripts clicking through the 私信通 web inbox (reply inside existing conversations, send 留资卡/名片).
Cannot start conversations with new users. No official API.

## Official channels
- 私信通: routes incoming chats, welcome message, 留资卡 (asks user for phone/企微), 商家/社媒名片, 交易卡.
- 三方客服 vendor authorization (聚光 → 工具 → 三方客服管理): receive/reply inbound DMs via approved vendors (API surface not public, UNVERIFIED).
- 聚光 私信API对接 lead webhook fields (vendor docs, UNVERIFIED exact keys): 操作类型, 时间, 小红书号, 用户昵称, 省份/城市,
  线索标签, 电话/微信, 备注, 标注客服, 投放账号, 是否留资, 笔记链接, 广告计划/单元/创意ID, 私信接收人/ID. HTTP 200 = delivered.
- 聚光 Marketing API: campaigns/reports/lead push; no DM send/read.
