# Independent stranger folder inbox

User authorization: implement separate stranger folder receipt, validate with existing accounts where possible, run tests and deploy. Existing worktree is isolated; no new worktree needed.

Global constraints: preserve account/peer identity, platform message time, store-ID completeness, replay/activation safety, three-thread bounded scheduling and >1000 seed windows. Do not infer messages from previews, invent endpoints, claim empty/full coverage from unavailable UI, expose secrets, or send new outreach for testing. Current two sales accounts require fresh auth checks. Public official client code is evidence for selectors/logic, not proof of successful live receipt.

Evidence: actual /chat public page scripts observed via Computer Use, downloaded to /tmp/xhs-stranger-research. index.32ccb9ed.js; runtime.36258ed4.js maps chunk4825 to IM.215b1481.js. IM.js contains __stranger_folder__ kind stranger-folder; label 陌生人消息; .xhs-im-conv-list__stranger-title; .xhs-im-conv-list__back-btn; stranger list derived from shared chat repository isStranger=true. Inspect full relevant code for actual folder DOM and pagination. Do not execute vendor code or private framework state; reader uses normal rendered DOM actions and passive trusted network evidence.

## Task 1: Implement independent folder discovery and thread reading

Read ARCHITECTURE.md, relevant tools and providers contracts. Inspect public /tmp/xhs-stranger-research/{IM,index,runtime}.js to ground folder selectors, conditions and pagination. Extend tools/xhs-dm-read discovery to explicitly enter actual stranger folder, validate visible heading/state, collect bounded peers, persist separate folder progress where needed, restore ordinary view and support selecting strangers for full history reads. Missing entry does not prove absence. No inferred complete coverage. Preserve trusted own/sender/peer guards and normal UI navigation only. Extend TypeScript contracts/validation, UI status copy, docs with honest folder partial/empty/unavailable/unverified outcomes appropriate to provable evidence. Do not label runtime success from mere bundle support. Add meaningful regression tests for folder-only peers, repeated polls/restart, blocked/missing/malformed folder, empty folder, source scope, normal thread fallback and bounds. Read CLAUDE.md before UI copy changes. Run focused Go/TS tests and typecheck, commit scoped changes. No deployment, no subagents. Report exact tests, evidence and limitations to controller.

## Task 2: Review, validate and deploy

Controller performs fresh auth detection, independent task and whole-change review, full npm test/typecheck, Linux connector build/manifest verification, deploy via fixed release.sh (12s readyz deadline), verify services/PID hashes and health. Computer Use inspect console and actual folder only when existing auth allows. Do not claim live folder ingestion if login blocked. Record deployment manifest and remaining live verification requirement.

## Evidence provenance

Retrieved official public JavaScript on 2026-11-03 from `https://fe-static.xhscdn.com/formula-static/xhs-pc-web/public/resource/js/`:
- `index.32ccb9ed.js`, SHA256 `2a1770a47676dd520b17b68569e271776a252ab75ef4447810f33b4eebb9bc8e`.
- `bundler-runtime.36258ed4.js`, SHA256 `27ddb946c24426798e154176446c7b245ce514e8e880974a6077853b138f7220`.
- Runtime-mapped `async/IM.215b1481.js`, SHA256 `b835b5135ca23f4be6bf34ad37a988252855e8b207a9c6466551c8c265cbff54`.

`handleConvSelect` sets folder-open state for kind `stranger-folder`; folder renderer has a title, back button, scroll container and regular conversation rows. Shared controller loads chat pages in the background; no complete-folder endpoint is established by this evidence. The folder row is conditional and absence cannot establish an empty inbox. Bundle inspection is implementation grounding, not live account acceptance.

## Validation progress

Fresh production auth probes for both active sales accounts (`小贺不开快车`, `小鹏汽车-77`) returned `logged_in=false`; independent identity reads timed out. Computer Use also reached the official `/chat` login gate. No real messages were sent in this task. Authenticated folder acceptance therefore remains open; no synthetic fixture result is counted as a live receipt.

Implementation baseline `08e89f7`: controller full Node suite 1,987/1,987, typecheck, Linux runtime build/manifest verification passed. Controller independently reran the opt-in isolated Chrome fixture (18 seconds). Task review found asynchronous row-loading retry gap; fix and revalidation required before release.

Final implementation commits: `08e89f7`, `dc33ecd`, `408d1fb`. Task review resolved delayed shared-page rows by retaining one monitored document with bounded same-document folder retries; visible folder controls also suppress route-only failure evidence when the ordinary list is hidden. Verified selected-folder evidence remains usable. This choice avoids resetting slow client paging; if route behavior changes, identity validation fails safely and the adapter needs adjustment.

Controller verification on final implementation: `npm test` 1,988 passed, zero failed; `npm run typecheck` and `git diff --check` passed. Linux runtime build ran all native Go packages plus the opt-in isolated Chrome fixture (reader19.880s), then built all four Linux artifacts. Manifest verified as `b94f10e0b24bbc043e54d6ea6424c0ba3a36e6b4e2ca8e5d9ecea25de847d4db`. Task review and both scoped fix reviews approved. Deployment and final whole-change review follow.

## Delivery evidence

Final whole-change review approved with no actionable findings; independently168focused tests passed. Production release completed with exit0 on2026-11-03 around20:31UTC from `faa0a31`; rollback directory `/opt/xhs-operator/rollback.uHPf0ASr`. App, DM agent, login agent and all seven MCP instances are active with zero restarts. All seven running MCP executable hashes match the verified `b94f10e0b24bbc043e54d6ea6424c0ba3a36e6b4e2ca8e5d9ecea25de847d4db` runtime. Public `/healthz` and `/readyz` returned200; database migrations29 with none pending; LLM AVAILABLE. XHS capability readiness still reports probe_timeout, and both sales sessions remain requires_auth.

Computer Use reloaded the production accounts page, opened account capability and private-message history disclosures, and confirmed the deployed copy explicitly says the next authenticated read also attempts the stranger folder; it does not claim successful reads. Screenshot `/tmp/xhs-stranger-evidence/accounts.jpg`. The temporary official XHS chat inspection tab was closed; the user's Yuke tab was preserved. Actual authenticated stranger-folder receipt remains open because both existing accounts require login.
