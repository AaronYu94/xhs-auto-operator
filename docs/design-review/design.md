# 陈设计 review

Method: own tab (tab-2), every page in the brief at 1440×900 light, then dark (`st_theme=dark`), then 1280×800. On each
page I ran the same scripts over `<main>`: computed font-size/weight of every text node, every control's height/radius/
padding/fill, every border colour (mapped back to `--st-*` token names), radii, shadows, every "box" (4-sided border or
filled+rounded, >120×36px) and how deep boxes nest, gaps between top-level sections, SVG icon size/stroke, WCAG contrast
of every text node against its real background, and overflow past `<main>`. Source was read only to name the rule that
causes a finding. Caveat: the theme cookie is shared with other reviewers, so I set it right before each load and
recorded the theme with each measurement.

## Top 5 (the things that most make this feel undesigned to me)

1. **The server pages are built from about 17 different box treatments, and the workspace uses 1.** 工作台 has one
   filled block (`.ops-attention`, accent-soft, r12, no border) and separates everything else with 1px rules and space.
   The other pages put content in `.panel`, `.card`, `.data`, `.filters`, `.board`/`.board-cell`/`.note`, `.veh-block`,
   `.veh-hero`, `.st-command`, `.im`/`.im-bubble`, `.setup-next`, `.run-steps`, `.st-card`, `.tech-details`,
   `.account-register`, `.empty` and `.banner`. Almost all are r12 with a 1px `--st-line` border, and they nest: on /content
   a `.note` (r12) sits in a `.board-cell` (r12) inside a `.board` (r12), 42 cells deep. On the vehicle detail 10
   `.veh-block`s (r12) sit inside `.panel`s (r12). On the lead detail a `.banner` sits inside a `.card` inside a `.panel`.
2. **Controls do not follow the 32/30 control-height tokens.** Across the console I measured heights of 28, 30, 32, 34,
   36, 38, 42 and 44px. `shadcn-console-css.ts` re-declares `.unified-console input, select {min-height:36px}` and
   `.unified-console .btn {height:36px}`. That overrides `assets.ts:393`, which sets `height: var(--st-ctl)` (32px). As a
   result every text field is 36px but every `.btn-sm` is 32px, and they sit side by side: on /leads the filter row has
   36px inputs beside 32px 筛选/清除 buttons, and in the lead detail's 线索操作 the 成交金额 input is y626 h36 while 登记成交
   is y628 h32. Login uses 44/44px and the Rovi send button 42px.
3. **The two shells feel different, so the workspace and every other page do not seem to be one product.** The React
   workspace topbar title is 16px/650, the server one 15px/650. Sidebar items are 13px in the workspace and 14px on server
   pages, so the nav text changes size when you click away from 工作台. Topbar search is 30px tall at 12px in the
   workspace and 36px tall at 14px with r6 on server pages. The Rovi pill moves 8px (x845 vs x853). Server icons are
   15×15 with stroke 1.7; workspace icons are 13–17px with stroke 2. Disclosures are native "▶" triangles on server pages
   and rotating chevron SVGs in the workspace.
4. **The type scale has 8 heading sizes and 6 weights where the system allows 7 sizes.** Peer section headings are 12, 13,
   14, 15, 16, 20, 21 and 24px depending on the page: /setup h2 15px, /intel h2 21px (off-scale), /vehicles 20px, run
   headline and /content/create 24px, /operations 14px and 16px on the same page, and even 工作台 itself (近30天获客 14px
   next to 当前工作 16px). Weights in use are 400/500/550/600/650/700. The literal sizes come from inline `style=` in
   `pages/*.ts` (accounts 16px, intel 21px, system ×3) and `vehicle-reference-library.ts` (18/16/20/13px, r8,
   `#0001` shadow).
5. **Tabs are the component with the most variants (5), and they appear on the busiest pages.** The `.view-tabs` bar is
   a sunken r6 segment track whose items are underlined (2px bottom border, r0), a hybrid of two patterns: `workspace-css.ts:26`
   applies underline and `shadcn-console-css.ts` applies the segment. The same `.im-tab` class renders as a white
   segmented pill (r6) at the top of /conversations and as an underline tab 100px below it. /setup and /workers use a
   third style (31px, inset 2px shadow). /system's `<nav class="tabs">` has no styles at all (`display:block`, gap 0,
   padding 0), so 「连接任务排班门店资料规则判断记录操作记录功能进度」 reads as one run-on string.

## Findings

### Global / shell
- [P1] Control heights break the token — all pages, 1440 light — fields are 36px, `.btn-sm` 32px, `.btn` 36px, `.st-chip`
  30px, command input 38px, Rovi chips 28px (r999), Rovi send 42px (r12), login 44px. Inputs and buttons in the same row
  misalign by 4px (2px top, 2px bottom) — this is the first "cheap" signal I notice — fix: delete the 36px overrides in
  `shadcn-console-css.ts` (`.unified-console .btn{height:36px}`, `input…{min-height:36px}`) so that `--st-ctl` (32) and
  `--st-ctl-sm` (30) drive every control. Keep a single "large" size only for the login page.
  Evidence: leads filter row (inputs 36h, 筛选 32h); lead detail 成交金额 y626/h36 vs 登记成交 y628/h32; /system 57 fields at 36h.
- [P1] Workspace and server topbar/sidebar drift — 1440 light — title 16px vs 15px; nav items 13px vs 14px; search
  30h/12px/r0 vs 36h/14px/r6; Rovi pill x845 vs x853; on `#history` the Rovi pill is replaced by a 「工作现场」 item. When
  I move between pages the frame jumps — fix: one topbar/nav spec in `shell-css.ts`, consumed by both shells; nav
  13px (`--st-fs-body`), title 16px (`--st-fs-head`), search 30px.
- [P1] Three or four names per destination — sidebar 内容日历 → topbar 内容 → back link 「返回内容管理」 → detail 笔记详情
  (tab title 内容详情); 车型资料 / 在售车型 / 车型素材; 研究情报 / 情报; 运行记录 / 系统 / 任务进度 / 经营目标执行; 对话 / 消息
  (tab title on `?view=mentions`). Wayfinding is part of the system — fix: one label per destination from `nav-model.ts`,
  reused in the topbar, the tab title and back links.
- [P1] Topbar title is repeated as the first section heading — /leads (线索 → 线索收件箱), /operations (经营目标 →
  经营目标), /accounts (账号 → 小红书账号), /content?view=todo (内容 → 待处理). 工作台 never does this: its first block is a
  sentence (「早上好，有 3 件事需要你处理」) — fix: drop the first `section-head` where it only restates the page, or turn it
  into a conclusion sentence as 工作台 does.
- [P1] Lede paragraphs despite the 「?」 rule — /operations 「定义经营目标，查看每次实际执行…」 (which also still names the
  removed 「待我处理」), /workers 「账号可授权给多个 Worker…」, /intel 「下方效果汇总为全部已保存记录…」, /content/create
  「参考真实车型创作…」 — fix: move them into `help`.
- [P2] Two icon families — server SVGs 15×15 with stroke 1.7 (consistent across all server pages); workspace 13/14/16/17px
  with stroke 2; Rovi art 46/64/76/78/96px. Disclosures are native ▶ on server pages and rotating chevrons in the
  workspace — fix: one icon size (16) and stroke (1.75), and the chevron disclosure everywhere.
- [P2] Pill radii are 4 / 6 / 999 / 50% — `mode-pill` r4, `rv-tag` and `chip-neutral` r6, lead-detail evidence chips r999
  (×19), Rovi suggestion chips r999 — fix: tags use `--st-r-tag` (4); keep 999 for count badges only.

### 工作台 /workspace (reference)
- [P2] Right column does not line up between rows — 跟进速度 starts at x1018, 执行状态 at x1043, because `.ops-plan` has
  24px left padding and a left rule while `.ins-speed` has neither — fix: give both right cells the same inset (or
  neither).
- [P2] Peer headings 14px vs 16px — 近30天获客 and 跟进速度 are 14/650, 当前工作 and 执行状态 16/650.
- [P2] The primary 开始处理 button is 36px tall (not 32) at 13px/550, so even the reference button is off-token.
- [P2] Dark: on load the accent animates from the light violet (#5a4fe3) to #8c84ff because of `transition: background
  .15s` combined with the theme class being applied after first style. With dark text on the light violet that start
  frame has 3.24:1 contrast. (Measured in a background tab, where the transition stalls, so treat it as a flash, not a
  steady state.)
- [P2] `#history` uses rules and spacing like the home view and has no boxes; the server run detail it links to
  (/system/runs/…) has 4 boxes and black progress bars (see below). The same record is drawn in two design languages.

### 线索 /leads
- [P1] Filter bar is a card — `.filters` gets a 1px border, r12 and 16px padding (the `shadcn-console-css` `.filters`
  rule), so the first thing on the page is a box around 3 fields and 5 buttons. 工作台 never boxes controls — fix: put the
  filters on one unboxed toolbar line with a rule below.
- [P1] Mixed heights in that bar: inputs and select 36px, 筛选/清除/显示已流失 32px, 更多筛选 30px (summary).
- [P2] Most text is 12px — 168 of about 248 text nodes are 12px (`--st-fs-meta`) and only 52 are 14px. The scanning
  column (原因/来源/负责账号) is all 12px muted, which makes the table look grey. At 1280 there are 20 ellipsized cells and
  负责账号 is cut to 「销售小王·杭…」.
- [P2] Raw internal reason codes are visible in a table that should be calm (「私信被拦截: platform_rules: 与本账号近期私信高度相似（相似度0.8963）」),
  on the list and on the lead detail (also a humanize issue).

### 线索详情 /leads/:id (both)
- [P0] Boxes inside boxes — 10 `.panel`s (r12), a `.card` with a lift shadow inside the 私信 panel, and a `.banner`
  (bad-soft, r6) inside that card: 3 levels. The right column is 4 stacked panels; the top one (Rovi 的意向评分) is a
  card holding a single closed disclosure. Seven of the boxes are nested — fix: one detail panel with rule-separated
  sections (as on 工作台); the draft becomes the panel's main block; disclosures do not get their own card.
- [P1] Heading levels collide — panel titles 16/600, the lead name 14/700, field labels 12/600–700, plus a 15/600 and an
  11.67px node (em-based). Six text weights are used.
- [P1] Row misalignment in 线索操作 (36 vs 32, see Global).

### 对话 /conversations (all filters, notification views)
- [P1] One class, two tab looks — top `.im-tab` r6 white segmented, filter `.im-tab` r0 with a 2px underline, both 36h at
  14px. On `?view=mentions` the top bar becomes underline tabs inside a grey track.
- [P1] Empty notification views (`?view=mentions|likes|connections`) show a bare 12px muted sentence with no Rovi and no
  box, while /content's empty views use a bordered `.rv-empty` card with Rovi. These are different empty-state families.
- [P2] The `.im` frame does not fill the viewport: it ends about 465px down at 1440×900 and leaves the lower half of the
  page blank around an inbox.
- [P2] Dark: the `.im-person` separator has 1.00:1 contrast with its background, so it is invisible.
- [P2] The textarea is 15px and inputs 14px, while body text is 13/14px. Three text sizes appear inside one composer.

### 经营目标 /operations
- [P1] Three control idioms in one block — `.st-command` card r12 containing `.st-command-box` r6 with a line-strong
  border (box in box), a 38px input, a 36px `btn-lg` 「交给 Rovi」 and 30px chips.
- [P1] Copy says 「需要你点头的会放进「待我处理」」, but that page no longer exists.
- [P2] Section headings 16/600 (section-title) and 14/600 (Steer动态, now-title) on the same page; 15/600 ×40 in the
  collapsed 运营统计.

### 内容日历 /content (week, todo, published, replies)
- [P0] At 1280 the week board clips Sunday — `.board-cell` right edge reaches 1289px against `<main>`'s 1271px and
  `.board{overflow:hidden}` cuts 周日's cards. Fix: let 7 columns `minmax(0,1fr)`, or scroll the board inside its own
  container.
- [P0] Three-level card nesting — `.board` r12 → 42 `.board-cell` r12 (surface-2) → `.note` r12, with a fourth r12
  `.note-cover.is-blank` placeholder (88px of 「未添加封面」) in every note. That is 4 concentric r12 shapes, and the grey
  placeholders are the heaviest thing on the page — fix: the board is one rule grid; cells have no border or fill; a note
  is a single r6 object; drop the blank cover (or make it a 4px colour strip).
- [P1] Empty cells show 「—」 in `--st-line-strong` — 1.3:1 in light and 1.58–1.66:1 in dark. Either remove the dash or
  make it `--st-muted`.
- [P1] Two filled violet buttons of different sizes next to each other — 创作图文 / 生图 (`.btn` 36h/14px) and 撰写并核查
  20 篇选题 (`.btn-sm` 32h/12px), plus ghost 更多操作 (32h). 工作台 allows one filled button per screen — fix: one
  primary, the other ghost, same height.
- [P1] Tab track hybrid (see Top 5). The count 「20」 floats as a separate unlabelled number after 本周计划.
- [P2] Empty views (todo/published/replies) use a bordered 124px `.rv-empty` card. The workspace's empty state has no
  border.

### 笔记详情 /content/posts/:id
- [P1] Left preview card (r12) collapses to about 135px of content beside a right column of 3 stacked panels about 650px
  tall, which leaves a large unbalanced blank area. 「标题待生成」 is an h2 at 16/600, the same as the panel titles.
- [P2] Section gap is 16px here, against 20 (leads), 28 (intel/system) and 36 (vehicles). No page shares a rhythm with
  another.

### 内容创作 /content/create
- [P1] The topbar has no page title at all (empty `h1`), and the page has its own 24px h2 「把想法变成一篇内容」 plus a
  back link 「返回内容管理」. This is a third page-header pattern.
- [P2] The 400px studio empty area is a flat `--st-surface-2` rectangle with r0. It is the only r0 filled area in the
  console.
- [P2] Dark: the disabled 「让 Rovi 生成」 button is 2.73:1.

### 车型资料 /vehicles and detail
- [P0] The page's main content is hidden. On /vehicles the 10 in-sale cards are inside a closed `<details>`
  「价格、配置与库存资料」. What shows instead is an empty 「车型素材 0 款车型 · 0 张素材 / 暂无匹配素材」 block, which
  reads as "the store has no cars" while the hidden toolbar says 「10 款在售」 — fix: lead with the card grid and move
  the material upload below or behind the disclosure.
- [P1] Vehicle detail nests 10 `.veh-block`s (r12, 22px padding) inside `.panel`s (r12, 24px padding). Small
  uppercase-style 12/600 h3 labels sit inside 16/600 panel titles, in boxes inside boxes.
- [P1] The 车型素材 section (h2 20px) is repeated on the detail page between the hero and the facts, with the same
  empty message.
- [P2] Titles: the sidebar says 车型资料, the topbar 在售车型, the first heading 车型素材 (20px, off the section-title
  size).

### 账号 /accounts
- [P1] Two identical primaries: 「+ 添加小红书账号」 top right and 「+ 添加账号」 under the table, both filled violet.
- [P2] The register is a bordered r12 card wrapping its own filter row (36h fields) plus a table. On this page that is
  acceptable as an object list, but the filter row inside the card differs from /leads, where the filters are a separate
  card above the list.
- [P2] An inline `style="font-size:16px"` on the 研究账号 card is off-token.

### 设置 /setup and 执行分工 /workers
- [P1] Ragged right edge — the amber banner and the tab rule run to x1399, the setup sections stop at x1305 (94px
  short).
- [P1] Three stacked navigations before any content — tabs (门店信息/执行分工, 31h with inset underline), a bordered
  checklist card (`.setup-next`), then an anchor row (门店信息 车型资料 私信方式 账号连接).
- [P1] /workers: the topbar title 执行分工 has no 「?」 (every other server page has one). Two identical
  「+ 新建 Worker」 primaries are on screen, and English 「Worker」 appears in a Chinese UI. The empty state is a third
  kind (bordered card, h2, two-line copy, link and primary, no Rovi).
- [P2] Section headings are 15/600 here and 16/600 elsewhere. Dark: `.hint-body` border is 1.08:1.

### 研究情报 /intel
- [P1] Off-scale 21px h2 「最近采集状态」, followed by a 0px gap to the next section heading 「哪些搜索词带来客户」. The
  status block and the table heading run into each other.
- [P2] Table rows are about 57px tall with 14px text against 12px elsewhere, so it is denser and larger than /leads.

### 系统记录 /system and run details
- [P0] The section nav is unstyled — `<nav class="tabs">` (`pages/system.ts:288`) has no CSS, so its 8 links run
  together with 0 gap. Fix: use the shared tab or anchor-row component.
- [P1] A 15-section page of 9 `.data` tables, 4 `.card`s, 57 fields and 37 ghost buttons, all boxed. It is the densest
  page in the console and has no hierarchy beyond 16px headings.
- [P1] Run detail (/system/runs/…): the progress bar is 7 segments filled with `--st-text` (#1b1a22, near-black; in dark
  #ecebf3, near-white) and the step marks are black circles. Status is the heaviest ink on the page and is not violet or
  ok-green. The headline 「全部完成」 is 24px in `--st-ok`. Boxes: `.st-card`, `.run-steps` holding a nested `.data`, and
  `.tech-details` — fix: progress in `--st-accent` (or ok when done), steps as a ruled list as on 工作台 #history.
- [P2] Topbar title 经营目标执行 or 公开内容发现线索, tab title 任务进度, while the sidebar highlights 运行记录.

### 登录 /login
- [P1] The login page ignores dark mode (it stays white with `st_theme=dark`). The card is pinned at y90 rather than
  centred (356px empty below at 900px). Controls are 44px, a fourth control size.

### Rovi panel
- [P2] The panel is otherwise consistent, but its radii follow their own scheme: textarea r12 (a surface radius on a
  control), send button 42h r12, chips r999 28h, and list rows 44h at 15px.

### Dark mode summary
Colours are almost all token-driven (I found no hard-coded hex on screen apart from `#0000000d` and `#0001` shadows and the
alpha-mixed banner borders `color(srgb … / .28)`). What fails in dark: login stays light; content board 「—」 at 1.6:1;
`.im-person` (1.00) and `.hint-body` (1.08) borders disappear; run-detail progress bars become the brightest object on
the screen; the workspace primary flashes from the light violet on load; the disabled create button is 2.73:1.

## Component-variant inventory (rendered, measured across all pages)

| Family | Variants in use | Detail (height · radius · size/weight · fill) | Token says |
|---|---|---|---|
| **Tabs** | **5** | `.view-tabs` sunken r6 track + 2px underline items 36h/14px (content, convo top on some views); `.im-tab` segmented white r6 36h (convo top); `.im-tab` underline r0 36h (convo filters, vehicles 在售/已归档); setup/workers 31h inset-shadow underline; `/system .tabs` unstyled run-in text | one tab style |
| **Buttons** | **9 heights/forms** | btn-sm ghost/ink/primary/danger 32h r6 12/500; btn ghost/ink/primary/lg 36h r6 14/500; ops-primary 36h 13/550 (workspace); st-chip 30h r6 12/400; Rovi chip 28h r999; Rovi send 42h r12; login 44h; account-row-link 38h; topbar icon 28h. `btn-primary` and `btn-ink` render identically | 32 / 30 |
| **Box / card treatments** | **~17** | panel, card(+lift), data, filters, board, board-cell, note, veh-block, veh-hero, st-command(+inner box), im(+bubble), setup-next, run-steps, st-card, tech-details, account-register, empty; workspace uses 1 (ops-attention) | cards only for real objects |
| **Empty states** | **8** | workspace inline Rovi 46px no box; `.rv-empty` bordered 124h + Rovi; workers bordered 216h h2 + primary, no Rovi; convo bare muted line; board 「—」; studio 400h flat r0 + Rovi 96px; vehicles line between rules; post detail plain 「尚未核查」 | `emptyState` with Rovi |
| **Section / page headings** | **8 sizes × 5 weights** | 12, 13, 14, 15, 16, 20, 21, 24px; weights 500/550/600/650/700 | 16 head / 20 page / 24 metric |
| **Text fields** | **6** | 36h r6 14px (server); 30h 12px r0 (workspace topbar); 38h command; 44h login; textarea 15px r6; Rovi textarea r12 14px | 32 / 30 |
| **Pills / badges / tags** | **6** | mode-pill 22h r4; rv-tag 22h r6 accent-soft; chip-neutral 20h r6 bordered; evidence chips r999; nav/rovi count 18h round; run-step-mark 22h black circle | r-tag 4 |
| **Banners / notes** | **3** | `.banner` r6 warn-soft/bad-soft with alpha border (setup, lead detail nested in card); `.now-note`/`.rail-note` plain muted line; workspace has none | — |
| **Disclosures** | **3** | native ▶ summary 14px; summary-as-button (r6 bordered 30h, 更多筛选/更多操作); workspace chevron SVG rotate | — |
| **Help 「?」** | **2** | 16h circle bordered (all server pages, consistent); absent on workspace and /workers topbar | — |
| **Icons** | **2 sets** | server 15×15 sw1.7; workspace 13–17px sw2 | — |
| **Section gaps** | **7 values** | 0 (intel, system nav), 16 (post), 20 (leads, lead detail), 22 (content), 24 (accounts), 28 (intel, system, run), 36 (vehicles); workspace 32 grid gutter / about 42 between rows | one rhythm |

## What 工作台 does right that other pages should copy

- **One container, then rules.** 1 filled block (accent-soft, r12, no border) at the top and nothing else boxed. Sections
  are separated by 1px `--st-line` rules and 28–42px of space. (Other pages: 3–42 boxes each.)
- **A fixed grid.** `ops-insights` and `ops-body` are both a 2:1 grid (761 / 381px with a 32px gutter at 1440).
  Every section header is a 32px row: title on the left, a quiet 12px text link with an arrow on the right.
- **One filled button per screen** (开始处理). Every other action is a 12px text link, so the eye goes to one place. Server
  pages show 2–5 filled violet buttons each (system 5, vehicles 4, vehicle detail 4, accounts 3).
- **Type held to six sizes, all on the scale** (12/13/14/16/20/24), with numbers as 24px metrics. Colour is
  text/muted with the accent used twice. No 15px, 21px or 11.67px.
- **A sentence instead of a heading.** The hero says 「早上好，有 3 件事需要你处理」 rather than repeating the page title.
  There is no lede paragraph and no 「?」 clutter.
- **Rovi only where Rovi is the subject** (hero and empty state), at consistent sizes.
- Things to fix even there before copying it: right-column inset mismatch (x1018 vs x1043), 14 vs 16px peer headings,
  and the 36px primary.

Root causes in code, so the fix is systemic rather than page by page: `src/server/shadcn-console-css.ts` re-declares
controls (36px), `.filters`, `.data`, `.panel`, `.veh-block`, `.board`, `.empty` and the view-tab segment on top of
`assets.ts`, while `workspace-css.ts:26` re-declares the same tabs as underline. Literal sizes come from inline `style=` in
`pages/accounts.ts`, `pages/intel.ts`, `pages/system.ts` and from `vehicle-reference-library.ts`. `pages/system.ts:288`
uses an unstyled `.tabs` class.
