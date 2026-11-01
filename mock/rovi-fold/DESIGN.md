---
name: "Rovi · Fold — reference prototype"
description: "Artifact-scoped design record for ../rovi-fold.html"
colors:
  primary: "#6366f1"
  accent: "#a78bfa"
  ink: "#0f1029"
  muted: "#646b89"
  canvas: "#f8f9ff"
  paper: "#ffffff"
  line: "#ececfc"
typography:
  display:
    fontSize: "clamp(39px, 3.5vw, 54px)"
    fontWeight: 750
    lineHeight: 1.15
    letterSpacing: "-.035em"
  section:
    fontSize: "17px"
    fontWeight: 650
    lineHeight: "24px"
  body:
    fontSize: "14px"
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'PingFang SC', 'Microsoft YaHei', sans-serif"
  meta:
    fontSize: "12px"
  micro:
    fontSize: "11px"
rounded:
  panel: "15px"
  control: "10px"
spacing:
  board-gap: "14px"
  board-horizontal: "22px"
  panel-horizontal: "25px"
components:
  button-primary:
    backgroundColor: "linear-gradient(115deg, #7654fa, #6250e9)"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    padding: "10px 17px"
---

# Design System: Rovi · Fold

## Overview

**Creative North Star: "Fold"**

This record applies only to `mock/rovi-fold.html`, a standalone reconstruction of the user-supplied reference. It preserves the reference’s white and lavender specification board, crisp origami companion and embedded fictional Steer workflow. Existing console and shared mock design systems remain separate authorities.

**Key Characteristics:**
- Soft lavender paper with precise folded edges.
- Expressive dark face and luminous white eyes.
- Selectable motion states with explicit playback controls.

## Colors

Violet identifies interaction; lavender shades the paper folds; dark ink defines the face and text. Neutral white surfaces use thin lavender boundaries. Additional SVG gradient stops provide local lighting rather than new semantic roles.

## Typography

Chinese-capable system sans is used throughout, as in the supplied reference. Desktop display reaches 54px; section headings are 17px; demo body is 14px; labels use 11–12px. The responsive title becomes 42px below 600px. This artifact’s type treatment is not a new production typography rule.

## Layout

At desktop sizes a flexible board sits beside a 380px demo column. The board has 14px gaps, a two-part hero, seven-state strip, expressions/scale pair and timeline/palette pair. The demo column becomes 350px at 1380px and 328px from 1101–1220px. Below 1100px it moves below the board; below 600px content stacks. Exploded SVG uses an expanded `-20 0 350 280` viewBox to keep its wings inside the panel.

## Elevation & Depth

Panels use borders and pale tonal surfaces. Depth belongs primarily to the character’s gradient folds, dark face rim, eye glow and soft ground shadow. The SVG paper filter uses a 6-unit vertical offset, 5-unit blur and 0.14 opacity.

## Shapes

Panels use 15px corners; primary controls use 10px corners. Four logical parts make the character: left wing, right wing, body and face. Body back/front layers share the same transform. Curved front-fold and face contours avoid protruding facets.

## Components

State and expression buttons expose selection with `aria-pressed`; the selected state updates the hero and assistant. Four-part explosion toggles to assembled geometry. Timeline supports five manual frames and playback; choosing a state interrupts it. Primary demo actions update local task progress and chat only, with fictional-data disclosure. Messages use text content, and repeated actions cancel the previous timer.

Idle floats in 3.8s, thinking takes 2.4s, execution cycles in .46s, success in 2.6s, alert in 2.1s, waiting in 3.3s and sleeping in 4.5s. Reduced-motion removes loops while preserving expressive poses. Offscreen and hidden-page animations pause. Focus uses a 2px violet outline with 4px offset.

## Do's and Don'ts

- Do use the supplied image as visual authority for this artifact.
- Do retain the fictional-data label and local-only interactions.
- Do preserve manual playback and reduced-motion behavior.
- Don't infer exact original motion timing from a still image.
- Don't apply this specification board’s palette or fictional data to production without a separate integration request.

Verification: final independent review scored the mascot-contour and 1280px clipping corrections resolved (SHIP). Captures cover 1536px, 1280px and 390px viewports. Reduced-motion rules were inspected; the OS preference was not emulated. Minor contour and lighting differences remain reconstruction limitations. Screenshot PNGs in `../rovi-review/` are local browser evidence, not runtime assets.
