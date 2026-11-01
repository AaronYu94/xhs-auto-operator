# Content Studio Implementation Plan

Goal: A scoped, persistent content/image workspace using existing real reference assets and image provider. No publishing.

- [x] Persist creations, queued generation attempts, immutable image versions, selected versions and saved draft links (migration 18). Snapshot references; deduplicate requests; interrupt uncertain jobs on restart without automatic billing retries.
- [x] Background generation: optional copy through existing configured LLM / gateway adapter, 1–3 portrait images, progressive results, individual retries with changed prompt/references, version selection and cover ordering. Preserve results on partial failure.
- [x] Authenticated UI/API at /content/create. Reference selection, progress, editable copy, history, image comparisons, draft save only with REVIEW_REQUIRED. Existing content page links here.
- [x] Verify invalid and cross-dealer requests, duplicate submissions, interruptions, partial failures, immutable references, stale edits and draft gates. Run typecheck/full tests, exercise browser workflow with real image generation, selectively deploy only verified files.

Validation: 1,592 tests passed locally and on the server (1,467 unit, 119 integration, 6 e2e), production build diagnostic passed. Live isolated generation produced copy and two image versions; browser checks covered restore, text edits, draft save, persistence and 390px layout. Deployed selected files with backup at `/opt/xhs-operator/content-studio-backup-20261101-133153`.
Production acceptance: original 6 accounts, 41 posts and 7 reference assets unchanged. Added one review-required G6 draft with two generated versions; 0 published posts. Verified live history, image loading and download via computer use.
