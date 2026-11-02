# 刘老板 (new owner, first day) review

Method: built-in browser, own tab (tab-5), 1280x800 light, 375x812 phone, dark via `st_theme=dark` (restored to light). Read-only: I opened forms, dialogs, disclosures and 「?」 bubbles and saved or submitted nothing. One note: clicking 「添加小红书账号」 on /accounts sends a POST on the first click, because there is no form step. It came back 409 and nothing changed.

## Top 5 (the things that most make this feel undesigned to me)
1. **My cars are called four different names, and one page tells me I have 0 of them.** The sidebar says 车型资料. The page title says 在售车型. The first heading on that page says 车型素材 · 「0 款车型 · 0 张素材」. Over on 设置 the same cars are 「已录入 10 款车型」, the button there is 「打开车型库」 and a hint calls it 「车型」页. The 10 real cars are hidden in a closed disclosure, 「价格、配置与库存资料」, under an empty picture section.
2. **Adding my first Xiaohongshu account fails straight away.** On /accounts, 「添加小红书账号」 opens a dialog titled 「添加 小红书 账号」 (with stray spaces) that only says 「暂时无法完成连接 / 系统已尝试恢复」 and gives me 「继续连接」. All six accounts show 「自动检查中」 next to 「尚未检测」. The 重新登录 disclosure says 「当前服务未启用账号登录连接」 and also 「只需扫码并在手机上确认」, but it has no QR code and no button. Connecting accounts is my main first-day job, and I end up stuck.
3. **执行分工 is written in English and IT language.** I count 「Worker」 seven times on one empty page, plus 「授权」 and 「共享账号资源」 ×6. The dialog says 「说明供可用的模型参考；任务仍遵循现有技能规则与事实校验」. Nothing tells me how a Worker differs from Rovi or from my sales staff, and the page title has no 「?」.
4. **Help points to places that don't exist.** The price hint in 添加车型 says to set selling prices in 「系统 → 门店资料」, but there is no 系统 item in the sidebar. Rovi's goal box on 经营目标 says items go to 「待我处理」, a page that has been removed. 「整包导入门店资料」 opens /system, a page the sidebar never shows. On the phone, the 「?」 bubbles open 186px off the left edge of the screen, so I can't read them.
5. **Every page's frame looks a bit different, and inputs give me no feedback.** Coming from 工作台, the topbar title shrinks from 16px to 15px and moves 10px, and the search box grows from 30px to 36px tall. List pages hide the store name that detail pages show. Inputs are 36px tall with 14px text, but the buttons next to them are 32px with 12px text. The focus ring is a 3px `#EFEEF4` glow on white, about 1.1:1 contrast, so I can't tell which field I'm typing in. When a required field is empty, the browser shows its own native message, which reads 「Please fill out this field.」 in an English browser.

## Findings

### /login and no auth
- [P1] The login page ignores my light/dark choice. At 1280, the `st_theme=light` cookie was set, yet the page rendered dark because it follows the system setting. The page has no `data-theme`, since `bareLayout` doesn't apply the theme. I chose light and the very first page is black. Fix: apply `themeFromRequest` in `bareLayout`.
  Evidence: on /login, `document.cookie` was "st_theme=light", `matchMedia(dark)` was true and the page was dark.
- [P1] The intro text is IT language. It reads 「开发模式未设置控制台密码：填写姓名即可，姓名用于审计记录。」 With a password set, it reads 「…没有的用门店的控制台密码」. I don't know what 开发模式, 控制台 or 审计 mean. Fix: say 「输入您的名字，系统会记下是谁操作的」 and call the password 门店密码.
- [P2] The taglines don't match. The login footer says 「门店运营工作台」 and the sidebar brand says 「智能运营工作空间」. Pick one.
- [P1] After login, the banner on 设置 says 「控制台未设置登录密码：访问此地址的用户均可操作，请配置登录保护。」 and its 「?」 says 「请让搭系统的同事设置…」. As a new owner I have no such colleague and no button to fix it. Fix: say who to contact, or link to a page where I can set the password.
- [P2] The sidebar user icon's tooltip reads 「操作人：控制台 · 点击设置操作人」, so the operator's name is "控制台". Fix: show 「未登录」 or the name that was typed in.

### 设置 (/setup), 1280 light
- [P0] Different names for the same things. In one screen:
  - 「门店信息」 appears 4 times: tab, checklist chip, anchor, section heading.
  - Cars: chip 「在售车型」, anchor 「车型资料」, heading 「在售车型」, link 「打开车型库」.
  - Accounts: chip 「小红书账号」 + 「扫码登录」, anchor 「账号连接」, heading 「小红书账号」, button 「查看账号连接」, button 「管理账号」.

  This matters because I can't tell whether these are different things. Fix: one name each (门店信息, 在售车型, 小红书账号) used everywhere, sidebar included. Drop the anchor row, which repeats the checklist right above it.
- [P1] 「管理账号」 links to `/accounts#add-account`. "Manage" lands me on "add", which is not what I asked for.
- [P1] 「打开车型库」 and 「批量导入」 don't look clickable. They are 14px grey text with only a 1px bottom border, `#3A3A45` in dark mode, which is barely visible. Next to them, 「+ 添加车型」 is violet text, and everything else in the section is a bordered 32px button. Fix: make them `btn-ghost btn-sm` like 编辑 / 管理账号.
- [P1] The 「其他」 section puts 新增门店, 「整包导入门店资料」 (jargon, and it jumps to the hidden /system page) and the red 删除门店 in one row. Destructive and import actions sit together under a heading that means "misc". Fix: put 删除门店 in its own 危险操作 block and rename the import to 「从备份恢复门店资料」.
- [P1] The summary line 「资料配置已完成，运行前请检查账号连接」 uses 运行. Run what? It also sits beside a primary button even though nothing is wrong. Fix: 「资料齐了。下一步：确认每个小红书号已扫码登录」.
- [P1] The 私信方式 section has two hints that say nearly the same thing. One is 「设置审核后人工发送私信时使用的平台…」 and the other is a 4-sentence explanation. Keep the second one, shortened.
- [P1] The 「小红书账号 · 6 个账号」 row shows no status. It doesn't say how many accounts are logged in, which is the one thing I need to know here. Fix: 「6 个号 · 0 个已登录」.
- [P2] The page title has a 「?」 but no store name. The subtitle is hidden by `hideHead` for /setup. The detail pages (/vehicles/:id) show 「杭州宝马中心」 next to the title and list pages don't.
- [P1] The 门店电话 hint says 「填错就会一直报错的」. 报错 reads as "throws an error". It also marks phone and address as 选填 even though the same hints say Rovi can't answer customers without them. Fix: make phone recommended, with the wording 「建议填写：客户问电话时 Rovi 只报这个号码」.

### 添加车型 form (opened from 设置, not submitted)
- [P0] The price hint 「门店实际售价和优惠在「系统 → 门店资料」里维护」 points to a place that isn't in the navigation. The form also has no field for 当前售价 or 颜色/库存. I'm most afraid that Rovi will quote a wrong price, and I can't find where the real price goes. Fix: link to the vehicle card's 编辑资料, or add a 当前售价 field.
- [P1] Control sizes don't match. Inputs are 36px tall with 14px text, the textarea uses 15px text, and the 「添加」 button is 32px with 12px text. Tokens say 32/30px.
  Evidence: computed heights 36/36/84 and font sizes 14/15/12px.
- [P1] Focus is invisible. The border stays `rgb(230,229,237)` and the box-shadow is `#EFEEF4 0 0 0 3px` on a white background. Fix: use `--st-accent` for the border plus a 3px ring at 25% alpha.
- [P1] Validation is the browser default. There is no `novalidate` and no inline message, so an empty required field shows the native bubble, which reads 「Please fill out this field.」 in an English browser. Blurring a required field shows nothing. Fix: inline Chinese messages under each field.
- [P1] The fields don't help me enter numbers. 指导价 is a bare `type=number` with no placeholder, while dealers think in 万. The card shows 「¥52.99万」, but the form wants 元. 车型 and 年款 are empty with no example, while 配置 has a placeholder. Fix: placeholders like 「如 X3」「如 2026」, and enter the price in 万 to match how the card shows it.
- [P1] Clicking 「添加车型」 on 车型资料 jumps to /setup#vehicle-add, and the sidebar highlight moves from 车型资料 to 设置. I lose my place. Fix: open the form in place on /vehicles.

### 设置 on phone (375)
- [P0] The 「?」 bubbles open off-screen. With the 在售车型 bubble open, `.hint-body` sits at left −186px and is 293px wide, so about 64% of the text is cut off. Cause: `@media (max-width:720px){.hint-body{left:auto;right:-8px}}` in assets.ts:496 anchors the bubble to the right of a 「?」 that sits near the left edge. Fix: clamp it to the viewport (position fixed, left 16px, right 16px on phone).
- [P1] The topbar on phone drops the store switcher, the search box and the 演示数据 tag (all `0x0`). On my phone I can't see which store I'm in or that the data is demo data. Fix: keep at least the store name and the demo tag, for example under the title.
- [P2] 「资料配置已完成…」 starts at x=88 while the card content starts at x=35, so it looks like a stray indent.
- [P2] The banner text 「请配置登录保护」 wraps between 配 and 置. That's acceptable, but the banner takes 120px for something I can't act on.

### 设置 in dark mode
- [P2] Dark mode is mostly fine. Banner contrast is 12.9:1 and labels are 6.3:1. The text-links 打开车型库 / 批量导入 lose their only cue, the `#3A3A45` underline on `#18181D`. The amber banner background `#2C2418` looks muddy next to the cool greys.

### 执行分工 (/workers)
- [P0] English and IT language. The page says 「Worker」 seven times: toolbar, empty title, two 「新建 Worker」 buttons, dialog title, footnote. Elsewhere there are 「Fork Worker」 / 「复制 Worker」, the 「Workers 列表」 aria label, and on /accounts 「账号作为共享资源，可在 Workers 中授权使用」. The dialog says 「说明供可用的模型参考；任务仍遵循现有技能规则与事实校验」, and every account is labelled 「共享账号资源」. Fix: call it 「分工」 or 「岗位」, e.g. 「新建一个岗位：让 Rovi 专门负责找客户 / 写内容 / 跟进」. Drop 模型 / 技能规则 / 事实校验.
- [P1] The empty state has two identical 「新建 Worker」 buttons, toolbar and centre, 120px apart. Its link 「连接共享账号 →」 goes to the add-account flow, which fails (see 账号). The empty state has no Rovi, unlike every other empty state and 工作台.
- [P1] There is no page help. The title has no 「?」, so nothing explains how a Worker relates to Rovi, or why tasks are "手动发起" when the rest of the product runs on its own.
- [P2] Dialog: 「工作说明（可选）」 uses 可选 while 设置 uses 选填. Pick one.

### 账号 (/accounts) and adding an account
- [P0] The add flow opens on a failure (see Top 5 #2). The button POSTs immediately and comes back 409, so I see 「暂时无法完成连接」 with no reason and no next step except trying again. Fix: when login isn't available on this server, say so before I click, e.g. 「这台服务器还没开通扫码登录，请联系驭客」, and disable the button.
- [P0] The login status contradicts itself. The column says 「自动检查中」 for all six, and the inspector shows 「自动检查中 · 尚未检测 · 操作前会再次校验」 and then 「系统正在自动检查连接，无需手动操作」. Yet the page's own help promises 「没查过就写「登录未检测」」. Below that, 「历史运营评分 健康 100」 sits next to 0 DMs, 0% reply rate and 0 posts. Fix: show 「登录未检测」 as promised, and hide the score until there's data.
- [P1] There are two add buttons: 「添加小红书账号」 at top right and 「添加账号」 under the table. Counts read 「6 个号」 in the heading and 「共 6 个账号」 in the footer.
- [P1] The page help (5 sentences, ~130 chars) and the second hint repeat two sentences word for word (「每个号的登录各自独立…」「二维码只在弹窗里显示…」). The 「学习语言风格」 hint is rendered 6 times, once per account.
- [P1] The inspector uses native ▶ triangles for 重新登录 / 账号管理 / 账号资料与能力, while the rest of the console uses chevrons. 重新登录 opens to 「当前服务未启用账号登录连接」, which is IT language with no action.
- [P2] At 1280 with the inspector open, 负责人 「未设置负责人」 wraps to 2 lines in every empty row. Fix: show 「—」 with a 设置 link.
- [P2] On phone (375), the filters cut off as 「全部账」「全部类」, the search placeholder is cut, and the 客户 column is clipped at the edge.

### 车型资料 (/vehicles, /vehicles/:id)
- [P0] The page leads with the wrong section (Top 5 #1). The first heading is 车型素材 with a «0 款车型» count that only counts cars with pictures (`vehicle-reference-library.ts:35`). The 10 cars sit in a closed `<details>`, 「价格、配置与库存资料」. There are two primary buttons: 「上传素材」 and 「添加车型」. Fix: put the car grid first and open, with 添加车型 as the only primary button, and move pictures into each car.
- [P1] Pictures are offered 5 times on one card. On /vehicles/veh_…: the 「尚未添加车型图片」 placeholder, 车型素材 (again «0 款车型»), the 「车型图片素材 · 0 张」 box, 「管理图片素材」 and 「编辑资料与图片」. Editing is offered 3 times: 「编辑资料」「编辑资料与图片」「编辑车型资料与文案」. Fix: one 编辑 and one 图片 block.
- [P1] Hint wording. The image hint says 「这台电脑上的图片文件位置」, which means a file path and is IT language. The 介绍文案 empty state says 「或者在左边自己写」, but the left column is 事实, which isn't a text box.
- [P2] The card shows 「马力 184Ps」. The usual Chinese spec style is 「184 马力」 or 「184PS」.

### 经营目标 (/operations), goal box opened, not submitted
- [P1] The copy is stale. Rovi's bubble says items go to 「待我处理」, a page that no longer exists. The lede 「审批、客户跟进与账号问题统一在工作台处理」 is a paragraph on the page, which the help-behind-「?」 rule forbids.
- [P1] The title's 「?」 explains only the status columns (「目标状态描述目标本身…」). It doesn't say what a 经营目标 is or what Rovi will do with one.
- [P1] There are two goal boxes with different prompts. The page says 「例如：这个月在杭州获取宝马X1线索」 and the Rovi panel says 「说一个经营目标，如：本月多找 30 个 SUV 客户」. The goal input has no label (`aria-label` null), and the example chips say 「获取…线索」 where I'd say 「找客户」.
- [P2] The table's 「说明」 column is empty on every row.

### Topbar
- [P1] Search doesn't do what the placeholder says. The placeholder reads 「搜索线索、用户、车型」, but it only searches leads. Searching 「王」 (an account owner) and 「5系」 (a model I sell) both land on /leads with 「没有符合条件的线索」. Fix: search all three, or change the placeholder to 「搜索客户」.
- [P1] The topbar differs from 工作台. The title is 16px there and 15px elsewhere, at x=251 vs 241. Search is 30px tall vs 36px, at x=920 vs 928. The frame jumps when I leave the home page.
- [P2] The theme button has no tooltip (only an `aria-label`). I hover over everything and nothing appears. The 演示数据 tag does have a good tooltip, 「这里的线索、笔记和评论都是演示用的样例…」.
- [P2] Rovi panel at 1280x800: about 245px of blank space sits between 「私信审核 3」 and the shortcut chips. The panel doesn't help with the page I'm on, e.g. on 设置 it offers 找新客户 / 生成今日日报 rather than 「帮我检查门店资料」. It also says 「私信审核」 while 对话 says 「待你审核」.

### Sidebar
- [P1] The labels don't match the page titles. 车型资料 opens 在售车型. 线索 opens 「线索收件箱」 inside a group called 「客户」. 运行记录 goes to /workspace#history, while /system (which hints and 整包导入 link to) has no sidebar entry. 设置 has a 执行分工 tab, but nothing in the sidebar says it's there.
- [P2] Every sidebar link's tooltip just repeats its label (`title="线索"`), which adds nothing when I hover. Either explain the item or drop the tooltip.
- [P2] There are two badges for the same 3 items: 对话 shows 3 and Rovi shows 「3 项等你处理」, and the two don't link to each other.

### /setup?new=1 (new store form, not submitted)
- [P1] The placeholders don't match the real data. 营业时间 suggests 「如 09:00-18:00」 but the saved store says 「周一至周日 08:30-18:30」. 所属集团 defaults to 「新建」, which is confusing for a single store. 「已经有整套门店资料的备份？可以直接整包导入。」 is plain text with no visible link.
- [P2] The topbar still shows 「杭州宝马中心」 in the store switcher while I'm creating a new store.

## What 工作台 does right that other pages should copy
- **One sentence and one button.** It says 「早上好，有 3 件事需要你处理」 with a single primary 「开始处理」. 设置, 车型资料 and 执行分工 instead open on checklists, double primaries and repeated anchors.
- **Rovi is on the page as the subject,** in the greeting, telling me what it did. 执行分工 and the account-add failure have no Rovi and no human sentence.
- **Its numbers mean what they say** (近 30 天获客 funnel, 跟进速度). Other pages show contradictory numbers: «0 款车型» vs 10, 「健康 100」 vs 0 activity, 「自动检查中」 vs 「尚未检测」.
- **It speaks shop language** (私信审核, 等了 43 天). Copy those words, and remove Worker, 实例, 控制台, 审计, 模型, 技能规则 and 共享账号资源 everywhere.
- **Its sizes are consistent:** a 30px search box and a 16px title. The other pages should use the same topbar and the 32px control height.
