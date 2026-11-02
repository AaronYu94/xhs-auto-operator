# T8 implementation report

Implemented contact availability independently of CRM stage. Lead list and conversation header show presence badges; list filters any/phone/wechat/none use actual trimmed fields before pagination/counts. Details reuse current values and expose source, time, actor/reason and original inbound evidence/link. Full phone/WeChat remains absent from list rows.

Added a compact explicit keep/set/clear form and scoped PATCH API. Omitted fields stay unchanged; null clears; invalid/empty inputs fail. Input remains on error, including conflict; the user reloads/reviews rather than automatically overwriting. Required additive `expected_contact_version` supplements `expected_updated_at`; JSON contact revision changes on actual writes even at the same fixed clock time. GET detail/PATCH return `contact_version`. ARCHITECTURE and owning SKILL contracts document this.

Shared CRM contact writer serves inbound extraction, corrections and 聚光 intake. Per-field provenance preserves phone origin when WeChat arrives later; legacy sources are explicitly unverified and imports never invent source messages. Immutable before/after audit and stage changes share a synchronous transaction. Source messages must belong to the same lead; correction routes require matching selected dealer. Clears/replacements retain rejected values so extraction/import cannot resurrect them. Historical conversation contact slots no longer qualify current contact. Explicit operator restoration remains possible.

A regression demonstrated “不是13800138000，改成13900139000” previously overwrote contact with the first (rejected) number. Application now retains the message as evidence and hands ambiguous corrections/multiple numbers to a human. `nlu.ts` recognition is unchanged. Appointment and terminal stages remain forward-only, duplicate inbound messages remain idempotent, generation never sends.

Validation:
- `npm run typecheck`: passed.
- `node --test test/unit/conversation/conversation.test.ts test/unit/nlu/conversation-nlu.test.ts test/integration/lead-contact-workflow.test.ts test/unit/qualification/qualification.test.ts test/unit/server/no-internals.test.ts test/unit/server/leads-inbox.test.ts test/unit/server/lead-row.test.ts`: 68 tests passed, zero failures.
- `git diff --check`: passed.
- Seven new integration tests cover per-field provenance, phone-as-WeChat, later WeChat after APPOINTMENT, provider duplicate idempotency, explicit clear, stale historical slots, rejected-value replay, same-clock conflicts, independent contact filters/counts, source/dealer mismatch, empty input, no-op auditing, ambiguous correction handoff, HTTP form/filter output, unknown filter rejection, and transactional rollback.

Computer Use validation is owned by the parent agent on its local simulated test dealer; this implementation agent did not access the browser or mutate its database. No deployment or external send was performed. Parent aggregate report remains excluded from this commit.
