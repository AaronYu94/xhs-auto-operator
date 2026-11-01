# Worker live research verification — 2026-10-31

## Scope

Connect an existing Xiaohongshu session and original AI configuration, run one manually triggered public-research Worker, preserve existing data, and do not send messages or publish content.

## Connected resources

- Fresh local and production identity probes matched 小贺不开快车, Xiaohongshu number 185866288, platform user ID `5b56ebe84eacab7450d67e59`.
- A separate active binding `acc_0mvvvm2462ec63039c7` uses the verified session in production slot2. Existing archived bindings remain unchanged; reserved slot1 was not reused.
- Original Vercel AI Gateway / `typesafe-ai/jev` configuration passed a real evaluation request. No key or model was replaced. General-purpose LLM configuration remains absent. The research skill collects and summarizes evidence using existing rules, not generative LLM synthesis.
- Worker `wrk_0mvvvn229cd35eba23d` (公开内容研究 · 小鹏舟山) has discovery duties and access only to the verified active account. Execution is manual.

## Search compatibility fix

The first task returned an empty brief with a recorded tool error: the platform search page lacked the 发布时间 filter group. This was not treated as successful real-data verification.

`searchNotes` now omits redundant default sorting and retries this specific missing-filter tool error once on the same endpoint without the unavailable UI filter. Explicit sorting and exact filtering of known timestamps remain in place. Undated results remain explicitly undated. Unrelated errors are not swallowed.

Validation: provider tests 29/29; complete unit suite 1386/1386; TypeScript check passed. Independent scoped review found no blockers. The adapter fix was deployed and the app service restarted before the second manual task.

## Preservation

A database snapshot was taken before changes. Comparison confirmed every original row in dealers (1), accounts (4), leads (8), posts (38), vehicles (0), and conversations (0) remained unchanged. Only one active account binding was added alongside Worker/task/audit/research records. No local database was imported into production.

## Execution

- Initial empty task: `wtask_0mvvvn22d796a561fc7` (preserved for audit).
- Compatibility-fixed task: `wtask_0mvvvt5mf4698d9ef2e`.
- Query: 舟山市买小鹏汽车; requested lookback: 30 days.
- Final outcome recorded below after completion.

## Brand relevance fix

The second task successfully searched 10 real notes but rejected the entire corpus. The stored dealer brand is `小鹏汽车`, while lexicon detections use `XPeng`; additionally, an empty model scope incorrectly rejected own-brand model mentions. `makeRelevance` now canonicalizes brand aliases at read time and accepts detected own-brand models for a brand-wide scope, without changing persisted dealer configuration. Model-specific exclusions remain intact.

Regression tests cover Chinese brand aliases, own-brand models, unrelated brands, and explicit model exclusions. Research suite: 60/60; complete unit suite: 1387/1387; typecheck passed. Independent review found no blockers.

Final rerun: `wtask_0mvvwa4ot40bf0b35a2` on the same Worker/account. Earlier attempts remain available as audit history. Conversation messages remained 0 and `SCHEDULER_ENABLED=false` was verified.

## Final verified outcome

Task `wtask_0mvvwa4ot40bf0b35a2` succeeded at 2026-10-31T04:28:09Z, producing brief `rb_0mvvwhqpc8d466bfcae` and workflow `wf_0mvvwa4ouab863aa4e1`. One live search returned 10 relevant public notes and 180 comments. Combined with 60 existing relevant public posts and 1,154 comments, the report analyzed 70 posts and 1,334 comments. Provenance contains live data only; this is not 70 newly fetched posts. The report's classifications are deterministic rules and should be treated as research signals, not independently validated market conclusions.

Final row comparison against the pre-operation backup confirmed preservation of every original row in dealers, xhs_accounts, leads, posts, vehicles, conversations, conversation_messages, public_posts (68), and public_comments (1,848). Message and published-content counts did not increase. No automatic schedules were enabled. The Worker and real results were verified in the production browser UI.
