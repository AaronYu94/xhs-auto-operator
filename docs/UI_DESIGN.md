# UI Design System: 驭客 Steer console (binding spec)

The user approved migrating the standalone workspace to the production console on 2026-10-27. **`DESIGN.md` and `src/server/workspace-css.ts` are the current console visual authority**; `mock/DESIGN.md` documents the mock reference. The 驭客 Steer name and existing S mark are retained. The earlier warm kit (`docs/design/steer-ui-kit.html`) remains a historical brand/public-site reference. `docs/design/ui-reference.png` is retired.

Implementation remains server-rendered TypeScript: `src/server/assets.ts` appends `WORKSPACE_CSS` and `WORKSPACE_JS` to its existing console CSS and business handlers. Shell markup lives in `render.ts` / `pages/shell.ts`, with business pages in `pages/`. There is no React migration, CSS framework, external font, CDN or new runtime dependency. CSP and the existing API contracts remain in force. The shared shell and controls adopt the approved workspace; accounts gain a register and inspector. Conversations add their own layout and interaction layer in `conversation-css.ts` / `conversation-js.ts`, inheriting the shared tokens. Other pages retain their business-specific structures. This is not a claim that every mock layout or fictional interaction is replicated.

## 1. Principles

1. **Neutral workspace, restrained violet actions.** White/charcoal working surfaces, compact navigation and hairline divisions support scanning. Existing gold retains its AI/key-state meaning; warning, error and verified-state colors remain semantic.
2. **Motion reports state.** Busy controls show pending feedback. Workflow animation runs only for actual RUNNING state; reduced-motion preference suppresses animation and transitions.
3. **No sample data in the product.** Status comes from real workflow runs, decisions and provider capabilities. Mock avatars, metrics and simulated success messages never become production evidence.
4. **Unverified state is never shown as fact.** Unknown login remains unknown, not verified. Platform-absent metrics read 平台不提供 / 未知, never invented zeroes. Existing live login probes, human-review gates and provider-confirmed outcomes remain authoritative.

## 2. Tokens and controls

The normative token values are in `DESIGN.md`, extracted from the final workspace layer. Light canvas/surface is `#fff`, navigation `#f7f7f8`, text `#252529`, muted `#686872`, line `#e9e9ed`, strong line `#dcdce2`, selected `#ededf2`, primary `#5d5bd6` and hover `#504ec3`. Dark canvas/surface is `#19191c`, navigation `#141416`, text `#ededef`, muted `#9b9ba5`, line `#29292f`, strong line `#3a3a43`, selected `#292830` and primary `#7774e8` (hover `#8986f1`). Existing semantic status tokens and legacy aliases continue to work.

Use the system Chinese-capable font stack and the seven `--st-fs-*` roles: micro 11, meta 12, body 13, item 14, head 16, page 22, metric 24px. The shell heading uses item, not page. Controls use 5px corners and 32px height (small 30px), both heights become 36px at ≤900px. Surface radius remains 10px where an actual form or modal needs a shell; avatars remain circular. Tabs use an underline and neutral ink, not floating pills. Focus is a 2px primary outline with 3px offset. Required/invalid fields show associated inline errors and focus the first invalid field; required whitespace-only text is rejected before dispatch. Disabled, readonly and pending controls remain distinguishable.

Theme follows the system until the operator chooses; `st_theme` renders server-side as `<html data-theme>`. Existing public/authentication layouts remain separate from `.app` workspace layout rules, though shared root tokens cascade into any consumer of `CONSOLE_CSS`.

## 3. Shell and accounts

- The full-height shell uses a 216px neutral sidebar, 32px grouped navigation rows, a header at least 56px high, a scrollable content area with 24px padding, and a bottom status strip for real agent and data-mode state. Header title, help, store selection, search and existing primary action remain available. Navigation labels/routes retain their business meaning.
- `st_rail` preserves the 60px collapsed rail. At 901–1180px the expanded sidebar is 190px. At ≤900px the sidebar is opened by a menu button; content padding becomes 20px × 16px, then 16px at ≤540px.
- Accounts open with no selection unless a valid `#account-…` fragment is supplied. Search, state and type filters update the visible register and count; a reset action clears them. Selecting an account opens its existing real detail/actions in a 344px inspector (310px at 901–1180px). Register rows are 58px, with 28px real avatars or initials. Filtering out the selected row closes its inspector.
- At ≤900px the account inspector fills the viewport as a modal dialog. Background regions become inert, keyboard focus stays inside, Escape closes and restores focus to the opener. Desktop detail is a side region. Adding an account opens the existing add form; account details preserve profile, operating metrics, login, voice, capability, management and advanced controls.
- Data-table wrappers can receive keyboard focus for horizontal scrolling; tab groups support arrow/Home/End focus movement. These are UI enhancements; existing handlers own API calls, payload collection and business transitions.

The following workflow descriptions preserve business contracts and earlier design history. If an older measurement, color or container prescription conflicts with §§1–3 or `DESIGN.md`, the current workspace specification wins. Historical descriptions do not require restoring a removed hero, card or navigation layout.

## 4. 今日 (workflow history; current page opens on the work)

Hero card: date + store, 「Steer 今天在替你的门店做什么」, a lede built from today's real counts, the S-shaped flow
(labels = today's scanned notes / comments, chip = the top lead or 「还没有线索」), five stages (读取公开内容 ·
评估公开用户 · 合格买家 · 高意向 · 私信草稿等你发送), and the command bar (real `POST /api/goals`; suggestion chips
built only from the store's own city, models and accounts). Then 今天需要你 (bento: 线索 top 4 by score with the
verbatim quote · 待处理回复 · 今日内容 segments · 预约与成交, plus the full exception list), 客户进度 (cumulative
reach per stage), 账号编队 (real avatar, verified login dot, today's work), 经营目标, 今日简报 and the metric groups.
Right rail: Steer 动态 from real decisions — each line is `decisionTitle` + `decisionText` (`pages/decision-view.ts`,
shared with 系统 → AI 决策审计): a summary built from the decision's own output (pre-send checks, scores, screening),
never a raw id; a record with nothing readable shows its title alone. Plus the note that Steer never sends DMs.

## 5. Workflow and component contracts (current workspace styling applies)

- Buttons: `btn-primary` violet; `btn-ink` / `btn-ghost` secondary (bordered surface); `btn-danger` red text.
- Badges (`pill()`): ok / warn / bad soft fills; `violet` / `coral` = gold (AI, 进行中, 立即跟进); `coral-soft` =
  outline; neutral = sunken.
- Tables: neutral surfaces, 34px muted headers, compact rows separated by hairlines; table-specific business columns remain intact.
- Lead inbox lists open leads only; `显示已流失 / 已成交（N）` switches to the closed ones (`?closed=1`), which keep their
  Chinese lost reason (`已流失：大模型复核：不是本地在市买家`). Nothing is ever deleted.
- Lead inbox legend (`<details class="legend">` 「这些状态代表什么」, under the filters): explains 意向分层 · 阶段 ·
  关闭原因 · 大模型复核的判定, each with the live count for this store, and **only for the values the store actually
  has** (a stage nobody reached is not explained). The definitions describe the real rule behind each state, and the
  closing note says closed leads keep their quote, source and reason and can be reopened.
- `/leads` opens on stacked acquisition task executions, paged ten at a time. Each header carries its human task name, dealer-local start time, distinct associated customer count and the existing business outcome. Empty and blocked acquisition goals remain visible; unrelated maintenance does not. Only the selected task loads its customer register; selection/collapse and pagination use native GET links. The latest visible task opens initially. Task name search matching the displayed worker/goal/workflow title (`task_q`) and persisted execution-state filter (`task_state`) are separate from customer search (`q`). Raw execution end state is labelled 执行结束; the header business outcome may still truthfully say 部分完成 or 受阻.
- 全部客户（含历史来源） (`view=all`) remains explicit for unassociated historical customers and cross-task work. Legacy URLs with customer/goal/date or closed-only predicates retain the all-customer scope unless a task or `view=tasks` explicitly selects task browsing. Details retain the complete return URL. 移除范围 clears task/goal/search/date scope and returns to all customers while preserving other predicates.
- Expanded task results show a flat three-region register: 客户与意向 (identity, primary need or quote, contact facts, expandable full quote/evidence), 搜索词与出处 (the matching durable search observation and original source), 跟进与操作 (real stage/status, responsible account, existing next action). The task header supplies task identity/time once. All-customer rows retain source-task links and execution time. No source-hidden breakpoint; mobile stacks all three regions. Missing evidence stays 未记录搜索词 / 未记录任务; the stored quote remains verbatim in the disclosure/detail.
- Customer filters disclose inside 筛选本次客户; task scope is retained when filtering/clearing. True zero-customer tasks show one conclusion and an execution-record or evidence-backed repair action; only filtered-empty tasks offer filter recovery. Active view navigation uses an accent underline and semibold weight. Task selection and pagination clear dependent goal/search/customer offset while retaining independent predicates. Current customer totals explicitly count the filtered open/closed selection, while task header counts include all associated customer records using `getTaskLeadResults`, including legacy touched IDs without invented search evidence. Search-term choices are bounded to 100 plus any explicitly requested value; the all-customer source-task dropdown offers the latest 50 eligible executions plus an explicitly requested task. Full task browsing is paginated above. New-search navigation links only to the existing `/operations#new-plan` flow.
- Account inspector: the existing real account detail, bio, 粉丝 / 关注 / 获赞与收藏, own notes, 运营定位 and management actions, opened from the account register.
- **移除账号**: the account card's 移除账号 says what happens before it happens (线索回到线索池) and the toast reports
  what the server actually did (how many leads went back, whether the account was deleted or kept for history, via
  `data-success-detail`). 账号 lists only the live fleet; a line under it counts accounts removed for history only.
  A lead never shows an account it no longer has: it reads 未分配 and can be assigned again from its detail page.
- **加入新账号**: 添加账号 → the new card's **启动本机实例** (only where the console's host runs the instances: `XHS_MCP_BIN`
  + `XHS_MCP_DATA_DIR` + `XHS_MCP_TOKEN`) → **扫码登录（登录窗口）** → 检测登录状态. The start button carries
  `data-pending="正在启动实例…"` because it waits for the instance's `/health`; 扫码登录 stays disabled until the account
  has an instance, and the card still says 登录未检测 until a live probe confirms the session. Without a local binary the
  card keeps the `scripts/xhs-mcp-fleet.sh start <账号标识>` hint and the 实例地址 field instead.
- Banners use control corners and semantic tints; empty states use a quiet surface without a dashed frame.
- **Honest capability UI**: when `send_messages` is not AVAILABLE, the outreach card shows 复制私信 and
  我已在小红书发送, never "发送成功". Metrics the platform never provides read 平台不提供.
- 内容首次进入默认选中按创建顺序排列的第一个启用账号；浏览器按门店记住所选账号或「全部账号」。明确的账号链接优先，已归档账号仍可查历史；失效或已移除的记忆回到当前启用账号。全部账号在切换视图、周次及详情返回时保留，无账号时显示添加账号提示。筛选只改变展示范围，标为「全部账号」的业务操作仍按门店执行。
- **内容页 = 一次只看一件事**: one muted line says the whole page (`AI 排选题 → 写正文 → 事实与合规核查 → 你点头 →
  发布 → 回看哪篇带来成交`), then exactly one primary action (never pointing at the tab already open) with the other
  workflow buttons inside 更多操作, then four counted tabs: 本周要发什么 / 等你处理 / 发出去之后 / 评论回复. The page
  opens on 等你处理 when anything waits for a person. A post renders as a **note card** (`.note`): a 4:5 cover tile
  carrying `cover_text` (or the topic before the AI writes), the title, its status pill, pillar and date, plus the
  fact-check and compliance marks in the 等你处理 view and 线索 / 预约 / 成交 under it in 发出去之后. 本周要发什么 is a
  board (`.board`): one row per account, one column per day, today's column marked, each account row saying how many
  notes it has that week. A store with no accounts or no vehicles gets an amber banner explaining what that blocks
  (the AI only cites imported dealer facts), separate from the action.
- **对话页 = 会话队列、沟通记录、待处理回复** (`.cv .im`, 2026-10-27): this is a page-specific layout within the
  approved neutral workspace, preserving its shared palette. A 272px inbox (240px at 701–1100px) sits beside the flexible
  thread. List rows use 30px real avatars or initials, customer name, last line, responsible account, actual state
  and relative time. Needs-human conversations come first, then recency; sent outreach awaiting a first reply also
  appears. 全部 / 需要人工 filters retain the existing routes. Local search matches the rendered customer, account
  and message preview, updates the visible count and offers 清除搜索 when nothing matches. In dark mode only this
  page's `.cv .btn-primary` overrides the primary background to `#625fd2` and hover to `#6764d6`, retaining white text;
  the shared theme tokens remain unchanged.
- **Conversation history and pending work stay separate.** The thread header identifies the customer and account
  and links to the lead. 客户透露了什么 discloses extracted needs and up to three recent appointments. History uses
  dealer-local day dividers, customer messages on the left and recorded outbound messages on the right, both with
  neutral surfaces, author and time. `[data-scroll-bottom]` opens at the newest record. Every message still stored
  as `draft` stays in 待处理回复 below the history; it never renders as a delivered bubble. Multiple drafts have
  separate disclosures, with the newest open initially. Discarded outbound drafts also stay outside history, in
  the workbench's 已停止使用的草稿 disclosure (`.cv-retired`), explicitly labelled 未发送 and retained for reference.
  The reply queue and history scroll independently; the workbench is limited to 50% of the thread area (48% at
  ≤700px). Each draft's action row sticks to the bottom within the scrolling reply queue, including on mobile.
- **Reply outcomes are evidence-based.** The workbench offers 复制文字, 登记已人工发送 and, where allowed,
  审核并尝试发送. Approval rechecks the existing ownership, account, suppression and content guards and may attempt
  a real send. A successful HTTP response can still contain a `draft`: unavailable sending capability produces
  已审核 · 待人工发送, while a recorded provider failure stays pending. Reload the server-derived result instead of
  announcing success from HTTP status alone. Only provider-confirmed `sent` or human-recorded `sent_manually`
  belongs in outbound history. `pages/reply-state.ts` reads the latest relevant audit event to describe pending
  drafts; an audit event never proves delivery.
- **Failure recovery never implies a safe repeat.** 重试发送 is offered only for a recorded retryable failure whose
  status is not `REQUIRES_REVIEW`. An uncertain stored outcome has the summary 回复内容 · 待确认 and state
  发送结果待确认, is readonly and has no send action. A lost connection,
  incomplete response, server error or unexpected response outcome disables another send in the current page and
  asks the operator to refresh records and check Xiaohongshu first. Unknown outcomes must not be automatically
  retried. Error feedback keeps the text available and names the next useful action; login expiry offers re-login.
- **Manual send registration records the persisted text.** 登记已人工发送 opens an explicit confirmation that the
  responsible account already sent that exact text; it does not send a message. The `mark-sent` API takes no edited
  text. Changing the textarea disables registration and closes its confirmation until it matches the loaded text
  again. Approval is not a save-only action, so the unsaved-edit warning says it may actually send. Pending requests
  disable controls and make the textarea readonly to prevent duplicate dispatch.
- **Inbound capture is a distinct task.** 登记客户新消息 takes the customer's verbatim words through the existing
  `/api/conversations/inbound` handler; account and user identity are retained for an existing conversation. Both
  existing- and new-customer forms explicitly say that saving invokes the store's existing rules and may
  automatically reply when eligible. This is not a save-only workflow. The disclosure opens initially when there
  are no drafts. A suppressed customer has neither a reply editor nor an inbound form and sees 已停止联系.
- **Handoff, empty and narrow states remain actionable.** 需要销售跟进 shows the real handoff reason and links to
  处理线索; there is no takeover API or control. With no conversation selected, the pane offers a link to the first
  human-needed conversation or most recent one; an empty inbox offers 登记客户消息 and the lead list. New-customer registration
  requires an actual receiving account, with 添加账号 as the recovery when none exists. At ≤700px list and selected
  thread become separate views with 返回会话; the empty inbox shows its next action directly. The four message-centre
  tabs remain available, and notification views retain their existing actions.
- **账号语言风格** (账号卡片里的折叠块): 学过之后显示 学自 N 篇 + 学到的规则，每条后面跟着依据（「41% 的历史标题带 emoji」），
  再给一条它自己的笔记做样子；没学过时显示 未学习 和一个「学习语言风格」按钮。规则是可执行的写法，不是「专业」「年轻」这种标签。
- **说人话**: every page speaks the dealer's language. Provider failures become one sentence about what happened and
  what to do (「小红书页面改版了，这次搜索没走通」), capability rows say what the store can do with them
  (「可以直接发笔记（图文至少 1 张图，视频 1 个文件）」), AI decisions name the role (AI 账号调度) and the customer or
  note they were about, not the skill and the row id, and 账号 shows 运行位置：本机 with the address tucked into
  高级设置. Raw records stay one click deep on 系统 as 技术详情. `src/server/humanize.ts` owns the wording;
  `test/unit/server/no-internals.test.ts` is the guard.
- **车型库** (`/vehicles`): the line-up as photo cards (`.veh`), not a table — cover (a real photo through
  `/media/vehicle-image`, else the model name on a plate), name + 年款/配置, 当前售价 with the struck-through 指导价 and a
  ↓差额 pill, spec chips, then 现车 N 台 / 在途 / 暂无车源, the number of policies and an AI-资料 flag (gold when the card
  has AI material, amber 资料待生成 when it does not). 在售 / 已归档 are tabs; 批量导入 and 试一下检索 are disclosures above
  the grid. The card page (`/vehicles/:id`) splits the screen: **事实** (参数, 颜色与库存, 金融/租赁方案, 其他优惠) on the
  left with the edit form under it, **资料素材** (描述, 卖点, 适合人群, 竞品对比, 常见问题, 选题角度) on the right — the same
  split the prompts use, so it is visible which half may become a number in customer-facing text. 数据来源 and
  更新时间 sit under the hero, and a trim with no stock says 当前没有可售库存 rather than showing nothing.
  Optional **车系** is a human-supplied grouping label, separate from the model name:
  canonical brand → explicit series → model → year → trim. The series filter narrows the current dealer/group
  and operating-brand scope. Blank series remains unclassified and retains the existing model layout; the UI
  never guesses a series from model names or reference images. Create/edit and import/export accept a nullable,
  trimmed label of at most 40 characters (migration 22); omitted imports preserve the existing label, while
  empty/null clears it. Series never supplies inventory, prices or new vehicle identity facts.

- **消息中心 tabs** (对话页顶部): 私信 · 评论和@ · 赞和收藏 · 新增关注 — the same four places the app's 消息 page has, as
  underline tabs with the unhandled count (`tab-n`). A notification tab replaces the two-column inbox with one wide
  list (`.ntf`): avatar, nickname, kind pill, the platform's own wording (赞了你的笔记 / 开始关注你了), the comment as a
  quoted block, the account that received it and a link that opens the note on Xiaohongshu with its `xsec_token`.
  Unhandled rows carry an amber dot (they wait for a person). Actions are only the ones that row allows: 回复 (a
  `<details>` composer, public reply) and 点赞 exist only where there is a comment; 转为线索 / 处理完 / 忽略 always do,
  and a row that already produced a lead links to it instead. 同步消息 re-reads the centre for the whole store.
- **视频笔记** (内容详情 → 发布): next to the image list a single 视频笔记 field takes an absolute path on the machine
  that runs that account's instance. Filled in, the post is published as a video note (no images); emptied, it goes
  back to being an image note. The panel says the two are 二选一.
- **退出登录** (账号卡片): next to 检测登录状态 / 扫码登录, shown only for an account that has its own instance. It deletes
  that instance's session and the card immediately reads 需要登录 — for handing an account over, moving it to another
  machine, or clearing a wrong login.
- **私信发送**: with `XHS_DM_SENDER` on, an approved draft shows 「通过平台发送」 and the capability note says the message
  goes out through that account's own login session. A send whose outcome could not be established shows an amber
  banner, loses its send button and keeps only 我已在小红书发送 / 取消 — the console never offers a second automatic send.
- **私信渠道** (`dealer.settings.dm_channel`, 设置 → 运营策略): each store says where its salespeople actually
  send DMs — 小红书 App / 网页版 (default) or 专业号客服工作台. The draft's numbered steps, the capability note and
  the 录入客户回复 hint use that place, and the 专业号 channel adds a 打开客服工作台 link
  (`pro.xiaohongshu.com/im/multiCustomerService`, `target="_blank"`) next to 复制私信. It stays a link: the console
  never types into either surface, and 我已在小红书发送 is still how a send gets recorded.
- **设计系统（2026-09 重做）**: the console is a work tool, so the dials are `DESIGN_VARIANCE 3 / MOTION 2 / VISUAL_DENSITY 7`, not a marketing page's. Concretely: one seven-step type scale and no literal `font-size` in any rule; three radii with a documented rule (control 6px / surface 10px / pill = status badge only); two control heights (38 / 32 desktop; 44 / 40 at ≤900px); hairlines and column rules instead of nested card boxes for tables, KPI rows, funnels and pipelines; motion limited to hover, focus and `:active`.
- **卡片不是默认容器**: a `.card` is for a real object (vehicle, note, account) or a form. Tables, metric strips, funnels, pipelines, to-do lists, the activity rail and detail `.panel`s carry no fill and no border: `.section-head` draws a rule under the title, rows are separated by hairlines, and the side column is divided by a single vertical rule. Grouping by repetition of the same white box is what made this console read as generated.
- **元素细节**: customer text goes through `previewText` (Xiaohongshu's own `#话题[话题]#` and `[表情]` markup never reaches a page); stored English brand names go through `zhBrands` before a Chinese sentence prints them; a definition list drops the rows it has no value for and says what is still unknown in one muted line, instead of printing a column of 「—」; evidence shorter than 12 characters is a chip, longer evidence is a read-as-text line; a count is a number, not a bordered badge; a row that opens something says 「去处理 ›」 rather than showing a play triangle.
- **导航**: a labelled sidebar grouped 每天 / 门店资料 / 回看 (`NAV_GROUPS` in `render.ts`), collapsible to a 60px icon rail. The collapsed state is the cookie `st_rail`, read server-side (`railFromRequest`) so the shell never renders wide and snaps shut. ≤1180px it is the icon rail; ≤900px it becomes one scrollable row above the content. Nav labels and routes are stable — they are muscle memory and analytics keys.
- **A page opens on the work.** 今日 leads with 今天要你处理 N 件事 and the list itself; the greeting headline and the decorative flow diagram it used to carry are gone (a drawn data-flow that encodes nothing real is decoration, and it pushed the actual queue below the fold). Empty panes state the one true sentence and offer the one next action instead of a numbered four-card diagram.
- **一行工具栏**: what you are looking at on the left, what you can do on the right (`.toolbar`). Filters, extra filters, view switches and page actions never stack on three separate lines.
- **说明收进「?」** (`hint()` in `src/server/render.ts`, re-exported from `src/server/hint.ts`): a page carries one
  sentence of conclusion; everything that explains it goes behind a small 「?」 next to the title, label or button it
  belongs to (`<details class="hint">`, opens as a popover, no JS). `sectionHead(title, { help })` puts one on a
  section title, and `renderPage({ help })` puts one on the page's own `h1`. `note` stays for a short line that is
  worth reading every time; footnote paragraphs at the bottom of a page are gone.
- **A page subtitle is the store's name, not a pitch.** What a page is for goes in its `help`, behind the 「?」 on the
  `h1` — never spelled out in the subtitle (「杭州宝马中心 · 每个账号发什么、谁来写、谁来把关」) and never as a lede
  paragraph above the content. A subtitle may add one short fact that changes (`· 共 6 个号`), nothing else.
- **Unfinished-feature placeholders** (`src/server/unfinished.ts`, helpers `unfinishedTag` / `unfinishedButton` /
  `unfinishedBlock`): the registry stays — a feature that does not exist must never look like it works — but the
  helpers now render **nothing**. A disabled 「未完成」 button on every screen taught salespeople that the product is
  broken, so the disclosure lives in exactly one place: 系统 → 还没做完的功能. Finishing a feature removes its entry
  and the helper call together (`test/unit/server/unfinished.test.ts`).
- **Speak the store's language** (`src/server/humanize.ts`): tool names, instance ids, endpoints, env names, English
  status codes, skill/agent names and provider errors never reach a page. Everything user-facing goes through
  `scrubInternals` / `humanProblem` / `humanActor` / `humanAction` / `humanCapability` / `humanProviderMode` first,
  and `test/unit/server/no-internals.test.ts` renders every page with live-shaped ugly data to prove it.

## Interface refinement history (2026-10-26; visual values superseded by §§1–3)

- Shared console type scale: 12 / 13 / 14 / 16 / 18 / 28 / 30px for micro, meta, body, item, head, page, and metric. Preserve the existing warm neutral brand, semantic gold and three radius roles.
- Navigation uses 38px rows; the header is 68px high. Section hierarchy comes from type and spacing; avoid a rule beneath every heading. Overview sections use one 32px gap, never an additional margin.
- Account cards show identity, positioning, six operating metrics, login/health state and actions. Profile, model tags, capabilities, voice and advanced settings remain available under 账号资料与能力. The toolbar exposes 添加账号.
- Login has a page heading, grouped form, accessible error alert and return-to-site link. Authentication behavior is unchanged.
- Public content uses a 1440px maximum measure, restrained heading sizes and consistent section spacing. Entry text is visible immediately; the existing product imagery retains its depth behavior. Tablet navigation exposes a menu.

### 2026-10-28 使用体验修复

历史账号检测超过15分钟显示待复检（仅展示规则，不替代操作时实时校验）。调度配置与本机运行状态分开；统计明确今日/历史。账号恢复按钮在详情顶部，维护动作折叠。线索姓名入口、筛选返回与当前页连续处理；设置使用摘要和锚点。车型默认阅读，编辑与FAQ校对折叠；查询显示匹配数且保留门店总量。内容使用发布预览及私有图片上传、排序；移动主要控件44px。验证记录见 `.impeccable/review/ux-fixed/verification.md`。


### Scan-first binding and configuration fork
Adding an account prepares an isolated session and shows the real mainland Xiaohongshu QR. After verification,
show the platform profile, current store, required responsible person and explicit duty choices. No account record
exists before confirmation. Duties describe their business skills and may be left empty. Separate existing-account
duty editing uses the same choices. Fork explains its configuration-only boundary, requires a new scan and shows the
source account at confirmation; it never copies login credentials, customers or learned historical evidence.
Preparation, phone verification, retryable identity reads, duplicate identity and cancellation have distinct feedback.
The dialog uses native focus containment, restores its opener on close and stops polling when closed.

### 知识资料与会话上下文（2026-11-02）
设置 → 知识资料维护品牌共享与本店私有的文本/Markdown 来源。列表按逻辑文档显示最新版本，详情保留适用范围、来源位置、有效期、审核人和完整版本历史。编辑保存为新草稿；审核发布、归档各是独立明确操作。保存草稿不撤回先前已发布版本。试查资料展示真实检索的可引用原文、来源及缺资料 / 适用信息待补充 / 冲突状态；过期、归档、草稿不作为有效回复依据。来源和正文视为非可信文本，Markdown 保留为原文，不执行 HTML。

对话的「当前需求与跟进」展示持久化的当前需求、带原话定位的变更历史、待答与已答问题、保留的引用版本和人工跟进说明。ready（已备答未发出）、deferred（待继续跟进）仍计入待答；仅 answered 表示实际确认发送。历史引用不是对当前有效性的保证，发送前仍由业务层重新校验。「记录已处理 / 重新跟进」要求说明，调用带门店范围的审计接口，不改变问题是否答复，也不发送消息。

知识资料的发布与归档使用页内确认区：打开操作不会提交。发布必须勾选「我已核对来源、正文与适用范围」，再点击「确认审核并发布」；归档单独点击「确认归档」。取消或 Escape 关闭确认区并恢复触发按钮焦点，提交期间禁用重复操作。沿用现有按钮、表单与分隔样式，不使用原生浏览器确认框。

首次需求可显示已保留的客户线索原话与时间，与私信变更记录分开。问题依据按问题关联保留的检索快照，缺资料、冲突、适用信息待补充和未发送备答均可查看来源版本；展示依据不改变发送资格。人工摘要保留全部未完成问题的提问时需求和下一步，也保留投诉、议价、联系方式核对等原因。


### 自动客户跟进结果（2026-11-02）
显式启用自动跟进时，对话默认进入「获客结果」的「已留资」，并提供「自动跟进中 / 需要处理 / 全部客户」。
已留资及手机、微信标记只读实际联系方式字段；阶段、意向分、邀请文字不证明留资。
自动待发送、间隔等待、能力暂不可用均显示真实未发送状态，不提供逐条审核、复制或人工发送主流程；
启用前及已被新消息替代的草稿保留为未发送历史，并明确不会自动补发。
缺资料、策略阻断和发送结果未知仍是人工例外；未知结果仅保留核实后的登记与取消，不提供重发。
工作台显示实际留资结果，Rovi、侧栏和业务待办不将自动等待或历史草稿计作审核任务。
关闭自动模式时保留原有审核、明确发送和人工登记流程。页面与结果接口均只读，不触发发送。
知识资料确认使用独立的请求中状态，提交时同时锁定确认、勾选和取消；Escape 不会关闭正在提交的确认区，失败后恢复与勾选状态一致的控件。

自动模式「跟进中」与工作台待自动跟进人数使用同一消息归属：仅有待自动处理消息的客户，包含已留资后的新问题；
仅有已发出或历史记录的客户保留在「全部 / 已留资」。同一客户账号的普通消息例外已进入人工接管时不再重复计数，
未知发送结果仍单独保留核实任务。窄屏工作台标题不压缩到工作现场摘要之下，摘要在剩余空间收缩或换行。


### 自动模式获客结果登记表（2026-11-02）
沿用 Operate 的中性色、紧凑控件和分隔线，不新增视觉主题或 token。默认不展开聊天或编辑器；每行直接展示客户与联系账号、实际手机/微信、当前需求、来源任务、销售接手状态和下一步。勿扰和待处理问题保留在行内，待处理问题提供记录入口；已接手不等于问题已解决。只有真实 confirmed 预约显示「预约已确认」，proposed 显示「试驾意向 · 待确认时间」，阶段名称本身不证明预约成功。

账号、来源任务、关键词与接手状态通过原生链接和表单筛选，每页 50 位。全选仅作用于本页已留资客户，数量实时显示；未留资客户没有批量勾选框。销售姓名、分配销售、标记已接手、导出所选和退回待接手位于同一批量操作区。销售接手是独立的人工作业记录，不改变小红书账号归属，也不发送消息；批量写入按门店和版本校验，冲突不应展示为成功。请求期间锁定选择、销售输入和批量按钮，状态区显示进度或明确错误，写入成功后重新读取持久化状态。CSV 仅导出所选客户，并保留公式注入防护。

「对话摘要」默认折叠，以 aria-expanded / aria-controls 关联展开区域，展示最近客户原话、最近确认已发送回复、下一步与实际接手时间；草稿不充当已发送证据。完整记录通过显式 record=1 入口保留，互动通知另有入口；关闭自动模式时原有会话审核与人工发送流程保持不变。≤700px 将表格行改为带标签的堆叠字段，保留来源、下一步、勾选和摘要入口。无结果时区分尚无留资与筛选为空，并提供自动跟进或清除筛选的下一步。

本轮视觉证据位于 `.impeccable/review/contact-results-desktop.png`、`contact-results-mobile.png` 和 `contact-results-mobile-summary.png`；这些是本地模拟数据的界面检查，不证明生产获客或真实交接成功。最终复核结论见 `docs/design-review/contact-results-review.md`。本次仅补充行为与组件模式；§2 的历史 token 数值与当前 `DESIGN.md` 存在先前漂移，仍以本文开头指定的 `DESIGN.md` / workspace 源码为视觉权威，不在本轮改写无关数值。
