---
name: "驭客 Steer — Mock workspaces"
description: "Approved accounts tokens and their cascade across all eight standalone mocks"
colors:
  bg: "#fff"
  rail: "#f7f7f8"
  hover: "#f0f0f2"
  selected: "#ededf2"
  ink: "#252529"
  muted: "#686872"
  line: "#e9e9ed"
  border: "#dcdce2"
  primary: "#5d5bd6"
  primary-hover: "#504ec3"
  warn: "#866124"
  warn-bg: "#fbf6eb"
  st-mark-a: "#8885df"
  st-mark-b: "#6a65ce"
  st-mark-fold: "#4f4aa5"
  st-mark-end: "#39367f"
  dark-bg: "#19191c"
  dark-rail: "#141416"
  dark-hover: "#232326"
  dark-selected: "#292830"
  dark-ink: "#ededef"
  dark-muted: "#9b9ba5"
  dark-line: "#29292f"
  dark-border: "#3a3a43"
  dark-primary: "#7774e8"
  dark-primary-hover: "#8986f1"
  dark-warn: "#d2b77e"
  dark-warn-bg: "#302b21"
typography:
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "13px"
    lineHeight: 1.5
  title:
    fontSize: "14px"
    fontWeight: 600
  inspector-title:
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.5
  label:
    fontSize: "12px"
    fontWeight: 500
  metadata:
    fontSize: "10px"
rounded:
  control: "5px"
  tag: "4px"
  toast: "7px"
  avatar: "50%"
spacing:
  action-gap: "8px"
  tool-gap: "12px"
  compact: "16px"
  inspector: "20px"
  workspace: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "white"
    rounded: "{rounded.control}"
    padding: "0 10px"
    height: "30px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "30px"
  navigation-current:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "32px"
  tag:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.muted}"
    rounded: "{rounded.tag}"
    padding: "2px 6px"
---

# Design System: 驭客 Steer — Mock workspaces

## Overview

**Creative North Star: "Operate"**

An operational workspace for comparing account state and acting on one account at a time. Neutral navigation, compact controls and a continuous register establish the hierarchy; the inspector appears only when requested.

Scope: all eight `mock/*.html` pages. This is an implementation-derived record, grounded in `PRODUCT.md`; it is not the root or production design system. The approved `mock/accounts.html` remains the independently implemented inline reference. The seven destination pages embed `mock/ui/workspace.css` through `python3 mock/ui/sync.py`, which skips accounts. The older `controls.css` and `controls.js` are no longer embedded. The user requested a break from the earlier card/template feel; [Linear's UI redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) and [Cursor 3](https://cursor.com/blog/cursor-3) are directional references, not copied component specifications.

**Key Characteristics:**

- Integrated neutral navigation
- Compact toolbar and dense register
- On-demand account inspector
- Preserved logo and fictional account avatars

## Colors

A neutral white/charcoal workspace with restrained violet for the primary action and focus. `primary` and `primary-hover` govern actions; `bg`, `rail`, `hover` and `selected` distinguish surfaces and interaction states. `ink` carries identity, `muted` carries supporting information, and `line`/`border` separate regions and controls. Warm `warn` marks unchecked detail state. Logo-specific `st-mark-*` colors preserve the existing mark.

The `dark-*` tokens are the actual `[data-theme=dark]` overrides of the corresponding light token; they are not a second palette to mix into light mode. Logo tokens do not change with theme. The existing fixed red removal text and logo gold stops are local accents, not general action colors.

## Typography

The system UI stack supports Chinese labels without loading a display font. Small size and weight differences carry hierarchy: the page title is compact, account names are medium-weight, and metadata recedes. Inspector headings are slightly larger; metrics use tabular numerals. At phone width account names are 11px and inspector titles are 18px. There is no hero/display type treatment.

## Layout

All pages use the approved accounts palette, system typography, neutral navigation, compact actions and flat separated regions. Page structure remains task-specific: overview keeps its main/side split; leads opens an inspector on demand (at ≤900px it replaces the list); conversations keeps a customer list and thread; content keeps a weekly schedule; vehicles keeps an image grid; intel keeps tables; settings keeps local navigation and forms. Responsive destinations stack or adapt these regions without replacing them with the accounts register.

The following register and modal details describe the accounts reference specifically.

The full-height workspace uses a 216px navigation column and flexible main area. The header is 56px tall, view toolbar 52px, list-context band 44px, table header 34px and account rows 58px. The register owns scrolling. No detail is selected on load. Selecting a row opens a 344px inspector, separated by a single vertical rule.

At ≤1200px navigation becomes 190px and the inspector 310px; the owner column disappears while details are open. At ≤900px the inspector becomes a modal dialog, 360px wide, and the owner column is hidden. Background regions become inert; focus is contained, Escape closes, and closing restores focus. At ≤640px navigation is toggled, the inspector occupies the full viewport, rows become 64px and controls gain height. The mobile navigation overlay remains separate from the detail dialog.

## Elevation & Depth

Resting navigation, register and inspector are flat. Tonal fills and one-pixel rules define regions. Shadows are limited to the tablet inspector (`-8px 0 24px #0001`), mobile navigation (`8px 0 30px #0002`) and toast (`0 6px 24px #0002`). The phone inspector has no shadow.

## Shapes

Compact controls and navigation use modest corners; account avatars are circular, cropped and lightly outlined. Tags are small muted rectangles. The table and inspector are continuous planar regions, without floating card borders or nested rounded shells.

## Components

- **Buttons:** compact bordered secondary, violet primary and muted quiet variants. Hover changes fill; visible focus uses a 2px primary outline with 2px offset. Disabled checks are dimmed and show busy feedback.
- **Search and filters:** inline search with a keyboard hint, bordered native role select, and understated text tabs with an ink underline for the selected state. Cmd/Ctrl+K focuses search.
- **Navigation:** grouped text links with small line icons; active state uses a neutral selected fill. Keep the existing 驭客 logo and name.
- **Account register:** aligned identity, state, owner and count columns. Circular avatars are 28px in rows and 36px in the inspector. Row hover and selection are tonal; account-name buttons support keyboard access and arrow-key movement. Dashed status dots mean unchecked; filled dots mark paused.
- **Inspector:** identity and next action first, then a three-column metric grid, positioning, model tags and disclosures for profile/capabilities and voice. Removal has an inline confirmation. Creation reuses the inspector region.
- **Feedback:** simulated checks retain unchecked status and explain the offline result. Add, pause and remove modify only the current in-memory demo. Avatars are fictional generated images; fallback identity uses a neutral person icon.

Background transitions last 120ms. Busy checks rotate their icon over 1s; reduced-motion disables transitions and animations.

## Do's and Don'ts

- Do preserve the 驭客 name, logo geometry and account identity imagery.
- Do retain explicit unknown, unchecked and mock states.
- Do keep account state and actions readable in both themes.
- Do expose secondary profile, capability and voice detail on demand.
- Don't reintroduce repeated account cards, KPI hero tiles or oversized page headings on this surface.
- Don't present fictional avatars or simulated checks as verified account data.
- Do maintain the approved tokens across all eight mocks, preserving each page's task-specific structure.
- Don't propagate mock changes into production without a separate request.
- Don't place the internal Operate direction contract in browser HTML.

## Shared interaction states

All eight mocks embed `ui/states.css` and `ui/states.js` after their layout code. Preserve existing layouts. Controls use 32px height (36px mobile), 5px radius, 2px primary focus outlines, semantic destructive/error color, disabled and busy feedback. Mobile form fields use 16px text. Forms show linked inline validation, reject whitespace-only required values, and preserve entries. View groups support directional keys; rerendered or dismissed actions restore focus to a surviving control. Native account dialogs retain their existing focus containment. Local synchronous saves finish immediately; only existing simulated detection uses a loading state.
