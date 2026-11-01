# Rovi · Fold reference reconstruction

Source: the user-supplied 1536 × 1024 reference image, 2026-11-01.
Scope: an independent, offline HTML motion prototype under `mock/`; no backend calls.

## Direction contract

THESIS: Reconstruct the supplied character specification board and its embedded Steer demo. The screenshot is the visual authority.

OWN-WORLD: White and very pale lavender surfaces, #6366F1 violet, #A78BFA folds, #0F1029 ink, thin lavender outlines and Chinese system typography. Four independently transformable SVG parts form a crisp, shaded origami companion.

STORY: Inspect the character, choose seven motion states and seven expressions, explore its four parts, scrub the motion example, and try a clearly labeled fictional assistant workflow.

FIRST VIEWPORT: At 1536 × 1024, a 75% specification board sits beside a 25% application demo. The board contains a two-part hero, seven-state strip, expressions and scale pair, then timeline and palette pair. Smaller screens reflow the same content.

FORM: Code-led, pinned reference; no direction seed or concept alternatives are necessary. The focal interaction is a four-part folding character whose pose and face track the selected state.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Implementation plan

- [x] Create `mock/rovi-fold.html` with reusable SVG geometry, the complete reference layout, and responsive styles.
- [x] Implement idle, thinking, working, success, alert, waiting and sleeping poses; expressions; explosion toggle; pause; timeline playback and scrubbing.
- [x] Connect the fictional demo navigation, task progress, assistant input and dismissible completion notice using local state only.
- [x] Verify desktop and phone layout, keyboard controls, interrupted actions, reduced-motion rules, browser errors and offline behavior.
- [x] Add the page to `mock/README.md`; document the artifact-specific system under `mock/rovi-fold/`.

## Motion thesis

Focal moment: Paper wings pivot about their inner creases while the body floats and the face changes expression.
Continuity: State selection updates the hero and assistant avatar together; the exploded view separates the same four parts.
Feedback: Selected states and expressions stay visibly selected; demo actions show honest local progress and an actionable reply.
Budget: CSS transform/opacity loops, no external assets or animation libraries. Offscreen and hidden animations stop; reduced-motion presents stable expressive poses.

## Verification, 2026-11-01

- Browser: all seven state selectors update the hero; expression selection synchronizes the hero and assistant; Enter toggles the exploded view.
- Motion: global pause changes computed animation-play-state to paused; selecting another state cancels timeline playback; clicking a frame sets the matching hero pose.
- Local workflow: task completion updates progress to 500/500, 20/20 and 200/200; rapid action changes cancel the prior timer; chat displays markup as text; navigation changes visible content; completion notice dismisses.
- Responsive captures: `rovi-review/desktop.png` (1536px viewport), `user-1280.png`, and `mobile.png` (390px viewport). Browser screenshots exclude the 6px scrollbar. At 1280px the exploded right wing ends at x887 inside the panel edge at x908. At 390px document width is 384px: no horizontal overflow.
- Static checks: JavaScript syntax passes `node --check`; all 59 HTML IDs are unique; inline SVG symbols resolve; there are no external assets or backend calls. Browser warning/error log is empty. `git diff --check -- mock` passes.
- Reduced-motion media rule, offscreen observer, and hidden-page pause are present. Actual OS reduced-motion preference was not emulated.
- Independent review requested fixes to the mascot contours and 1280px diagram clipping. Both were scored resolved in the final **SHIP** verdict. Remaining contour and lighting differences are reconstruction limitations; animation timing is inferred from a still image.

## Evidence provenance

The three PNGs in `mock/rovi-review/` are browser captures of this locally authored prototype, created during verification. They are review evidence, not runtime assets. All artwork used by the page is authored inline SVG geometry; the supplied reference image is not embedded or fetched.
