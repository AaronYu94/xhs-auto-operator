# Layered knowledge and multi-turn memory acceptance

Status: implementation and local acceptance complete at 3544c3d; no production rollout or live-message acceptance claimed.
Baseline: c3c8794, npm test 1799 passed. Worktree is isolated; existing untracked user files untouched.

## Required acceptance paths

| Path | Expected observable result |
|---|---|
| Settings → knowledge library | Brand/store views and actionable empty state |
| Create brand document with source and model/year | Saved draft, not usable in answers |
| Publish document | Reviewer/version visible; inherited by same-brand dealer in group |
| Other brand/group/store query | Inaccessible source excluded before answer generation |
| Revision while old version published | Old published version remains until explicit replacement; history visible |
| Expired or archived document | No answer; missing/expired explanation |
| Two incompatible same-topic active sources | Conflict and source details; no arbitrary answer |
| Missing model year/trim | Ask specific clarification rather than select newest arbitrarily |
| Store stock/price request | Reads structured current store facts; document cannot supply availability |
| G6 → G9 conversation | Current model changes; stale trim/year clears; historical preference retained |
| No home charging + budget correction | Current context reflects correction; no contradictory current fact |
| Multiple questions, one unanswered | Answered item has evidence; outstanding item stays visible |
| WeChat captured, then warranty question | Continued question processing and contact provenance preserved |
| Missing/conflict/bargaining/complaint | Actionable handoff summary with customer context and outstanding matters |
| Human marks handoff handled | Audit persists; no sending side effect or fabricated resolution |
| New incoming message before old draft send | Stale draft cannot be sent |
| Archive/update evidence before approval/send | Stale evidence rejected |
| Page reload / application restart | Documents, memory and handoff persist |

Computer Use evidence, final test results and limitations will be appended after actual verification. Acceptance data stays in a local simulation database.

## Migration verification (885b35d)

A fresh temporary SQLite database applied migrations through version24. Reapplying migrations returned no changes, reopening/reapplying remained idempotent, `PRAGMA integrity_check` returned `ok`, and `PRAGMA foreign_key_check` returned zero rows. Existing v23 recovery migration coverage passed in Task2's focused suite. No production database was touched.

## Initial browser acceptance (6a837ea, local simulation)

Computer Use followed Settings → 知识资料, created a brand draft with source and model CU-TEST,
and verified search returned 缺少可用资料 before publication. The published v1 later appeared with
reviewer/time and exact cited text. A v2 edit created a separate draft and explicitly linked the still
published v1. Preview verified G6 missing-year clarification, successful 2026 applicability, delivery
conflict with both source texts, and missing G9 charging where only expired/unpublished docs existed.

Main conversation showed G9, cleared year/trim, 30万元, no home charging, customer WeChat and four
outstanding questions after contact capture. Recorded human resolution, reloaded, verified the note
persisted, then reopened and confirmed all four questions remained. Desktop and 390px mobile were
inspected; document width equals viewport width, with no horizontal overflow. Initial detector returned [].

Outstanding before final fix: browser's native confirm blocks supported automation (dialog not exposed),
so v2 publish/archive still needs CU proof; conflict conversation does not display its stored conflicting
sources; latest handoff summary omits older unresolved questions. Final review is handling these findings.
Full npm test at this revision: 1837 tests, 1836 pass, 1 failure in legacy vehicle FAQ charging fallback.


## Final verification (3544c3d)

- `npm test`: **1863 passed, 0 failed, 0 skipped**. Log `/tmp/xhs-layered-final-test.log`.
- `npm run build`: passed typecheck, **1691 unit tests**, build doctor and schema24/24 readiness. Log `/tmp/xhs-layered-final-build.log`.
- Independent whole-feature review and scoped fix review: all six Important and two Minor original findings addressed; no remaining Critical/Important blockers.
- Computer Use final confirmation: saved v3 as draft, cancelled publication without changing status, confirmed review checkbox and published, observed v1/v2 archived in history, archived v3, reloaded and verified retrieval missing. Created/published a store appointment-process document and switched dealer: the other store could see shared brand records but was denied the private store document.
- Conflict conversation now shows both named source versions with knowledge links. Main conversation resolution/reopen rebuilds the summary to include charging, older unsent warranty, current prepared warranty and parking with distinct next actions. All four outstanding questions remain.
- Restarted the local application, reopened the conversation through Computer Use and confirmed memory, four questions, human note and complete summary persisted.
- Desktop and390px mobile inspected; no horizontal overflow. Bounded visual confirmation completed; detector returned no findings on the original UI pass.
- No production data, live private messages or production deployment in this feature acceptance.

## Deliberate scope and known minor

1. Brand sharing is within the existing group/tenant and carried brand; platformwide cross-group publication would require a separate authority model.
2. Retrieval and conversation parsing are deterministic lexical/rule-based with structured facts, not semantic vector search or unrestricted natural-language reasoning. Weak paraphrase recall can yield missing/clarify rather than invented answers; a semantic retrieval adapter remains a future option.
3. A nonblocking confirmation robustness issue remains: while publication is pending, toggling acknowledgement can re-enable confirmation and issue a duplicate request. The server rejects repeat publication; data/version integrity and review requirements remain intact. Follow-up: freeze acknowledgement or guard pending submit, with a deferred-fetch regression. This was explicitly accepted as a minor after the single final fix/review wave, not silently discarded.
4. Existing pre-fix stored handoff summaries refresh on new inbound or resolve/reopen; read-only views do not rewrite historical state. Source evidence from already-stored grounding displays immediately.
5. Actual brand/store facts must be supplied and reviewed by operators. All acceptance material is explicitly fictitious local data.

![Knowledge source/version view](assets/layered-brain-knowledge.png)
![Persistent conversation context and handoff](assets/layered-brain-memory.png)

## Integration

Merged by fast-forward into the original `codex/workers-v1` checkout on2026-11-02 under the user's earlier merge authorization. The original checkout's full `npm test` also passed **1863/1863**, with no skips (`/tmp/xhs-layered-merged-test.log`). Subsequent changes only record acceptance and remove this task's temporary review workspace. Existing user files and both working directories were preserved. No production rollout performed.
