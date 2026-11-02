# 王总 (general manager) review

Scope: 工作台, 运行记录, 经营目标, 线索 list + 2 details, 研究情报, 系统记录 + 2 run details, Rovi panel.
Checked in my own tab (tab-1), light at 1440x900 and 1280x800, dark on 工作台 / 线索 / 经营目标. Read-only. Theme cookie set back to light.

## Top 5 (the things that most make this feel undesigned to me)
1. **The same number is different on every page.** For "how many buyers do we have", 工作台 says 发现 2 / 合格 0, the hidden 经营目标 stats say 发现 13 / 合格 11 *and* 合格线索 0 *and* 购车意向用户 0 (directly above a list of five people scored 87–100 "购车意向"), 研究情报 says 杭州X3 alone gave 12 合格 / 11 高意向, the 线索 list shows 13 rows and no count at all. "Things waiting for me" is 3 on 工作台 and Rovi, 8 on 经营目标. I can't trust any of it, and I can't tell which page is the real one.
2. **"全部完成" in big green on runs that got nothing.** Run wf_0mvxgopf (the X3 goal): 13 people found, 0 assigned, 0 DMs, "目标进度：能跟的客户 0", headline "全部完成". Run wf_0mvy61xp: "找到 0 位像要买车的", headline "全部完成", but the decision log for the same time says 2 likely buyers and two new leads were created. Its step list says 写私信草稿 ✓ 完成; the step log below says 已跳过. That's the exact opposite of telling me whether the AI earns its keep.
3. **The pages don't tell me what I most need to know: 8 of 13 leads are stuck because Rovi quoted offers that ended 9/30.** I only found that by opening 经营目标's collapsed stats, a lead detail, or row 1,000-something of 系统. On the 线索 list it's just a red 私信被拦下 eight times, with no reason. 工作台 doesn't mention it either. Nobody tells me "update the offers in 门店资料 and 8 messages can go out."
4. **The internal language comes through.** `platform_rules: 与本账号近期私信高度相似（相似度0.8963）` (lead detail, twice), `事实引用无效`, `线索密度40%，平滑密度26%`, `评分 46（候选），较上次 +46`, `100% 规则`, `dms_stock_export_2026-09-12 (fictional demo data)`, "3 Series" next to "3系", "Steer 动态" next to "Rovi". It reads like an engineer's log, not a report to a GM.
5. **The pages outside 工作台 are long dumps without a summary on top.** 系统 is **17,579 px** tall, and its section tabs (`nav.tabs`) have no styles at all: 8 links with 0 padding, 0 gap, body text colour, so they render as one word, "连接任务排班门店资料规则判断记录操作记录功能进度". It opens with a 63-row table where every row is the same "待复检 / 历史检测结果不代表当前连接 / 43天前". 研究情报 is **6,949 px**, and 63 of its 80 search-word rows are all zeros. The two sections I'd actually read (市场上在说什么 / 经营日报) sit at y≈6,464 and are both empty.

## Findings

### Cross-page (numbers, words, titles)
- [P0] Same metric, different values, no stated time window — all, light 1440 — 工作台 近30天获客 发现 2/合格 0; 经营目标 stats funnel 发现 13/合格 11 with a "当前 0" under every cell; same disclosure's 发现 block 候选线索 2/合格线索 0/高意向 0; "找到 0 位购车意向用户" directly above five rows labelled 购车意向 100/89/89/89/87; 研究情报 杭州X3 12/12/11; 运行记录 "13 位达到线索筛选条件". The likely cause is different windows (30 days vs all time vs today) and different definitions, but no label says so. — As GM, I quote these numbers to my boss. — Pick one funnel definition. Label every number with its window ("近30天", "累计", "今天"). On 工作台 add one line, "累计 13 位，其中 11 位已在 30 天前发现".
  Evidence: get_page_text on /workspace, /operations (disclosure opened), /intel, /workspace#history.
- [P0] Count of waiting work disagrees — 工作台 hero "有 3 件事", Rovi pill "3 项等你处理", 经营目标 "其中有 8 件事需要你处理". — Fix: one source (`navCounts`) for all three.
- [P1] Same state, three words — 线索 list row 拱墅区的阿木 says 私信已作废, its detail header chip says 私信待发, and its DM card says 已取消. Also 被拦下 / 被拦截 / 已拦截 are used interchangeably. — Fix: one label per outreach state everywhere.
- [P1] Page names don't match navigation — nav 研究情报 → topbar 情报; nav 运行记录 highlighted on /system → topbar 系统 (brief calls it 系统记录); run detail tab title 任务进度, topbar 经营目标执行 / 公开内容发现线索, while 运行记录 calls the same run "这周在杭州多找 10 个想买 X3 的客户". Browser tab format differs too: "驭客 · 工作台" vs "线索 · 驭客 Steer". — Fix: the nav label is the page title everywhere, with the same tab-title pattern.
- [P1] "演示数据" in topbar vs "模拟数据" tag on every lead row and every 最近几次搜索 row (13 + 24 repeats) — duplicated and named differently. Fix: rely on the topbar tag. Drop the per-row tag when the whole store is demo.
- [P1] Copy points to a page that no longer exists — 经营目标 Rovi box: "需要你点头的会放进「待我处理」". Fix: "…会放进对话里等你审核".

### 工作台 (/workspace#workspace) — baseline
- Works: one sentence of conclusion ("早上好，有 3 件事需要你处理") with one primary button, then a funnel, then follow-up speed. I read it in 10 seconds.
- [P2] Section heads aren't consistent even here: 近 30 天获客 / 跟进速度 are 14px, while 当前工作 / 执行状态 are 16px. Right column titles start at x=1018 (跟进速度) vs x=1043 (执行状态), a 25 px jog. Fix: one head size and one column edge.
- [P2] 跟进速度 shows "暂无" in large type, then "11" in large orange right under it. Two headline numbers that say opposite things. Fix: lead with "11 位超过 24 小时没联系"; drop 暂无.
- [P2] "今日产出 · 11/02" while the rest of the app's "today" isn't dated. Fine, but nothing tells me whether 2 条新增线索 is good. Add yesterday or the weekly average beside it.
- Dark mode: fine (checked; the violet hero and the bar both hold).

### 运行记录 (/workspace#history)
- [P1] No conclusion. It's a list of runs, each "已完成", with "耗时 0 秒" on runs that read 17–24 notes. "0 秒" looks fake to me. Fix: a top line like "最近 7 天跑了 5 次，带来 13 位客户，0 位已联系", and show "<1 秒" or drop duration.
- [P1] "账号内容计划 · 未记录产出摘要": a run with no result looks broken. Fix: say what it produced (e.g. "排了 6 篇") or "没有新内容".
- [P1] "刷新门店数据与账号状态 — 已结束 · 需检查" here, but 系统 → 自动任务 shows the same run as "成功". Also "需检查" with no "what" and no link to it. Fix: one status, and say what to check ("7 个优惠全部过期").
- [P2] Right rail "已暂停排期 9" / "经营目标 1" rows with chevrons are a different visual language from 工作台's 执行状态 card, even though they show the same block. Reuse the exact component.

### 经营目标 (/operations)
- [P0] The goal has no progress. "这周在杭州多找 10 个想买 X3 的客户 · 已启用 · 11/01 14:41 成功". It doesn't say how many of the 10 we have. The run detail says "能跟的客户 0"; 研究情报 says 11 high-intent from 杭州X3. Fix: put a progress column "0 / 10（13 位待确认）" plus days left this week, and drop the empty 说明 column (93 px wide, blank).
- [P1] Double heading + lede paragraph — topbar says 经营目标, then the page repeats "经营目标 返回工作台" (h2 16px at x=225), then a lede "定义经营目标，查看每次实际执行。审批、客户跟进与账号问题统一在工作台处理。" CLAUDE.md says this belongs in the 「?」. 工作台 has none of this. Fix: remove the inner h2 + lede.
- [P0] "运营统计与历史概览" disclosure is a second, conflicting dashboard. It holds a 5-tile strip, a 7-cell funnel, 6 account cards, 5 metric grids (内容/发现/触达/销售/账号) and "Steer 动态". Half the numbers contradict 工作台 (see cross-page), and "健康账号 6" sits next to six cards that each say "登录未检测". Its own intro says "当前待办请以工作台为准", which admits it's stale. Fix: delete it or reduce it to a "本周 vs 上周" table that uses 工作台's definitions.
- [P1] Steer 动态 block: rail-head starts at x=250 while every other head is at x=225 (25 px indent). It's titled "Steer" when the AI is called Rovi everywhere else. Its first five entries are the same "被拦下了：事实引用无效（「优惠6万」）…" truncated mid-word. Fix: group repeats ("5 条私信因优惠过期被拦下 → 去更新优惠"), rename to Rovi 动态, and align it to the 225 edge.
- [P2] 5 metric grids have no section heading element (plain text labels "内容", "发现"…) and ~40 numbers, most of them 0, with no comparison. Zero without "vs last week" tells me nothing.
- [P2] The Rovi goal box suggestion chips hard-code store-ish phrases ("这个月在杭州获取宝马X1线索", "下周为销售小王·杭州宝马排 3 篇笔记"). Check that they come from the store's data, not a template.
- Dark: renders correctly; the only accent in the funnel is 成交 0 in violet, which reads as a link.

### 线索 list (/leads)
- [P1] No count and no conclusion. "线索收件箱" with no number. 13 rows, 11 marked 优先跟进, 8 of those red 私信被拦下, all 43–48 days old. Fix: a one-line head like "13 位客户 · 8 位卡在私信被拦（优惠已过期）· 3 位等你审核", with that 8 clickable as a filter.
- [P1] The reason for 私信被拦下 isn't on the row. It only shows after a click. Fix: a short reason under the red label ("优惠已过期" / "和别的私信太像").
- [P1] Name printed twice per row: "西湖边的小鹿 · 杭州i3 35L白外红内…" and then again in the meta line "西湖边的小鹿 · 杭州 · 宝马 i3…". Fix: drop it from the meta line.
- [P1] Row heights alternate 63 / 71 px because "查看依据" wraps under the reason in some rows and not others (原因 col 190 px). The table looks ragged. Fix: put 查看依据 on its own line always, or as an icon.
- [P1] At 1280px the 原因 column collapses to **0 px** (hidden). The lead's reason disappears; 20 cells truncate (account names → "销售小王·杭…", sources → "评论《杭州i3试驾体验｜续航、空…"). Fix: let the quote column give up width, not the reason; show the account avatar + short name.
- [P2] Filter row: inputs/selects 36 px / 14px font, 筛选 button 32 px / 12px. They sit side by side and don't line up. Fix: match the 32 px control token for all of them.
- [P2] Intent score (100 / 89…) is shown on 经营目标 but not on the list I actually use. Show it.
- [P2] "宝马 3 Series" (English) next to "3系" elsewhere.
- Dark: OK; secondary text contrast 6.7–10:1.

### Lead detail (/leads/lead_0mu8jw8ha02971d2a22, /leads/lead_0mu8jw8hmcfbc980973)
- [P0] Internal code and raw float on the page: "下一步：私信被拦截：platform_rules: 与本账号近期私信高度相似（相似度0.8963），疑似群发模板" appears in the header and again in 发送前检查. Fix: run it through humanize: "这条和最近发的私信太像，要改写后再发"; never show 0.8963.
- [P1] The customer's name is the smallest heading on the page. 临平的小葵 is 14px/600, while section heads 私信 / 账号分配 / 线索操作 are 16px/600. The topbar subtitle "杭州宝马中心 · 宝马 3 Series · 杭州 · 首次发现 0…" is truncated at 280 px. Fix: name at page/item size, subtitle short enough to fit.
- [P1] The intent score, the one number I'd look at, is collapsed behind "▸ Rovi 的意向评分 ?". Once open, "意向 83" is grey 12px. Its 时效 line says "6/6 · 评分时信号距当时不足 1 天", but the comment is 44 days old now. Fix: show "意向 83（9/19 评）" in the header, and mark scores older than 7 days as stale.
- [P1] DM card shows "引用门店数据：优惠7万、截止日期9月30日" chip **and** "引用门店事实：优惠7万、截止日期9月30日" line, the same fact twice. Nothing warns that 9/30 has passed. Fix: keep one; flag an expired offer in red.
- [P1] Second lead: card meta "· 09/19 23:37" with a leading dot and no account name (the account is missing). Header chip 私信待发 contradicts the card's 已取消.
- [P2] Right column at 1440 is 4 separate cards (意向评分 / 账号分配 / 线索操作 / 跟进记录), each with its own border, padding and head. 工作台 uses rules and spacing instead. The 账号分配 "更换负责账号" button is a smaller, ghost style than the "登记成交" violet button right below it.
- [P2] Text under 私信: "当前发送能力尚未确认。可由负责账号在小红书 App里自己发。" ("App里" is missing a space; it's also a page explanation that belongs behind ?).

### 研究情报 (/intel)
- [P1] No conclusion at the top. "最近采集状态 / 5小时前 · 完成 / 检查账号连接" then a lede, then a heading crammed directly under it (no spacing). The h1 is 21px (off the 20px page token). Fix: lead with "最好的词：杭州X3有现车吗（42%）· 63 个词还没搜过 · 0 个预约".
- [P1] 80-row table, 63 rows all-zero ("搜过 0"). It's 4,700 px of zeros before the next section. Fix: show only the words searched; collapse "63 个待搜的词" into one line.
- [P1] The two sections I'd read are buried at the bottom (y≈6,464 / 6,677) and empty: "还没有研究结果", "还没有日报". "系统给的调整建议" has a "算一次" button and nothing else. Fix: put them on top with a clear empty state, or move them to 工作台.
- [P2] Category labels read oddly: "顺带扩出来的", "什么情况下买车", "正在准备买". Column names "系统看重 / 线索密度" need the ?. 预约/成交 is 0/0 in every row, so the column answering "did it bring customers?" says nothing. Say "还没有预约" once.
- [P2] 最近几次搜索 repeats "完成 模拟数据" on all 24 rows.

### 系统 / 系统记录 (/system)
- [P0] Section tabs unstyled: `<nav class="tabs">` (src/server/pages/system.ts:288) has no CSS, so it's display:block with 8 `<a>` at 0 padding, 0 gap, text colour rgb(27,26,34). It renders as one run-on word. Looks broken. Fix: use the existing view-tabs / segmented style.
- [P0] 17,579 px page that mixes seven jobs (connection test, run list, schedule, the whole 门店资料 editor with inventory/offer forms, scoring weights, do-not-contact list, decision log, audit log, unfinished features). Fix: split it, or at minimum put a status summary on top ("7 个优惠全部已过期 · 6 个账号登录未检测 · 自动执行已暂停") with links.
- [P1] Connection table: 63 rows (7 accounts × 9 capabilities), every one "待复检 / 历史检测结果不代表当前连接，请重新检测。 / 43天前". Fix: one row per account ("9 项都待复检 · 43 天前检测"), expandable.
- [P1] Internal source ids in English: "dms_stock_export_2026-09-12 (fictional demo data)", "group_brand_guideline_2026 (fictional demo data)"; decision log "线索密度40%，平滑密度26%", "100% 规则"/"48% 规则". Fix: humanize ("库存表 · 9/12 导入").
- [P1] All 7 offers "未生效/已过期". This is the root cause of the 8 blocked DMs, and it's a plain grey label in the middle of a form. Fix: say it as a warning at the top of the page and on 工作台.
- [P2] Help text under each section is long paragraphs ("找线索、写内容、处理回复这些活儿由系统按点自己跑…"). Most of them sit behind ?, but the page is still wordy.

### Run details (/system/runs/wf_0mvxgopf…, /system/runs/wf_0mvy61xp…)
- [P0] Headline "全部完成" (green, large) for runs whose outcome is 0 usable leads. The goal run ends with "目标进度：能跟的客户 0". The discovery run says "找到 0 位像要买车的", yet the decision log and audit log for 5 hours ago list 新增线索 刚毕业的阿哲 and 换车ing的大雄. Fix: the headline is the outcome ("找到 13 位，0 位能跟进：都还没分配"), and status is secondary.
- [P1] Step list says 写私信草稿 ✓ 完成. The step log below says 已跳过 (amber). Pick one.
- [P1] "生成 29 个搜索词，启用 78 个" / "生成 0 个搜索词，启用 83 个". I can't parse it. Fix: "新增 29 个搜索词（共 78 个在用）".
- [P2] Progress bar segments are near-black (not the violet accent used on 工作台). The disclosure shows two markers ("▾ ▷ 每一步的执行记录"). The step log has an empty 说明 column. The step log repeats the step list one-for-one.

### Rovi panel (opened on /leads at 1440)
- [P1] 404 px wide, 880 px tall panel with ~510 px of empty space between the single "私信审核 3" row (y≈225) and the shortcut chips (y≈753). "我刚做的" is present but hidden (0 height), even though Rovi did 30+ things in the last 17 hours, including blocking 5 DMs. Fix: show the last 3–5 actions, especially "我拦下了 5 条私信：优惠已过期".
- [P2] No page-specific action on 线索 (the brief says the panel holds "this page's AI actions"). On the leads page I'd expect "帮我把被拦的 8 条重写".

## What 工作台 does right that other pages should copy
- One sentence of conclusion at the top, with exactly one primary button. Every other page in my scope opens with a table, a lede, or a status line instead.
- Few numbers, each with a window ("近 30 天", "超过 24 小时") and a named next step ("等你审核"). Other pages show bare 0s and percentages.
- Rules and spacing, not nested cards. Sections line up on one left edge (x=225). 经营目标's Steer 动态 (x=250) and lead detail's four-card right rail break this.
- No internal words. 工作台 never shows a code, a float or an English id.
- Short. 工作台 is 926 px tall. 研究情报 is 6,949 px and 系统 is 17,579 px.
