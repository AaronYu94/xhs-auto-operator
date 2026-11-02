# T7 report

Implemented persistent account filtering on content calendar, review queue, publication attribution, replies, tab counts and pagination. The GET selector separates current and archived accounts and displays the current scope. Week navigation and view links retain account/week context; note detail links and their return link retain account/view/week. Archived accounts remain selectable for history. Unknown and cross-dealer account IDs fail validation on the page and `/api/posts`; neither broadens to all accounts. The empty selector option explicitly means all accounts.

Dealer-wide write operations keep their existing request bodies and now say 全部账号 in their controls; the view filter never changes their target. Individual post/reply actions retain their explicit object URLs and display account context.

Verification:
- `npm run typecheck`: passed.
- `node --test test/unit/server/content-page.test.ts`: 11 passed, 0 failed. New same-day dual-account coverage checks week/todo/published/replies, counts, archived selection, unknown/cross-dealer rejection, next-week context and detail return context.
- `node --test test/unit/server/content-page.test.ts test/unit/server/no-internals.test.ts`: 18 passed, 0 failed before final test-only assertions; production code unchanged afterward.

Browser acceptance is delegated to the parent CUA/reviewer as assigned. No browser, seeded QA database, publishing or deployment touched.

## Review follow-up

Resolved the P2 default-calendar return issue: detail link context now stores the effective selected view, including the implicit week view when no review work exists. Added a full account-scoped default calendar → planned-note detail → return roundtrip assertion retaining a supplied week and verifying the active calendar tab.

Fresh verification: `npm run typecheck` passed; `node --test test/unit/server/content-page.test.ts` passed 12/12. Parent CUA reported explicit views, week switching, refresh and return passed. No database/browser/publishing/deployment touched by this follow-up.
