# Repository Guidelines

## Project Structure & Module Organization
Requires Node.js ≥24; runs TypeScript directly with SQLite.
- `src/app`, `core`, `db`, and `audit`: configuration, shared primitives, migrations, and auditing.
- `src/skills/`: research, content, acquisition, sales, and operations modules; consult each module’s `SKILL.md`.
- `src/providers/`, `operator/`, and `server/`: external adapters, workflows, and console/API. Assets live in `src/server`; entry point: `src/cli.ts`.
- `test/{unit,integration,e2e,live}/`: test suites; `fixtures/`: test/demo data.
- `docs/`, `deploy/`, `scripts/`, and `desktop/`: documentation, deployment, tooling, and desktop wrapper.

## Build, Test, and Development Commands
- `npm ci`: install locked development dependencies.
- `npm run dev`: start the development console with file watching.
- `npm run demo`: run the simulation demo using `data/demo.db`.
- `npm run build`: typecheck, run unit tests, and execute the build diagnostic; emits no JavaScript.
- `npm test`: run all suites; live tests require explicit environment configuration.
- `npm run migrate` / `npm run doctor`: apply migrations / inspect runtime readiness.

## Coding Style & Naming Conventions
Use strict TypeScript, two-space indentation, single quotes, semicolons, explicit `.ts` imports, and `import type` for types. Follow existing kebab-case filenames, camelCase functions, PascalCase types, and snake_case persisted fields. No linter or formatter is configured; use `npm run typecheck`. Read the binding `ARCHITECTURE.md` contracts before changing APIs; update callers and documentation together.

## Testing Guidelines
Use `node:test` and `node:assert/strict`. Name tests `*.test.ts`. Run focused tests with `node --test test/unit/app/config.test.ts`; use `npm run test:integration` and `npm run test:e2e`. No numeric coverage threshold is configured.

## Commit & Pull Request Guidelines
History uses descriptive area-prefixed subjects, such as `console: personal accounts with their own passwords`. PRs should explain behavior changes, list verification commands/results, link relevant issues, and include screenshots for UI changes.

## Security & Configuration
Configure through `.env.example`; never commit secrets, cookies, or databases. Preserve production simulation refusals. Follow `CLAUDE.md` for console changes.

<!-- nodi:begin — written by Nodi; edit outside these markers -->
## Nodi — continue where the project left off
At the start of a session in a project Nodi knows, call the `nodi_resume_state` MCP tool first (`project` = the folder name). It returns the project's resume state — the last finished session and the commits since, where it stopped, what was claimed done and what git confirms, what is left open, the rules — every line saying where it came from. Continue from it instead of re-reading transcripts or asking what happened. If the tool is not available, carry on without it.
<!-- nodi:end -->
