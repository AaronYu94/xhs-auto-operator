# Steer public site — three-skill redesign

Copy diagnosis: B. The current page already uses the store operator’s questions and everyday vocabulary. Preserve that voice; replace repetitive slogans with concrete examples and evidence. Primary action: book a product demo. No invented performance claims.

## Visual plan

Palette: paper #ffffff, ink #201f27, soft canvas #f1f0f6, violet #5a4fe3, secondary ink #666371. Typography: existing Chinese-capable PingFang/system family for continuity; custom STEER vector wordmark; headlines use deliberate size and line breaks, no isolated colored keyword.

Concept: a real product walkthrough. The opening pairs the store’s daily questions with a clear explanation, then gives the whole viewport to an interactive product viewer. Visitors can inspect the workspace, leads and illustrated content draft. A real generated G6 scene introduces the content story; the original Rovi remains a contextual assistant. Use full-width surfaces with practical content gutters, rather than a narrow centered card grid. Keep one memorable product canvas; support it with quiet reading sections.

    Brand / navigation                         Login / Book demo
    Large business headline | concrete explanation + CTA
    Workspace / Leads / Illustrated draft (real product viewer)
    Full-width high-resolution screen, current feature caption
    Evidence: customer intent | vehicle references → image/text draft
    Arrange → review: compact explanation, approval boundary
    FAQ + real demo form

Review against brief: no mascot hero, no posing controls, no unverifiable KPI section, no identical feature-card grid, no screenshot skew or scaling blur. Preserve current business APIs and production data.

## Design engineering review

| Before | After | Why |
| --- | --- | --- |
| One cropped 1280px screen enlarged in a side column | Actual 2x rendered captures in a full-width viewer, with full-size links | Product evidence should be sharp and inspectable |
| Dark process strip with automatic progress | User-triggered product walkthrough with 180–220ms transitions | Motion explains the visitor’s selection, rather than mimicking live work |
| Hover effects on every device | Fine-pointer hover and immediate keyboard response | Avoid sticky touch states and delayed keyboard navigation |
| No button press feedback | Subtle 0.98 press response | Clear feedback without distracting motion |

## Motion plan

One short product-canvas entrance. Product-view selections crossfade with a small 4px displacement; keyboard selection and reduced motion switch immediately. No ongoing autoplay or fake task statuses. All three screens and the demo form remain usable without JavaScript.

## Image plan

Recapture from a private anonymized production snapshot with external execution disabled. Render at twice the CSS pixel dimensions, verify real pixel dimensions and text clarity, encode high-quality WebP, and provide explicit dimensions and enlargement. Keep original source data untouched.

## Locked copy decisions

| Unit | Candidates considered | Locked choice and reason |
| --- | --- | --- |
| Hero | 客户在哪？今天发什么？ / 帮门店找到购车意向，准备车型图文 / 小红书运营，从今天这件事开始 | Keep the existing customer questions; they preserve the approved conversational voice and name two concrete daily concerns |
| Supporting line | Specific public-content research and vehicle references / generic AI assistance / generic time saving | Explain public notes and comments plus store vehicle references; these are verifiable differentiators from a general writing tool |
| Primary action | 预约产品演示 / 看看怎么用 / 拿任务试一遍 | Book a product demo; it describes the real destination without implying an open trial |
| Product proof | Product-feature grid / changing mascot states / actual screens | Real workspace, lead inbox and illustrated draft, with high-resolution original links |
| Content story | Generic generation claims / an actual G6 draft | Show the actual generated car image with its AI disclosure, alongside the store-reference explanation |
| Approval | Generic safety slogans / concrete review behavior | Describe seeing and editing the draft before confirming external sends; keep capability checks and FAQ limits explicit |

## Capture provenance

The private IAB renderer did not reliably match capture pixels to its emulated viewport at 2x. Final production assets were captured through Chrome at a 3200×2000 viewport, with capture-only CSS zoom 2 on a private proxy. The underlying layout is 1600×1000 CSS pixels, rendering text and vectors at 2x. All UI controls and data are the real application; the proxy only injects render scale and disables caching. No enlarged old screenshot was used.

Source is an offline anonymized production snapshot with external execution disabled. Account identities, customer names, avatars, original messages, source titles and contacts are removed before rendering. Source titles and contact data never appear in public assets. Snapshot figures are not performance guarantees. Each 2x screenshot is stored with lossless WebP encoding, with a 1600×1000 responsive fallback; originals are 3200×2000. The separate G6 image is an actual previously generated draft asset with AI labeling.

## Final review

Desktop 1280px and mobile 390px inspected together, followed by one concentrated correction: stable product-summary height during tab changes and position-independent image disclosure copy. Chrome-based source screenshots verified at 3200×2000. The three lossless 2x assets are approximately 400KB / 551KB / 960KB, loaded responsively; alternate panels are lazy loaded.

Verified mouse selection, keyboard ArrowLeft selection and focus, contextual feature links, single visible panel, mobile menu opening and automatic close, loaded G6 image, and invalid demo-form focus. No horizontal overflow or browser console errors. Typecheck, script parsing and all 10 focused public-site/end-to-end tests passed. Product proof uses real anonymized captures, not invented outcome figures.

## Release verification

Deployed to https://yuke-ai.com/welcome#main with image version `84d31b4e00`. The service is active and `/readyz` returned 200. Backup: `/opt/xhs-operator/landing-three-skills-backup-20261102-023743.tgz`. Deployment replaced only landing runtime files and assets; no database migrations or business changes.

Live browser verification confirmed all three product views and the G6 image load. The downloaded public workspace original is 3200×2000 and its SHA-256 matches the release asset. Reduced-motion, keyboard transitions and image-error recovery also passed isolated behavior checks. Private capture processes were stopped after verification.

## Secondary-copy audit

Point edit (copywriting diagnosis C): preserve the visual system and primary narrative. Keep the existing palette, type and left-aligned product canvas. Remove text that repeats navigation, a visible screen or another sentence; retain domain context, form labels, accessibility names, privacy and AI disclosures.

Removed hero eyebrow and approval aside, all three screenshot heading/description pairs, repeated capture labels (one shared privacy note remains), task-example label, duplicated image caption, process subtitle and assistant sign-off, trust badges, FAQ subtitle and footer tagline. Rovi now appears beside the actual execution step. Deleted obsolete CSS and the fixed summary heights so no empty placeholder remains.

Audit validation: typecheck and all 10 focused/public-site e2e tests pass. Desktop full-page and 390px mobile checked; no horizontal overflow, real scene image loads, pointer and keyboard tabs work. Released only landing.ts and site-css.ts after confirming no active tasks. Backup: `/opt/xhs-operator/landing-copy-trim-backup-20261102-024442.tgz`. Live browser confirms the trimmed page.
