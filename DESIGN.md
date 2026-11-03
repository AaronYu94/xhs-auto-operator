---
name: "驭客 Steer — production workspace"
description: "Approved neutral workspace mapped onto the existing server-rendered console"
colors:
  # Source of truth: src/server/tokens.ts (redesign step 1, 2026-11-01)
  canvas: "#ffffff"
  surface: "#ffffff"
  surface-2: "#f7f7f9"
  sunken: "#efeef4"
  line: "#e6e5ed"
  line-strong: "#d7d6e0"
  text: "#1b1a22"
  text-2: "#4a4955"
  muted: "#73727e"
  accent: "#5a4fe3"
  accent-ink: "#4a3fd0"
  accent-soft: "#efedfd"
  ok: "#2f7a52"
  warn: "#94600f"
  bad: "#b03e33"
  dark-canvas: "#18181d"
  dark-surface-2: "#121216"
  dark-line: "#2a2a33"
  dark-text: "#ecebf3"
  dark-muted: "#9a99a8"
  dark-accent: "#8c84ff"
typography:
  micro:
    fontSize: "12px"
  meta:
    fontSize: "12px"
  body:
    fontSize: "13px"
    fontFamily: "-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"PingFang SC\",\"Hiragino Sans GB\",\"Microsoft YaHei\",\"Noto Sans SC\",\"Segoe UI\",sans-serif"
  item:
    fontSize: "14px"
  head:
    fontSize: "16px"
  page:
    fontSize: "20px"
  metric:
    fontSize: "24px"
rounded:
  tag: "4px"
  control: "6px"
  surface: "12px"
  pill: "999px"
spacing:
  action-gap: "8px"
  toolbar-gap: "12px"
  compact: "16px"
  inspector: "20px"
  workspace: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.accent-ink}"
  navigation-current:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
    height: "32px"
---

# Design System: 驭客 Steer — production workspace

## Overview

**Creative North Star: "Operate"**

The approved workspace carries neutral navigation, compact controls and flat separated regions into the production console. It retains the 驭客 name and vector S mark. Restrained violet identifies primary actions and keyboard focus; real operating state remains expressed through existing semantic status colors.

This record describes the production adaptation in `src/server/workspace-css.ts` and `workspace-js.ts`, appended to the legacy implementation in `assets.ts`. The server continues to render HTML without React or new runtime dependencies. `mock/DESIGN.md` records the standalone reference; its exact page layouts and fictional interactions are not production contracts. `docs/UI_DESIGN.md` retains workflow and truth rules.

**Key Characteristics:**
- Neutral navigation and compact system typography.
- Aligned account register with an on-demand inspector.
- Flat regions, explicit selection and visible keyboard focus.

## Colors

Violet primary action and focus tokens sit within neutral white/charcoal surfaces. Selected rows and navigation use a subdued neutral fill; ink and muted text distinguish reading levels. The `dark-*` entries are theme overrides, never extra accents to mix into light mode. The four `mark-*` tokens retain the approved logo colors. Existing gold, warning, error and verified-state tokens remain defined in `assets.ts` and preserve their business meanings.

**The Selection Rule.** Couple the selected account row with its matching inspector identity.

## Typography

Use the existing Chinese-capable system font stack. The seven roles in frontmatter map directly to `--st-fs-*`; shell headings use item, inspector headings use head, and metrics use tabular numerals. There is no loaded display font. At narrow widths editable form text uses head to remain readable; compact table metadata remains micro/meta.

## Layout

The production workspace has a 216px sidebar, header at least 56px high, independently scrolling content with 24px padding, and a bottom agent/data-mode status strip. The collapsed rail remains 60px and cookie-backed. From 901–1180px an expanded sidebar becomes 190px. At ≤900px navigation is menu-controlled; content uses 20px vertical and 16px horizontal padding, reducing to 16px at ≤540px.

Accounts use a register with 58px rows and an optional 344px inspector (310px from 901–1180px). No account is selected initially unless a valid account URL fragment requests one. At ≤900px the inspector fills the viewport, makes background regions inert and contains focus. Closing restores focus. Other production pages retain their business-specific structure; shared styling does not imply a wholesale copy of the mock layouts or its register-only scrolling model.

Conversations add a page-specific layer in `src/server/conversation-css.ts`: a 272px inbox (240px at 701–1100px), flexible history and a separate reply workbench below it. History and the pending-reply queue scroll independently; the workbench occupies at most 50% of the thread area. At ≤700px the list and selected thread become separate views with a back link, and the workbench limit is 48%. This layout inherits the shared palette, type and radius roles.

Grouped work registers may place one scope header above an inline customer/result register, separated by hairlines rather than nested cards. Put shared identity, time and aggregate context in that header; keep row-specific intent, source and next action aligned below it. At narrow widths stack the row regions while keeping source and action visible. Selection and result filters should remain addressable through native links and forms. The lead page's particular task-batch composition and scope rules live in `.impeccable/surfaces/src-server-pages-leads-ts.md` and `docs/UI_DESIGN.md`; this pattern does not prescribe task-first navigation for other pages.

## Elevation & Depth

Navigation, lists and account detail are flat at rest, divided by tonal fills and one-pixel rules. Toasts use `0 6px 24px #0002`, the mobile navigation uses `8px 0 28px #0002`, and existing modal cards use `0 16px 48px #0003`. The mobile account inspector itself has no shadow.

**The Flat Surface Rule.** Use rules and spacing for working lists and detail regions; reserve shells for actual objects, forms and overlays.

## Shapes

Use control and surface radius roles where the component needs a boundary. Continuous tables and account detail regions do not need rounded outer cards. Avatars remain circular; account rows use 28px avatars. Existing status geometry and local message-bubble shapes remain component-specific.

## Components

- **Buttons:** primary violet, bordered secondary and quiet variants use compact sizing; standard height is 32px and small is 30px, both 36px at ≤900px. Busy controls show a spinner and wait cursor. Disabled actions remain visibly unavailable. Press uses brightness feedback without translation.
- **Fields:** compact bordered controls, muted placeholders and readonly backgrounds. Invalid fields receive semantic error borders, associated inline error text and focus on the first invalid field; required whitespace-only text is rejected before dispatch.
- **Navigation:** grouped labels, small line icons, neutral selected fill and 32px rows. Existing routes, collapse cookie and theme cookie persist. Mobile menu state is exposed through `aria-expanded`.
- **Tabs:** neutral text and an ink underline identify selection; arrow/Home/End keys move focus among available controls.
- **Account register and inspector:** local search, state/type filters, visible-result counts and reset controls expose existing real accounts. Opening a row reveals existing profile, metrics, voice, login, capability and management actions. Filtering out a selected row closes the inspector. Escape closes account detail; mobile detail traps focus.
- **Conversation desk:** customer and account identity, local search and the human-needed filter organize the inbox. Neutral message bubbles carry recorded history; pending replies remain in a separate disclosure queue, with draft actions sticky at its bottom on desktop and mobile. Discarded drafts stay in an unsent-record disclosure in the workbench. Needs and appointments disclose on demand. Handoff links to the existing lead, and inbound registration is visually distinct from reply review. Pending, manual-send, retryable-failure and uncertain states use the existing semantic colors; the behavior and evidence rules live in `docs/UI_DESIGN.md`. Primary buttons use the shared accent in both themes; there are no component-level color overrides.
- **Automatic contact-result register:** automatic-mode conversations default to a flat captured-contact register using shared tokens and controls. Keep customer identity, actual phone/WeChat, current need, source task, sales handover and next action visible before opening a summary. Selection applies to captured contacts on the current page; the batch toolbar exposes sales assignment, acceptance, export and reopening. A quiet summary button expands evidence inline and links one step deeper to full records. At ≤700px rows stack into labelled fields, retaining source, next action, selection and summary access. The existing conversation desk remains available for explicit records and manual mode; this pattern adds no visual world or token family.
- **Inline grouped register:** one header carries shared scope, with the selected group's compact register directly beneath it. Short primary needs and provenance remain visible; full evidence and secondary filters use native disclosures. Keep aggregate membership counts distinct from current filtered/open results. A truly empty group offers a meaningful record or repair route; a filtered-empty group offers filter recovery.
- **Local view navigation:** text links may use `aria-current="page"` with semibold weight, the shared accent and a 2px underline offset by 8px to identify the current view. Keep this local treatment distinct from the sidebar's neutral selected fill. Do not rely on color alone.
- **Feedback and motion:** focus uses a 2px primary outline with 3px offset. Busy controls spin in .8s; existing workflow animation is tied to real running state. Reduced-motion disables animation and transitions. Data-table wrappers are keyboard-focusable horizontal-scroll regions.

## Do's and Don'ts

### Do:
- Do preserve the 驭客 name and vector logo.
- Do keep account selection, inspector identity and keyboard focus synchronized.
- Do use actual live data and preserve capability and review gates.

### Don't:
- Don't copy fictional mock accounts, metrics or successful action feedback into production.
- Don't treat every mock-specific layout as implemented in the server-rendered console.
- Don't replace existing business handlers or API payloads during visual work.


# PUBLIC LANDING — screenshot-led local review

## Overview

**Creative North Star: "Product clarity through real evidence"**

Status: deployed to yuke-ai.com after desktop/mobile review and explicit deployment approval. `docs/design-review/landing-screenshot-led-plan.md` is the current direction and supersedes earlier cinematic/video-first compositions. Ground truth is `src/server/pages/landing.ts`, `src/server/site-css.ts` and registered assets in `src/server/site-images.ts`.

This is a public marketing extension. Preserve the production workspace frontmatter, tokens, component rules and commitments above. The public surface uses an Attio-like light composition and Linear-like product layering while retaining the existing vector STEER wordmark, mark, Chinese product positioning, appointment action and login. The actual interface supports the story; the supplied video is always visible at full width directly beneath the hero copy, before the screenshot tour; never hide it in a disclosure.

**Key Characteristics:**
- Immediate positioning and appointment action above a large real workspace.
- White/lilac fields and a consistent pale-border screenshot shell.
- Actual draft, lead reason and responsible-account evidence, with complete-source links.

## Colors

Public source tokens are white canvas/surface (`--canvas: #fff`, `--surface: #fff`), tint (`#e9edf0`), divider (`#dce1e5`), strong divider (`#c5ced5`), ink (`#17202a`), secondary ink (`#4d5b66`), muted (`#62717c`), violet action (`#5a4fe3`) and deeper hover (`#493bc9`). The lead passage uses a faint lilac (`#faf9fe`); screenshot borders are pale lilac (`#e5e2ed`). The one hero halo is radial violet at (.065) opacity. The former midnight creative gallery and dark footer are superseded; the current footer is white. Existing trust and demo passages retain their source cool fills (`#e8edf0`, `#edf0f4`). Do not turn screenshot framing colors into semantic console states.

## Typography

Public headings retain the self-hosted Noto Sans SC weight-600 subset exposed as `Steer Display` (`steer-display.woff2`, OFL license alongside). Body retains the Chinese-capable `--st-font` system stack. Hero title is `clamp(38px,4.6vw,68px)` at line-height (1.25), tracking (-.03em); phones ≤760px use `clamp(30px,6.7vw,44px)`. Positioning is (20px), reducing to (17px); capability copy is (16px), reducing to (14px). Major evidence headings use `clamp(32px,3.8vw,56px)`. Body is (16px)/(1.75); feature prose (15px)/(1.95), controls/navigation (13–14px), source labels and AI disclosure (10–12px). These marketing sizes do not replace the app ramp.

## Layout

The public gutter is `clamp(20px,4vw,80px)`. Standard sections use (100px) vertical spacing, (120px) at ≥1600px and (64px) at ≤760px. Navigation is (92px), reducing to (76px); link navigation becomes a disclosure at ≤1100px. The centered hero begins at (142px), or (112px) on phones. Positioning and appointment action remain visible without waiting for an effect.

Desktop product proof is `min(90vw,1680px)`, with a (42px) top gap. Preserve the real workspace's complete (8:5) source, including sidebar and bottom execution/Rovi status row; do not blanket-crop it to (16:9). Complete captures are (3200×2000) and remain one click away. Phones use available width minus (32px), stack feature copy above evidence and retain complete-image links. At ≤760px the workspace intentionally uses a meaningful (600:270) queue crop with scaled/offset original pixels, while the complete (8:5) image remains linked. Full-source preservation applies to desktop; the phone composition makes the queue readable without reconstructing pixels.

Evidence follows the hero: actual G6 draft, lead table with source-linked reason magnification, then actual responsible-account/next-step correlation. Desktop draft shows image, title, body and review UI in a (1334:855) cut; phone detail uses a taller (375:795) crop. The lead table cut is (1334:456), preserving header and five whole rows; phones inspect a (1000px) wide scroll region with a visible hint. The (280:65) reason magnification uses the same screenshot pixels, with its original cell outlined. The accounts proof is a narrow (260:456) cut of responsible account and next step from that same real lead list, not an account overview or task-allocation screen. A separate real overview/allocation capture is missing. Every scaled source explicitly retains `height:auto`.

The supplied video remains a native `details` disclosure beneath the hero proof. When expanded it uses full available width at (16:9), with complete contained frames. It is no longer the primary hero.

## Elevation & Depth

All principal screenshot frames use one pale (1px) border, (12px) radius and soft offset shadow (`0 28px 80px rgba(34,26,70,.10)`). A very faint hero halo separates the real workspace from white; no fake browser chrome or fictional activity layers are added. Mobile menu retains `0 14px 40px #00152426`.

## Shapes

Use the shared (12px) screenshot shell consistently for workspace, draft, lead table, magnified reason and account correlation. The source-cell marker is a violet (1px) outline with (4px) corners. Public buttons/fields remain (3px), demo panel (4px), menu (6px). These are public-only choices; retain existing app radius roles.

## Components

- **Appointment action:** violet, minimum (44px), padding (12px 22px); hero minimum (52px), padding (14px 24px). Deeper fill slides on hover; press scale (.98). Violet focus outline is (2px) offset (5px). Hero and header appointment actions remain usable on phones.
- **Hero proof:** real anonymized workspace, leads and content captures, keyboard-accessible product tabs, and complete-source links. The proof makes one (800ms) arrival from perspective (1600px), translation (28px), rotateX (6deg), scale (.97) and opacity (.55) to completely flat final pixels. Reduced motion is static. No-JavaScript keeps all captures inline.
- **Draft proof:** actual G6 draft pixels and review controls. Keep “Rovi 准备图文，你来审核。” and the explicit AI-scene/unpublished disclosure plus vehicle-detail verification against actual cars and official materials. The previous separate official-reference/dark-gallery composition is superseded.
- **Source-linked reason:** the magnification identifies “首条线索 · 原因列（原图放大）”. “在原图中定位” centers the outlined original cell in the horizontal source region. Keyboard activation is immediate and focuses the inspection region; reduced motion is immediate. Native hash targets that same marker without JavaScript. No source pixels are reconstructed.
- **Account correlation:** show only the real responsible-account and next-step columns currently captured. Do not suggest the missing account overview/task-allocation asset has been supplied.
- **Rovi review presence:** existing `roviSvg('idle')` once beside draft-review copy, (64px), reducing to (48px) at ≤480px. First viewport entry plays one existing (3.8s) float/shadow cycle, then disconnects the observer; eyes remain still. Reduced motion, no JavaScript or unavailable observer remains static. No rotating task states or duplicate setup icon.
- **Expandable video:** retain supplied `主页video.mp4`, matching two-second poster, same-origin byte ranges, muted inline loop, explicit play/pause and supported full-screen button. Native controls appear in full-screen only. Pause offscreen and when tab-hidden; reduced motion stays on poster until explicit non-looping play. Native disclosure and static poster remain usable without JavaScript.
- **Form, FAQ and trust:** real appointment persistence and validation; privacy disclosure; human review, sources, work records and private deployment details. Preserve manual App private-message sending and unavailable automatic inbox collection. No guaranteed leads, sales, reach or account safety.

## Do's and Don'ts

### Do:
- Do preserve the existing vector identity and actual anonymized evidence.
- Do keep the complete hero workspace source and full-image links available.
- Do connect every magnification to its real original cell.
- Do retain review, privacy, AI-image and messaging capability limits.
- Keep the real-source evidence and reviewed responsive crops consistent with the deployed version.

### Don't:
- Don't apply marketing display, palette, scale or framing to console screens.
- Don't fabricate account-overview/task-allocation evidence or redraw source pixels.
- Don't invent performance figures, testimonials, private messages or live activity.
- Don't restore video-first or dark-gallery composition as the current review direction.

The existing `/tmp/steer-cinematic-detector.json` is one historical comparison against the app-only record, predating this screenshot-led review. Public font, type size, radius and palette differences are intentional within this route only. Superseded findings are not tokens. No detector rerun, browser check or deployment is claimed by this documentation pass.

### Connection notices

Account and service connection issues use the shared topbar disclosure: a neutral “连接待处理” control, one small amber dot, and a closed-by-default panel with concise reasons and direct recovery actions. Do not repeat setup or inbox warnings as full-width content banners. Deduplicate only the same account login issue; preserve independent service failures and transient inbox states. Mobile panels sit below the complete topbar and stay within the viewport.
