---
name: "驭客 Steer — production workspace"
description: "Approved neutral workspace mapped onto the existing server-rendered console"
colors:
  canvas: "#fff"
  surface: "#fff"
  surface-2: "#f7f7f8"
  sunken: "#ededf2"
  line: "#e9e9ed"
  line-strong: "#dcdce2"
  text: "#252529"
  text-2: "#54545e"
  muted: "#686872"
  primary-bg: "#5d5bd6"
  primary-fg: "#fff"
  primary-hover: "#504ec3"
  mark-a: "#8885df"
  mark-b: "#6a65ce"
  mark-fold: "#4f4aa5"
  mark-end: "#39367f"
  hover: "#f0f0f2"
  selected: "#ededf2"
  dark-canvas: "#19191c"
  dark-surface: "#19191c"
  dark-surface-2: "#141416"
  dark-sunken: "#292830"
  dark-line: "#29292f"
  dark-line-strong: "#3a3a43"
  dark-text: "#ededef"
  dark-text-2: "#c4c4ce"
  dark-muted: "#9b9ba5"
  dark-primary-bg: "#7774e8"
  dark-primary-hover: "#8986f1"
  dark-hover: "#232326"
  dark-selected: "#292830"
typography:
  micro:
    fontSize: "11px"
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
    fontSize: "22px"
  metric:
    fontSize: "24px"
rounded:
  control: "5px"
  surface: "10px"
  pill: "999px"
spacing:
  action-gap: "8px"
  toolbar-gap: "12px"
  compact: "16px"
  inspector: "20px"
  workspace: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary-bg}"
    textColor: "{colors.primary-fg}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  navigation-current:
    backgroundColor: "{colors.selected}"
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
- **Conversation desk:** customer and account identity, local search and the human-needed filter organize the inbox. Neutral message bubbles carry recorded history; pending replies remain in a separate disclosure queue, with draft actions sticky at its bottom on desktop and mobile. Discarded drafts stay in an unsent-record disclosure in the workbench. Needs and appointments disclose on demand. Handoff links to the existing lead, and inbound registration is visually distinct from reply review. Pending, manual-send, retryable-failure and uncertain states use the existing semantic colors; the behavior and evidence rules live in `docs/UI_DESIGN.md`. Dark-mode `.cv .btn-primary` alone uses `#625fd2` at rest and `#6764d6` on hover, with white text (calculated contrast 5.14:1 and 4.80:1). These are component overrides in `conversation-css.ts`, not replacements for the shared palette tokens.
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
