# Release integration report

Base: `17d10b4`. Integration commit: `f1b310dc4cb5e3b97bf1bc1ff416e320b2e74bd7` (`release: retain deployed landing updates and exclude local dependency symlink`). This report is committed separately.

## Authorized integration

Individually inspected the six requested differences against the original checkout `/Users/aaronyu/Desktop/xhs-auto-operator`, then copied those files verbatim into the remediation worktree:

| File | Reviewed delta | SHA-256 after byte-identical copy |
| --- | --- | --- |
| `.impeccable/design.json` | Records deployed public landing direction, supplied video presentation and evidence constraints | `13d3ce891f0c7c839e5872c95d844daf62125eff05ee00f1124a74de07b66ebc` |
| `.impeccable/questions/roll.json` | Preserves current surface exploration metadata | `1f71f2258dafd8a115a7a4915c5baa6e28b05fccc899ed6a4171ad183380c3d6` |
| `DESIGN.md` | Deployed status and always-visible full-width video before screenshot tour | `b12339786b066e13816f5a687a34ae244e4dbcf894e61e333c2c50665f4585cd` |
| `docs/design-review/landing-screenshot-led-plan.md` | Existing deployment provenance/backup evidence | `0f33defa50589cd706922f5be88b59594b3e583f2ed23a39fa8a95e8be2a67c1` |
| `src/server/pages/landing.ts` | Video is a visible section before the screenshot tour with native fallback controls/source | `7b5b6ae9d70110dff460b2369c9dbfec6e0aada51f6e8b06441ec0ebac6a71fc` |
| `src/server/site-css.ts` | Removes disclosure treatment; keeps video width and enhanced/native control behavior | `ee4ba82fb2d4d843b9acf41010e7162295eb77a7980a6fd8d24dcf473a6c0d84` |

No redesign or edits to those copied bytes. The original checkout was read only and was not modified. The historical deployment statements in the copied design documents remain provenance of the already deployed landing, not claims that this remediation release has been deployed.

Removed the mistakenly tracked `frontend/node_modules` symlink from the Git index with `git rm --cached`; the local symlink and its existing dependency target remain intact and usable. Added `/frontend/node_modules` to `.gitignore` because the existing `node_modules/` directory rule did not ignore a symlink path. The dependency target itself was not changed.

## Verification

- `npm run typecheck`: exit 0.
- `node --test test/unit/server/landing.test.ts`: **4 passed, 0 failed**.
- Local Node assertions: all six copied files match original source bytes; rendered film is a `<section>`, never `<details>`; its position precedes the screenshot tour; video has direct same-origin source, controls fallback and metadata preload; the local dependency path remains a symlink and its Vite package exists.
- `git check-ignore -v frontend/node_modules`: matches the new explicit ignore rule.
- `git diff --check`: clean.

No subagents, real sends, external configuration, QA data mutation, or root-owned remediation acceptance/evidence edits. No local integration concern identified. Root owns release packaging without QA files, server backup and deployment.
