# Final fix wave — layered brain

Base: `6a837ea`. This worker completed R1–R6, M1/M2 and the in-page confirmation implementation in one scoped fix wave. No production data, live/provider submissions, dependency changes or schema migration. Inbound/polling remain draft-only; transaction, audit and review/send freshness guards remain intact. Controller owns final rereview, full test/build and Computer Use.

## Findings resolved

- **R1:** Canonical known topic identifiers retain underscores across save/read/authority/presentation, including prior normalized rows. All eleven operational identifiers are tested in both scopes, inherited reads and `verifyClaims` against deliberately persisted wrong-scope published rows. Chinese labels cover legacy normalized identifiers.
- **R2:** Home-charging extraction binds polarity to each clause. Negative tokens cannot become positive through substring matches. Explicit current conditions override historical clauses; tests cover both correction directions, 不可以, reversed history order and old/new conditions without punctuation. Actual inbound memory regression asserts negative charging and its human summary.
- **R3:** Model/year/trim/use/competitor extraction excludes rejected candidates, applies explicit replacements and clears contradicted current values when replacements remain ambiguous. Competitor replacement does not promote the competitor to the primary vehicle. Model changes clear stale trim/year. Optional durable `clarification_fields` requests missing replacement information and blocks arbitrary vehicle retrieval until supplied. Tests cover replacements, rejection without replacement, ambiguous model/year/use comparisons, existing carried-model preference, and real inbound year correction. Existing assertions were retained; a focused run caught loss of carried-model preference and the implementation was corrected without weakening the test.
- **R4:** First memory seeds from retained original post/comment customer-signal text belonging to the same lead/owning dealer, captured before this inbound creates a signal. Carried brand/model checks apply; an unsupported later vehicle signal clears seed vehicle fields. Merged lead intent and other-account reply signals are not used. `initial_signals` retains real signal ID/time/text/extracted slots separately from inbound history, with a read-only original-text disclosure in the customer panel. Existing FAQ compatibility test passes unchanged. New tests prove source provenance, no unsourced intent fallback and no restoration of initial i3/35L after an iX3 correction.
- **R5:** Handoff summary rebuilds from all unresolved questions, each with original vehicle/context and next action. Unsent prepared/deferred work is explicitly distinguished from missing/conflicting evidence. Durable `handoff.reasons` preserves bargaining, complaint and contact-review reasons, including legacy non-question summaries that predate this optional field. Tests cover multiple missing turns, model change, a later successful but unsent answer, later supersession, all three human reasons, and legacy reason preservation. Resolve/reopen and confirmed delivery refresh the worklist without fabricating answers.
- **R6:** Question panels locate retained retrieval snapshots by question ID across stored messages, independently of `draft_id` and included-answer eligibility. Conflict/clarify/missing/deferred evidence can appear without becoming sendable. Integration coverage checks both conflicting source names, versions, knowledge links and source links, clarification fields, later inbound/draft supersession, SQLite reload and unchanged empty eligible-answer IDs.
- **M1:** UI expiry classification uses the same timezone-aware start/end instant helpers as retrieval. Tests include past/future timestamps on the current local day, date-only boundaries and expired-list inclusion.
- **M2:** English `this`/`next` require a temporal noun; “How do I schedule this visit?” retrieves the process source. Weekday, time, availability and explicit numeric/month dates still require structured scheduling facts.

## Confirmation flow

Knowledge publish/archive opens a labelled inline confirmation region using existing controls, tokens and section styling. Opening makes no request. Publish requires the checkbox **我已核对来源、正文与适用范围**, then **确认审核并发布**. Archive has its separate **确认归档** action. **取消** and Escape close the region and restore opener focus. The opener exposes controls/expanded state; submission disables repeat confirmation/cancellation and reports errors in an alert region. Native `window.confirm` is removed. New VM interaction coverage verifies no request before acknowledgement, cancel/Escape, focus restoration, and separate explicit publish/archive submissions. Existing HTTP integration covers publication supersession/archive persistence. This is not a claim of CU acceptance.

Read Impeccable skill, ran its context loader once for the knowledge page, read craft-floor before UI changes, and preserved the incumbent design. Updated ARCHITECTURE, UI_DESIGN and conversation SKILL contracts. Controller's existing visual observations supplied the scope; no redesign or worker CU session was performed.

## Verification

Latest combined focused command (before the final legacy-only guard/test):

```sh
node --test test/unit/brain/*.test.ts test/unit/nlu/*.test.ts test/unit/conversation/*.test.ts test/unit/vehicle-brain/*.test.ts test/unit/server/*.test.ts test/integration/conversation-memory.test.ts test/integration/knowledge-console.test.ts test/integration/lead-contact-workflow.test.ts test/integration/scoring-calibration.test.ts
```

**633 passed, 0 failed**. Output: `/tmp/xhs-final-fixes-focused.log`.

After the final legacy-handoff guard/test:

```sh
node --test test/unit/conversation/*.test.ts test/integration/conversation-memory.test.ts test/unit/server/knowledge-page.test.ts
```

**73 passed, 0 failed**. Output: `/tmp/xhs-final-fixes-legacy.log`.

`npm run typecheck` and `git diff --check` both passed after final code changes. No full `npm test`/build run was duplicated; controller owns those gates. Earlier focused runs were used to develop the fixes; the final commands above supersede them.

## Controller handoff / remaining acceptance

- Start CU in a fresh tab; old native-confirm tabs may remain blocked. Verify acknowledgement, cancellation, publish v2 supersession, archive and persistence through actual UI.
- Existing conflict/clarification grounding displays immediately on reload. Existing persisted handoff summaries require a new inbound or explicit resolve/reopen to rebuild; a fresh simulation fixture seed also produces complete summaries. Reads do not silently rewrite stored historical summaries. Legacy question-generated text is rebuilt; legacy non-question reasons are retained.
- Parsing remains deterministic lexical recognition, not unrestricted natural-language inference. Explicit tested corrections and missing replacements are conservative; no external semantic service is introduced.
- No remaining known failing focused tests. Full suite/build, scoped independent rereview and final desktop/mobile CU remain controller responsibilities.
