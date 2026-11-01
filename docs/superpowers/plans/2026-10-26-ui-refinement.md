# Interface Refinement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Improve elements and typography across the public site, login and console without replacing Steer's brand or workflows.
**Architecture:** Refine the shared console and site styles, then restructure account details and the login form. Keep data, routes and action handlers intact.
**Tech Stack:** Server-rendered TypeScript, native CSS, Node test runner.
**Spec:** User request: all surfaces, especially elements and layout; existing docs/UI_DESIGN.md.

## Global Constraints
- Preserve Chinese copy, real claims, account isolation and existing uncommitted work.
- Keep local fonts, light/dark themes, three radius roles and responsive layouts.
- Update type and control tokens coherently; never add a separate component library.

## Review Focus
- Long Chinese names and narrow screens must wrap without hiding controls.
- Account capability details must remain accessible through keyboard disclosure.
- Login error and password modes must retain existing authentication behavior.
- Reduced motion must keep content visible immediately.
- Existing data provenance and unfinished-feature disclosures remain truthful.

### Task 1: Shared console
- [x] Refine tokens, navigation, section rhythm, table spacing and responsive controls in src/server/assets.ts.
- [x] Group secondary account details in src/server/pages/accounts.ts; retain all actions.
- [x] Verify existing server unit tests and desktop/mobile rendering.

### Task 2: Public entry surfaces
- [x] Refine site measure, section spacing, headings, responsive navigation and form in src/server/site-css.ts.
- [x] Add login title, structured form and return link in src/server/app.ts.
- [x] Verify login and landing behavior with existing tests.

### Task 3: Validation and documentation
- [x] Update UI design documentation with changed scales and account disclosure.
- [x] Run typecheck, unit suite and e2e; inspect desktop/mobile and dark theme.
- [x] Run the design detector once and review the diff.

Validation: typecheck passed; 1,297 unit tests and 6 e2e tests passed. Browser checks covered 390px, 1024px and 1440px, account disclosure, light/dark console, login, homepage, leads, content and conversations. No console errors observed. The detector found one preexisting thick quote border; normalized it to the shared radius and 1px rule. Independent code review reported no actionable regressions. Local preview uses only a temporary simulation database; production was not deployed.
