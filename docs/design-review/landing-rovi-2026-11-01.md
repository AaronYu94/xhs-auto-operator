# Rovi landing redesign

- Scope: public landing only; current Steer palette and approved original Rovi geometry retained.
- Replaced dated marketing dashboard imagery with three current 1280 × 720 console captures. Source: isolated production snapshot with external execution disabled. Customer names, avatars, account identity, messages and contact details anonymized before rendering. Snapshot counts show the interface, not a promised business outcome.
- Exact shared `rovi-art.ts` artwork and state expressions; no replacement mascot. Pose controls are explicitly artwork previews. Reduced-motion behavior supported.
- Preserved real demo-request endpoint, validation, stored-request confirmation, login routes and approval boundaries.
- Browser verification: desktop 1280 × 720 and mobile 390 × 844; no horizontal overflow, all three screenshots loaded. Rovi state controls, mobile menu navigation/close, FAQ and invalid form focus verified.
- Automated verification: typecheck and four public-site tests passed. Updated the end-to-end landing heading assertion to the authorized new copy; public auth, assets, form persistence and successful submission checks retained.
- Independent screenshot review requested before release. Deployment is limited to landing template, site CSS/JS and public screenshots; no database migrations or account changes.

## Release verification

Independent desktop/mobile screenshot review: deployable, no blockers. Both copy suggestions applied: explicit demo CTA and user-facing descriptions of work assignments. Typecheck and 10 focused public-site/end-to-end tests passed.

Deployed to https://yuke-ai.com/welcome. Online browser confirmed original Rovi, revised CTA and all three current screenshot assets loaded (image version `81b236e379`), without horizontal overflow. Service active; readiness HTTP 200. Backup: `/opt/xhs-operator/landing-rovi-backup-20261102-093541.tgz`. Production database untouched.

## User correction

Removed all mascot pose toggles, their accessibility status announcements, event handlers and responsive CSS from the public landing. The character is a quiet brand presence, not a component demonstration. Desktop and mobile screenshots checked; no remaining pose controls or horizontal overflow. Typecheck and all 10 focused tests passed.

## Business-led redesign

Replaced the mascot-led hero and independent character sections with business outcomes and a large actual workspace screen. Workflow now explains arranging a task, system execution and human review; Rovi is a single 32px contextual assistant beside that workflow. Replaced customer-detail illustration with a fresh real content-draft capture: a G6 beach-scene image, title and review controls. The AI disclosure remains in the underlying draft, and marketing copy describes references as guidance, not exact vehicle fidelity. Screenshot copied from an anonymized offline snapshot with execution disabled; original production content, approval and publishing state were not altered.

Desktop and 390px mobile full-page review passed without overflow. Typecheck and all 10 focused public-site/e2e tests passed.

Business-led version deployed and verified online: three loaded screenshot assets (`cc39e7f57a`), no overflow, active service and readiness 200. Backup `/opt/xhs-operator/landing-rovi-backup-20261102-095450.tgz`.

## Full-width composition and bounded motion

Replaced centered marketing layout with an edge-to-edge split hero, larger product framing and full-width alternating product sections. Added one authored product-screen arrival, a labeled arrange/execute/review progress illustration with manual replay, and restrained button/navigation feedback. No animation dependency, continuous loop or fabricated live task. Offscreen/hidden timers stop; reduced-motion preference uses a static final state.

Desktop and 390px mobile reviewed as a single batch, followed by one correction pass (bounded viewport-relative hero height and replay frame cancellation). Normal browser confirmed first and final workflow steps, replay and no horizontal overflow. All content is present without script. Typecheck and 10 focused public-site/e2e tests passed; generated interaction script parses.

Full-width motion version deployed; online browser verified progression from arrange to final review, no horizontal overflow, and normal product screenshot rendering. Reduced-motion branch independently exercised with no timers and a static final state. Service active, readiness 200. Backup `/opt/xhs-operator/landing-rovi-backup-20261102-100022.tgz`.

## Plain-language copy

Rewrote hero, workflow, feature descriptions, trust section, FAQ, form and confirmation in consistent conversational Chinese. Specific store situations replace abstract operational terminology. Preserved the same API routes, fields, privacy statement, no-auto-DM limitation, no-guarantee statement and approval requirements. Desktop/mobile hero reviewed for line breaks and overflow. Focused public-site/e2e checks retained, with old exact-copy assertions updated to the equivalent new statements.

Plain-language version deployed and confirmed in browser. All 10 focused checks passed, service active, readiness 200. Backup `/opt/xhs-operator/landing-rovi-backup-20261102-100438.tgz`.
