---
version: 1
slug: "conversations"
primary_target: "src/server/pages/conversations.ts"
related_targets: ["src/server/conversation-css.ts", "src/server/conversation-js.ts", "src/server/pages/reply-state.ts"]
---
# Conversation desk
Mode: Operate. Production page redesign, authorized 2026-10-27. Preserve business routes, guards, account ownership and notification tabs. Inherit the approved neutral workspace and brand. User confirmed the proposed queue/history/reply relationship and requested populated, empty, handoff and failed states; code-led execution, no new identity tournament.

## Direction contract
THESIS: Work through customer conversations, with history separated from work still awaiting a decision. A draft is never a delivered bubble.
OWN-WORLD: Existing neutral canvas, subtle list ground, violet primary action; precise system typography, single rules, no nested card scaffolding.
STORY: Find the conversation requiring attention, read the customer's words, inspect relevant context, review the reply and see its actual outcome. Registering incoming words is visibly distinct from sending a reply.
FIRST VIEWPORT: 272px inbox (240px at 701–1100px) with search, count and human filter; flexible thread with identity and collapsible context at top, chronological messages in the middle, reply workbench anchored below. At ≤700px the list and open thread become separate views with a back link. Empty inbox offers incoming registration and the lead list at a readable scale. Handoff explains why and provides an actual lead link; no takeover API exists. Failed and uncertain sends occupy the reply workbench with recovery based on their actual evidence.
FORM: Established workspace, user-pinned conversation task and mature-product convention. No seed: narrow pinned scope, no palette/identity replacement. Signature: a pending reply lives in a separate work area and only enters history after real confirmation.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Behavior contract

- Pending drafts live outside history. Discarded outbound drafts remain in the workbench's 已停止使用的草稿 disclosure, labelled 未发送. Only provider-confirmed or human-recorded sends enter outbound history; audit evidence describes pending state without proving delivery.
- Inbound registration passes through the existing store rules and may automatically reply when eligible. Its label and helper copy make this consequence explicit.
- Approval can return a draft, including an approved reply awaiting manual sending. The page reloads the actual outcome instead of equating HTTP success with delivery.
- A known retryable failure may offer retry. Unknown outcomes never auto-retry; stored uncertainty reads 回复内容 · 待确认 / 发送结果待确认 and removes the send action, while uncertain request results disable sending until records and Xiaohongshu are checked.
- Manual-send registration confirms the already-persisted original text. Unsaved edits cannot be marked sent; approval is not a save-only action.
- Handoff exposes the reason and existing lead link. Ownership, suppression, review guards, routes and notification actions stay authoritative.
- Draft actions stick to the bottom within the scrolling reply queue on desktop and mobile. Dark-mode conversation primary buttons use local `#625fd2` / hover `#6764d6` overrides with white text; the shared palette is unchanged.
