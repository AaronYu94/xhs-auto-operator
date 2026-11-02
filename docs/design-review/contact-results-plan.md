# Contact results — approved user direction, 2026-11-02

Replace the automatic-mode conversation desk with a batch contact-result register. Default to captured phone/WeChat, show current need, source task, sales handover and next action without opening messages. Reveal a compact evidence-based dialogue summary on demand, with full history one step deeper. Keep the existing workspace visual system and manual-mode tools.

Implement: durable separate human sales handover (never change XHS account ownership); atomic dealer-scoped, revision-checked batches; selected CSV export with formula protection; contact/following/human/all filters and pagination; current-page selection, pending guards and explicit errors; truthful appointment presentation based on appointment status. Read views never send or mutate. Preserve genuine handoffs and unknown-delivery handling.

Verify: focused business/API/render/client tests, typecheck/full suite; desktop/mobile Computer Use on local simulation data (no synthetic production leads); one bounded design review/fix pass; merge/deploy tracked source preserving fixed activation epoch and selected connector; production read-only acceptance.

## Acceptance
- Typecheck and final full suite:1,921passed,0failed. Frontend build passed; mechanical detector returned no findings.
- Local Computer Use: captured-contact default; select current page; assign sales then accept persisted after reload; selected CSV downloaded successfully; optional summary opens with actual last inbound/confirmed outbound and complete-record link. Desktop light and390px mobile layouts inspected, no horizontal document overflow. Initial dark capture also checked before small final text/row-next-action change.
- Independent Impeccable finish review: fix required visible next actions even after accepted/captured. Implemented row-level suppression and unresolved handling plus direct handling link; scoped rereview resolved/ship. Documentation updated within existing design system; unrelated pre-existing token drift retained.
- Sales name is a human handover record, not access delegation or a message notification. Existing account ownership and automatic dispatch remain unchanged.

## Production release
- Original branch `codex/workers-v1` fast-forwarded to0321cd2; merged suite1,921passed. Tracked-only archive deployed as `0321cd2376fc704e1940dc320144aea24781aa34`.
- Server frontend/typecheck/build diagnostic and1,749unit tests passed; schema25 ready, no pending migrations. App, DMagent and selectedslot active; existing ca19551connector retained. Activation epoch unchanged and7historical drafts untouched, still1automaticauthorization/1actualreply.
- Backup DB `/var/lib/xhs-operator/backups/xhs-operator-20261103-074448.db`; prior application source archive `/opt/xhs-operator/rollback/pre-contact-results-0321cd2/app.tgz`. New schema is additive; no production handover/contact fixture was created.
- Production Computer Use on actual selected store: default captured1, actualtestWeChatvisible, appointment intention/timepending (not confirmed), summary opens actuallastcustomer/confirmedreply and closes; ordinaryapproval/composer absent. All batch mutation/export verification was on local simulation data. Production screenshot `contact-results-production.png` in uservisualizations directory; no customer screenshot committed.
