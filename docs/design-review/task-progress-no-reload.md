# Task progress without background page reloads

The running workflow detail previously emitted `data-autorefresh="5000"`; the shared console script reloaded the document every five seconds. Account monitoring also reloaded whenever `auth_checked_at` changed, even without a business-state transition.

The detail page now reads its existing scoped HTML route and reconciles only the summary, steps and execution records in place. Details and focused summaries keep their DOM identity; ancestor and nested scroller offsets are retained. Editing, selection, dialogs, armed confirmations and pending actions pause updates. Hidden pages avoid polling, navigation aborts pending reads, and Back/Forward cache restores polling. Completed runs stop polling after their final state applies. Failed reads preserve visible content and show a retry message without navigation.

Account monitoring compares authenticated state and recent/stale/unchecked buckets rather than timestamp churn. A real change displays an explicit update button; only the user's click reloads the current URL. Existing login and explicit mutation completion behavior is unchanged.

Verification: typecheck and four focused browser-script behavioral tests passed. Full suite passed 1,935 tests before the final armed/busy guard and stable error-paragraph adjustment; the focused tests/typecheck passed again after those changes. Independent review approved the final fixes. The normal release process runs fresh tests on the final commit.

Computer Use used a clearly local simulation at localhost8102 with scheduler disabled. A run changed from running to completed while the user-facing search field retained “验收：保留我的搜索”, the steps disclosure stayed expanded, and keyboard focus stayed on its summary. No production job, customer message or fake production result was created. Screenshot: `task-progress-no-reload.png` in the session visualization directory. No layout or design-token changes were made.

Final release evidence: merged `c849bd2` into `codex/workers-v1`; the final merged code passed all 1,935 tests. Deployed release `c849bd2bc96c4284a84566f2e64c4e40753897b3`; server typecheck, frontend build and 1,763 unit tests passed. Service is active, app environment checksum unchanged. Database backup `/var/lib/xhs-operator/backups/xhs-operator-20261103-091519.db`; source rollback archive `/opt/xhs-operator/rollback/pre-no-refresh-c849bd2/app.tgz`.

Production Computer Use opened an existing completed task, verified the new scoped progress container and opened its steps. Running-to-complete preservation was tested locally as described above; no running production task was fabricated or started. Production screenshot: `task-progress-production.png` in the session visualization directory.
