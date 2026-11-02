# 小周 (salesperson, phone-first) review

Method: own browser tab (tab-4), 375x812 mobile preset first, then 1280x800; light and dark (`st_theme` cookie, reset to light). Measurements via `getBoundingClientRect` / computed styles. One two-click button (我已在小红书发送) armed once and left to reset; nothing submitted.

## Top 5 (the things that most make this feel undesigned to me)
1. **On my phone, 返回会话 goes nowhere.** It links to `/conversations` with no filter; the server then defaults to 待你审核 and re-opens the first waiting person (`conversations.ts` ~L478-487), so I land on the same thread. I can never see the 待你审核 list on a phone. The only way to a list is typing `?filter=all`.
2. **I can't read the whole draft I'm approving.** The draft textarea is 108px tall with 224px of text (143 chars) on 375px, and it scrolls internally while ~150px of empty page sits below the card. At 1280 it is still clipped (110 vs 122px). I'd approve a message whose ending (an odd sign-off: 「李姐说真话」/「小王帮你盘」) I never saw.
3. **The buttons I use 30 times a day are too small, and they jump.** 不发了 / 我已在小红书发送 / 通过并复制 are 32px tall with 12px text on phone. Arming 我已在小红书发送 widens it to 「确认已由「李姐聊宝马」发出？再点一次」, which wraps the row into three lines and pushes 通过并复制 down ~80px, right under my thumb's next tap.
4. **The same state has four names.** One draft is 私信待审核 (list pill), 私信待发 (thread header pill), Rovi 起草 · 待审核 (draft tag) and 私信审核 (工作台 / Rovi panel), and the tab is 待你审核. On a lead: 被拦下了 / 私信被拦截 / 已拦截 / 私信被拦下. Another lead says 私信待发 while its only draft is 已取消 and 下一步 says 生成个性化私信.
5. **The lead page leaks system text and is 3.6 screens long.** Lead `lead_0mu8jw8ha02971d2a22` shows 「platform_rules: 与本账号近期私信高度相似（相似度0.8963）」 twice. The page is 2898px on phone, 到店预约 sits at 1859px, and there is no phone/WeChat field to call from.

## Findings

### 对话: thread (opens on 待你审核)
- [P0] Back loops to the same thread: 375/light+dark. `a.im-back` href=`/conversations?dealer=…` → filter defaults to `review` → `open = reviewList[0]`. The list `.im-list` is `display:none` under `.im.has-open`. I can't pick a different customer or see how many are left. Fix: point 返回会话 at `?filter=review&list=1` (or any flag that suppresses auto-open), and only auto-open on desktop where the list stays visible. Evidence: tapped 返回会话, URL and screen unchanged.
- [P0] Draft clipped in a fixed textarea: 375: 309x108 visible vs scrollHeight 224. 1280: 692x110 vs 122. Fix: auto-grow the textarea to its content (it's ≤ ~200 chars) or show it as read-only text with an 编辑 toggle. The page has room (docH 812, card ends ~690).
- [P1] Action row under thumb size: 32px tall, 12px font (`.cv-draft-actions .btn{font-size:var(--st-fs-micro)}`, conversation-css.ts L92), against the 44px the mobile rule already gives `.im-back`. Make them 44px on ≤900px. Put 通过并复制 full-width at the bottom and the other two as a secondary row.
- [P1] Armed state reflows the row. Armed label is 37 chars, so the buttons stack and the primary moves from y=571 to ~650. The armed look is only a ✓ + text, with no color change. Fix: keep the label short (「再点一次确认」) and put the account name in a line under the row. Give the armed state the warn color and a fixed width.
- [P1] Order doesn't match my flow. Left-to-right is 不发了 · 我已在小红书发送 · 通过并复制, but the real order is approve-and-copy → paste in XHS → 我已发送. 我已在小红书发送 is offered before I've copied anything. Fix: show 我已在小红书发送 as the primary only after 通过并复制 (state change), and keep 不发了 as a quiet text link.
- [P1] No progress in the review queue. Nothing says "1 / 3" or names the next customer, although the page computes `data-next`. On phone this is my only clue that more are waiting (the list is hidden). Fix: 「第 1 / 3 条 · 下一位：精打细算的橙子」 in the thread head.
- [P1] Thread head metadata is tiny and wraps: 「联系账号：李姐聊宝马 · 43 天前更新」 is 12px and breaks mid-phrase into 2 lines at 375. 返回会话 is 12px muted text on a 44px row. Fix: 返回会话 as a chevron icon + 14px. Drop 联系账号 from the head (it's already in 由「李姐聊宝马」发送).
- [P2] 登记客户新消息 disclosure has a ✓ icon that reads as "done", and its chevron does not rotate when open (computed `transform: none`). When open, its submit button (36px, 12px, left-aligned) lands at y=840, below the fold, inside an inner `main` scroller (756/869). Fix: use a 💬/+ icon and a rotating chevron, and make the submit full-width 44px.
- [P2] Draft font 15-16px vs button 12px vs meta 12px. Three sizes in one 300px card with no 14px middle. 工作台 uses 20/13/12 consistently.

### 对话: list (?filter=all, ?filter=needs_human)
- [P1] List doesn't fill its card: 375: `.im` 343px wide, `.im-list` 301px, leaving a 41px dead strip on the right of every row and the footer rule. Several rule layers fight here (assets.ts L415-483, conversation-css.ts L92, shadcn-console-css.ts L30-37, workspace-css.ts L37). Fix: one mobile rule `.cv .im-list{width:100%}`, and collapse the four override files for this component.
- [P1] Filter segment looks broken. 全部 is drawn as a raised white chip while 待你审核/需要人工 are flat text. At 1280 the list column is 272px, so 全部 wraps to a second line (y=290 vs 250). Fix: equal-width 3-up segmented control, or shorter labels (待审 3 · 人工 0 · 全部).
- [P1] Header 「消息 3」 stays 3 on 需要人工 (0 shown). Page title is 对话, list header 消息, browser title 「消息 评论和@」. Pick one word: 对话.
- [P2] Footer link 登记客户消息 is 19px tall and 12px, beside a + icon (44px) that does the same thing. Remove one.
- [P2] needs_human empty state is plain text with no Rovi, while the card keeps a fixed height with ~200px blank. CLAUDE.md says `emptyState` includes Rovi. Use it, and shrink the card to content.
- [P2] List rows are 98px for 3 lines. Good, but the status pill 「• 私信待审核」 is 12px violet and is the only state cue. 需要人工 and 等回复 should have distinct colors (warn / muted) so I can scan.

### 对话: notification tabs (评论和@ / 赞和收藏 / 新增关注)
- [P1] Different page skeleton from 私信. There's no bordered card. The heading 「评论和@ 0 条」 sits on the page with a big violet 同步消息 primary. The empty text 「点右上角「同步消息」去小红书读一次」 is 12px and the 同步消息 button is right next to it. Tabs carry no unread counts, so I can't tell where new comments are without tapping each one.
- [P2] `?view=comments` silently shows the 私信 thread. The real param is `mentions`. Harmless, but any old link lands on the wrong tab.
- [P2] Tab row 36px tall (<44) and the four tabs sit in a grey band with no gutter on the left (私信 at x=19).

### Lead detail (/leads/lead_0mu8jw8ha02971d2a22, /leads/lead_0mu8jw8hmcfbc980973)
- [P0] Internal leak: 「下一步：私信被拦截：platform_rules: …（相似度0.8963）」 and 「已拦截，请勿发送：platform_rules: …」. Both are raw guard codes plus a 4-decimal score. This violates the no-internals rule and `no-internals.test.ts` evidently doesn't cover this guard reason. Fix: humanize to 「和最近发过的私信太像，换个说法再发」.
- [P0] Contradictory status on lead `…mcfbc980973`: the header pill says 私信待发, the only draft is 已取消, and 下一步 says 生成个性化私信. The draft card's line reads 「· 09/19 23:37」 with a leading dot (account name missing).
- [P1] Too long for a pre-call lookup: 2898px on 375 (3.6 screens). Order is 私信 → 发送前检查 → 原话 → 对话 → 到店预约 (y=1859) → 意向评分 → 账号分配 (6 account names listed) → 线索操作. There's no phone/WeChat/preferred-time field and no `tel:` link. Before calling I need name, car, what they asked, last message, and appointment, in one screen. Fix: a sticky summary block at the top (车型 · 原话 · 最后一条消息 · 预约), with 账号分配 / 判断记录 / 发送前检查 collapsed at the bottom.
- [P1] Nav buttons wrap: 返回线索列表 / 上一条 / 下一条 / 打开对话 take two rows (36px each) before any content. On phone make 返回 an icon, and put 上一条/下一条 as arrows in the topbar.
- [P1] Collapsed cards still draw their header rule and padding: 「Rovi 的意向评分」 and 「查看跟进记录」 are ~120px cards with nothing in them but a disclosure. The disclosures are native black ▶ triangles here but custom chevrons on 对话.
- [P1] Wording differs from 对话 for the same action: 「录入客户在小红书中的回复」 here vs 「登记客户新消息」 in 对话. Duplicated rows: 「引用门店数据：优惠7万…」 and 「引用门店事实：优惠7万…」. 「当前发送能力尚未确认」 is jargon to me.
- [P2] 线索操作 inputs are 44px but buttons 36px beside them. The 勿扰 placeholder 「勿扰原因，如：用户要求」 is clipped at 213px. 登记成交 is the violet primary, the same weight as 生成私信草稿.
- [P2] Draft sign-off mismatch: the body says 「销售顾问王磊」 but ends 「小王帮你盘」 (account tagline appended), and the 对话 draft says 李娜 … 「李姐说真话」. Customers will notice.

### 线索 list (phone)
- [P1] Filters eat the first screen. The filter card (search, 分层 select, 地区, 筛选, 清除, 显示已流失, 更多筛选) runs to y≈247 and the first lead row starts at y=434 of 812. Fix: one search field + a 筛选 button that opens a sheet.
- [P1] Row content cut: the score column is 40px wide so 「优先跟进」 wraps to 「优先跟/进」. Quote and meta are ellipsized at 218px (meta scrollWidth up to 422). Why / origin / owner columns are 0px wide (hidden), and 「私信被拦下」 shows in red with no reason. 查看跟进 link is 23px tall. Every row repeats a 模拟数据 tag (the topbar already says 演示数据).
- [P2] Two 「?」 side by side in the head (线索收件箱 ? and ? 这些状态代表什么). Each 「?」 is 16x16px, untappable with a thumb.

### Rovi panel (phone)
- [P1] Opening it focuses the goal textarea (`document.activeElement` = TEXTAREA), which would pop the keyboard over half the panel. I opened it to see my waiting work, not to type a goal. Don't autofocus on ≤900px.
- [P1] Shortcuts are manager actions (找新客户 / 排下周选题 / 撰写到期选题 / 生成今日日报). They are 28px tall, 12px, and the last chip is clipped at the panel edge (x 279+94 = 373 of 375). On 对话 the panel offers nothing about the draft I'm looking at. The close button is 30px.
- [P2] The panel starts at y=114 below the page tabs instead of covering the screen. The underlying page shows above it and scrolls separately.

### Topbar and global (phone)
- [P1] Tap targets: 「?」 help 16x16 on every page, theme toggle 28x28, Rovi trigger 40x36. Only the nav button is 44x44.
- [P2] Store selector, search and 演示数据 tag disappear on phone with no substitute. That's fine for me, but there's no way to search a customer by name from 对话 on phone except the list search, which I can't reach (see back loop).

### Dark mode
- Contrast is fine (meta 6.3:1, body 15:1, primary 6.1:1). The problem outdoors is size, not contrast: most secondary text is 12px. Same layout issues as light.

### 工作台 → my work
- 开始处理 and the 私信审核 row both go to `?filter=review`, which is one tap to my first draft. That's good. But 工作台 names only 2 of 3 people (老张换车记、精打细算的橙子; 蹲蹲蹲 missing). 开始处理 itself is 34px tall with 12px text. The phrase changes from 私信审核 (工作台) to 待你审核 (对话).

## What 工作台 does right that other pages should copy
- One sentence of conclusion with a clear count (「有 3 件事需要你处理」) and one primary action. 对话 threads need the same: 「第 1/3 条」 plus one primary.
- A consistent type ladder (20px head / 13px row / 12px meta) and generous row spacing. The thread mixes 16/15/12 in one card.
- Rows as full-width tap targets (the 私信审核 row is 311x74). Lead rows and list links on other pages are 18-23px text links.
- Rovi appears where it is the subject, with a single tinted panel. Other pages use bordered cards around empty disclosures.
- Content is ordered by what to do now. The lead page is ordered by data structure.
