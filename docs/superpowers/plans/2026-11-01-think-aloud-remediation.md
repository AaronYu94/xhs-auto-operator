# Think-aloud Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 执行前按本环境实际可用 skill 解析名称；本轮仅编制计划，不启动实施或子代理。

**Goal:** 修复寻客、结果归因、消息处理、留资、内容账号视图及车型管理中的 22 项已观察问题或待验证缺口。

**Architecture:** 优先复用现有 Operator、查询规划、信号 provenance、CRM、发送适配和 server UI；React 工作台与服务端页面共享业务派生结果。先核实线上版本与调用链，再做向后兼容的筛选、读模型和必要数据补充，不重写业务引擎。

**Tech Stack:** Node.js ≥24、原生 TypeScript、SQLite、node:test；React/Vite 工作台与服务端 HTML 页面。

**Spec:** [完整问题与证据](./2026-11-01-think-aloud-findings.md)。此文件与 spec 一起交付执行者。

## Global Constraints

- Requires Node.js ≥24; runs TypeScript directly with SQLite.
- Use strict TypeScript, two-space indentation, single quotes, semicolons, explicit `.ts` imports, and `import type` for types.
- `ARCHITECTURE.md` 是绑定契约，公共 API 改动同步调用方、文档及所属模块 SKILL.md。
- Never assume a dealer, brand, city, model or account.
- 保留 production 拒绝 simulation、同步 SQLite transaction、ctx.clock 与门店时区规则；不将异步 provider 调用放进事务。
- Console 遵循 CLAUDE.md：内部标识、路径、英文错误及 provider 原文只进诊断，页面使用 humanize；解释按需展开，结论和下一步可见。
- 不覆盖现有未提交改动；先确认执行基线与任务归属，在隔离分支整合已批准依赖。不部署整包脏工作区。
- 真实客户不用于自动化测试；生产消息发送需用户明确授权具体测试收件人和内容。本计划不授权发送、修改生产配置或部署。

## Review Focus

1. 同一客户在多个任务重复出现：不重复建客户、不覆盖首次来源、不把重复命中算新增（T3）。
2. 任务/账号 ID 属于其他门店、旧书签带未知筛选值：不能串店或静默扩大范围（T3/T4/T7）。
3. 批处理期间消息被另一操作人审核、修改、发送：每条校验版本与当前状态，不重复动作（T5/T6）。
4. 客户已预约后补微信，或撤回/更正联系方式：不倒退阶段，保留来源和更正审计（T8）。
5. 东京/上海与美东跨日、旧账号归档、历史目标范围被修改：日期用门店时区，历史结果按运行快照（T2/T3/T7）。

## 阶段、依赖和交付

| 批次 | 内容 | 依赖 | 粗估工程人日（非承诺） |
|---|---|---|---|
| A | T0 基线、T1 状态、T2 寻客范围诊断；T6 发送可行性核查 | 无 | 3–5 |
| B | T3 归因、T4 队列、T5 批量审核 | T0/T1；T5 依赖 T4 | 6–9 |
| C | T7 单账号、T8 留资、T9 入口与计划预览 | T2/T3/T4 | 4–7 |
| D | T10 日志、T11 车型、T12 全流程验收 | 前述基础 | 4–6 |

基础整改约 17–27 工程人日；发送/收件通道若需外部集成，另行估算，不纳入此数字。T6 若证实仅配置缺失，完成隔离验证后可提前交付。按可独立验收的小 PR 合并，不要求一次性上线所有模块。

## T0 — 固定版本与可复现基线

**覆盖：** 所有问题，尤其 F02/F11/F13/F14。
**文件：** 新建 `docs/design-review/think-aloud-baseline.md`；只读当前 git、部署版本记录、构建产物及相关模块 SKILL.md。
**产物：** 每项的线上观察、本地实现、版本差异、复现 fixture、是否真正需要开发；不把线上缺失等同于代码缺失。

- [ ] 记录当前 HEAD、未提交文件清单、线上后端和前端构建版本。无法读到的部署证据明确写“未验证”，不据此更改生产配置。
- [ ] 对照 F01–F22 标记“修代码 / 需部署已有修复 / 配置受限 / 数据未录入 / 待复现”。准备脱敏的测试门店和两账号 fixtures。
- [ ] 阅读实际将修改的 acquisition、conversation、outreach、CRM、vehicle-brain 模块 SKILL.md；运行现有竞品和留资相关测试作为基线。
- [ ] 在基线文档记录命令、退出码、失败是否已有；提交仅这份文档，建议 `docs: record think-aloud remediation baseline`。

Run: `node --test test/unit/query-generation/competitor-goal.test.ts test/unit/operator/goal-parser.test.ts test/unit/nlu/conversation-nlu.test.ts test/unit/conversation/conversation.test.ts`

## T1 — 统一业务结果状态和错误文案

**覆盖：** F05、F12 的显示语义、F19。
**修改：** `src/server/pages/run-view.ts`、`src/server/workspace-operations.ts`、`src/server/pages/overview.ts`、`src/server/pages/system.ts`、`src/server/humanize.ts`、`frontend/src/main.jsx`。
**测试：** `test/unit/server/run-view.test.ts`、`test/unit/server/workspace-operations.test.ts`、`test/unit/server/no-internals.test.ts`。
**接口：** 扩展现有 `RunView` 增加 `outcome: 'pending'|'running'|'completed'|'partial'|'blocked'|'failed'|'cancelled'` 与 `outcome_label: string`。保持原 workflow status 不变，所有业务页使用统一派生字段。没有工作可做的 skip 不自动等于 blocked。

- [ ] 添加回归用例：搜索因认证失败跳过→blocked；搜索完成研究不可用→partial；正常无待处理项→completed；取消→cancelled；所有页面标签一致。
- [ ] 运行上述测试并确认新增断言失败，再统一派生逻辑和各页面调用；不存在/不完整的历史输出显示“结果未记录”，不补造 0。
- [ ] 把堆栈、路径和英文异常经过 `humanProblem`/`scrubInternals`；增加真实形状的错误 fixture，检查正文、title、tooltip 和前端摘要。
- [ ] 测试通过后提交 `console: unify business run outcomes`；Computer Use 对照目标列表、运行列表和详情三处。

Run: `node --test test/unit/server/run-view.test.ts test/unit/server/workspace-operations.test.ts test/unit/server/no-internals.test.ts`

## T2 — 验证并修复目标范围与实际选词

**覆盖：** F02/F03/F04/F22。
**修改：** `src/operator/goal-parser.ts`、`src/operator/workflows.ts`、`src/skills/acquisition/automotive-query-generation/{index,plan}.ts`、`src/skills/acquisition/lead-discovery/index.ts`；按核查结果补 `src/domain/automotive-lexicon.ts`。
**测试：** `test/unit/operator/goal-parser.test.ts`、`test/unit/query-generation/{competitor-goal,selection}.test.ts`；新建 `test/integration/goal-query-scope.test.ts`。
**接口：** 复用现有 `GoalSpec`、`buildQueryPlan(ctx, dealer, goal)` 与 `planQueries`，保证 workflow 消费当前目标的查询集合。为本次 run 保存目标范围与实际 query IDs 的不可变快照，不用之后变化的门店词表重建历史。

- [ ] 复现“广西鸿蒙智行（含转写的问届/智届）”“浙江岚图”“浙江新能源”“本店车型与竞品比较”四组输入；测试明确省级目标不默认收缩为门店城市。
- [ ] 在假 provider 上记录搜索入参，断言只执行本任务已确认查询；预置惠州旧查询，确认不会因优先级高混入浙江任务。
- [ ] 若本地测试已通过，仅补完整 workflow 回归并定位部署/历史目标差异；不为通过已有用例重写解析器。未识别品牌必须显示需补充范围，不能静默回落本店品牌。
- [ ] 明确“搜索地域”与“门店可服务地域”是两件事；预览说明异地线索可能不达合格条件，保留现有地域评分契约。
- [ ] 运行测试通过并更新模块契约；提交 `acquisition: preserve goal search scope`。

Run: `node --test test/unit/operator/goal-parser.test.ts test/unit/query-generation/competitor-goal.test.ts test/unit/query-generation/selection.test.ts test/integration/goal-query-scope.test.ts`

## T3 — 任务归因、今日线索与结果计数

**覆盖：** F06/F07/F08。
**修改：** `src/server/api/leads.ts`、`src/server/pages/leads.ts`、`src/server/workspace-operations.ts`、`src/skills/acquisition/lead-deduplication/index.ts`、必要时 `src/db/schema.ts`、`src/core/types.ts`。
**新建：** `src/server/lead-task-results.ts`、`test/integration/lead-task-results.test.ts`。
**接口：** `getTaskLeadResults(ctx: AppContext, dealerId: string, workflowRunId: string): { lead_ids: string[]; new_lead_ids: string[]; repeated_lead_ids: string[]; unattributed_count: number }`。`/leads` 增加 `workflow_run_id`、`goal_id`、`discovered_from`、`discovered_to`，日期为门店本地日期，服务端转半开时间区间。

- [ ] 先检查现有信号 provenance 是否能表达重复命中；复用可证实关联。若不能，新增运行-信号关联表，唯一键 `(workflow_run_id, signal_id)`；不可只更新 query.goal_id。
- [ ] 添加 fixture：同客户两次任务命中、同任务多个信号、其他门店、无历史来源、跨日；断言去重、首次来源不变、重复不算新增。
- [ ] 实现任务卡→带范围线索列表→详情→返回列表完整导航；今日新增以入库时间而非原帖发表时间计算。
- [ ] 历史能回填的按证据回填；无法证明的标“历史来源未记录”，不按时间近似归因。计数与列表使用同一查询；在筛选前分页，不继承先截取 500 条再筛选的问题。
- [ ] 测试通过，验证迁移幂等和门店权限；提交 `leads: preserve task attribution and filters`。

Run: `node --test test/unit/dedup/provenance.test.ts test/unit/server/leads-inbox.test.ts test/integration/lead-task-results.test.ts`

## T4 — 拆分审核与发送队列

**覆盖：** F10/F12。
**修改：** `src/server/pages/conversations.ts`、`src/server/pages/leads.ts`、`src/server/rovi-js.ts`、`src/server/workspace-operations.ts`、工作台/Rovi 待办计数调用点。
**新建：** `src/server/message-queue.ts`。
**测试：** `test/unit/server/conversations-page.test.ts`、`test/unit/server/workspace-operations.test.ts`。
**接口：** `MessageQueueFilter = 'review'|'ready'|'sent'|'failed'|'needs_human'|'all'`；`messageQueueBucket(status: OutreachStatus, outcomeUnknown: boolean): 'review'|'ready'|'sent'|'failed'|'needs_human'|null`，`OutreachStatus` 使用当前 core 导出类型。未知发送结果进入 needs_human，不能进入可重试 failed。

- [ ] 为待审、已批准、系统确认发送、人工登记发送、阻断、未知结果编写映射断言；对话草稿同样按审核状态处理，不漏掉已有回复草稿。
- [ ] 实现统一队列谓词，工作台数量、Rovi 待办、列表和“下一位”都调用它；数量明确按消息还是会话计，页面统一用词。
- [ ] 已通过从待审移至待发；审核只处理当前项，下一位保留账号/任务筛选；旧 `filter=review` 只代表待审核，不继续兼容混合含义。
- [ ] 对不可用账号显示“需在小红书手动发送”；未知能力显示“发送能力待检测”，不要互相替代。
- [ ] 运行现有页面测试并提交 `conversations: separate review and sending queues`。

## T5 — 批量审核，逐条返回结果

**覆盖：** F09；依赖 T4。
**修改：** `src/skills/sales/outreach/index.ts`、`src/server/pages/conversations.ts`、`src/server/conversation-js.ts`、`src/server/conversation-css.ts`、`src/server/app.ts`。
**新建：** `src/server/api/outreach-batch.ts`、`test/integration/outreach-batch.test.ts`。
**接口：** `POST /api/outreach/batch-review`，body `{ dealer_id, items: [{ id, expected_updated_at }], action: 'approve'|'reject' }`；返回 `{ results: [{ id, status: 'applied'|'unchanged'|'conflict'|'blocked'|'not_found', reason?: string }] }`。每批最多 50 条，默认只选当前页；拒绝提交跨店 ID。

- [ ] 测试混合有效/失效/版本冲突、重复提交、越权 ID、超 50 条；断言审批不调用 provider.sendMessage。
- [ ] 服务端逐条复用现有审批和 guard，不绕过规则；批内失败不回滚其他已完成审核；对外 reason 人话化。
- [ ] 列表加入选择框、已选数量、批量通过/不发；预览客户、负责账号、消息摘要和阻断项；执行后成功项移走，失败项保留。
- [ ] 刷新或切筛选清空选择，避免隐藏选择跨范围累积；反复点击由服务端幂等保护。
- [ ] 通过 integration 和 Computer Use 的 3 条/混合状态测试后提交 `outreach: add batch review with per-item results`。

Run: `node --test test/unit/outreach/guards.test.ts test/unit/outreach/outreach.test.ts test/integration/outreach-batch.test.ts`

## T6 — 发送与收件能力核实及接入

**覆盖：** F11/F12/F13；核查可提前，发送 UI 依赖 T4。
**检查/必要修改：** `src/providers/xhs/{dm-send,mcp-provider,types}.ts`、`src/providers/xhs/README.md`、`tools/xhs-dm-send/main.go`、`tools/xhs-dm-read/main.go`、`src/skills/sales/outreach/index.ts`、`src/server/pages/{leads,conversations,accounts}.ts`。
**测试：** `test/unit/server/{dm-channel,dm-send-outcome}.test.ts`、`test/unit/providers/xhs-mcp.test.ts`。
**接口：** 复用现有 provider capability 与 sendMessage 契约，不新增绕开 guard 的 UI 直连通道。

- [ ] 核查发送工具是否构建/部署、配置是否开启、账号实例是否符合本地实例约束、真实检测如何标记能力；记录具体限制，不在页面暴露配置键。
- [ ] 分别验证“能发送”“能读回发送结果”“能接收新回复”；仓库存在工具文件不作为可用证据。先用测试替身验证接口，再在明确授权的测试收件人上验收真实通道。
- [ ] 成功必须具有 provider 确认依据；超时且结果不明→需要核实，禁止自动重试。明确未送达的可恢复失败才能重试，重试前重新跑现有 guards。
- [ ] 若已有通道可用，接入同一待发队列，分开“系统已发送”和“人工登记已发送”；若不可用，保留手工路径并清楚显示原因。
- [ ] 收件通道若不成立，保留人工录入与已有聚光入口；不得宣传自动同步。任何未来收件接入均复用现有 message 幂等与 conversation 处理。
- [ ] 第一版先验收单条；批量发送后续独立交付，要求按账号串行、逐条回执、可取消剩余项。提交 `messaging: align delivery capabilities and outcomes`，附可用/不可用证据。

## T7 — 内容日历单账号范围

**覆盖：** F17。
**修改：** `src/server/pages/content.ts`、`src/server/api/content.ts`；测试 `test/unit/server/content-page.test.ts`。
**接口：** `/content?account_id=<id>`；缺省为全部账号，历史账号单列可选，选择的账号必须归属当前门店。切周/待处理/已发布保留参数。

- [ ] 添加双账号同日内容 fixture，验证单账号只返回该账号；已归档账号历史内容可见；不存在/跨店 ID 不退回全店。
- [ ] 顶部添加账号选择及当前范围；页面计数、空状态与所有内容视图跟随范围。筛选不得悄悄改变“批量发布”等写操作范围，操作需显示实际对象。
- [ ] 跑 `node --test test/unit/server/content-page.test.ts`；浏览器验收切周、切视图、刷新和返回；提交 `content: add persistent account filtering`。

## T8 — 留资展示、筛选、补录和更正

**覆盖：** F14/F15/F16/F13 的手工消息衔接。
**修改：** `src/server/pages/{leads,conversations}.ts`、`src/server/api/leads.ts`、`src/skills/sales/conversation/index.ts`；保持 `nlu.ts` 既有识别逻辑，只有失败证据时调整。
**测试：** `test/unit/conversation/conversation.test.ts`、`test/unit/nlu/conversation-nlu.test.ts`；新建 `test/integration/lead-contact-workflow.test.ts`。
**接口：** `/leads?contact=any|phone|wechat|none` 独立于 stage。新增或复用联系人更新 API，入参 `{ phone?: string|null, wechat?: string|null, reason: string, expected_updated_at: string }`，未传字段不变，null 明确清除；清除不降低 CRM 阶段。

- [ ] 用虚构数据验证登记客户消息→提取 phone/wechat→保存来源消息→留资状态→列表徽标；核实已有实现后只补断裂处。
- [ ] 对话头部、线索行展示“已获手机/已获微信”；详情复用已有联系方式，支持来源和时间回查。列表默认不铺完整号码。
- [ ] 增加补录/更正表单、版本冲突处理与审计；测试只有微信、手机号同微信、已有预约、清除错误号码、重复消息、门店越权。
- [ ] `contact=any` 查实际字段，因此已预约客户仍能找到；拒绝把阶段相等作为“有联系方式”的判断。
- [ ] 跑测试通过，Computer Use 用测试门店验证完整链路后提交 `leads: expose and correct acquired contact details`。

Run: `node --test test/unit/conversation/conversation.test.ts test/unit/nlu/conversation-nlu.test.ts test/integration/lead-contact-workflow.test.ts`

## T9 — 新建寻客入口和可检查的计划预览

**覆盖：** F01/F04；依赖 T2。
**修改：** `frontend/src/main.jsx`、`frontend/src/steer.css`、`src/server/pages/overview.ts`、`src/server/rovi-js.ts`、`src/server/app.ts`。
**新建：** `src/server/api/goal-preview.ts`、`test/integration/goal-preview.test.ts`。
**接口：** `POST /api/goals/preview` 接受 `{dealer_id,text}`，调用既有 parser 与 buildQueryPlan，返回 `{spec,queries,warnings}`；不落任务、不启动搜索。目标创建复用现有接口，提交已确认范围并在服务器重新验证，不相信客户端生成词。

- [ ] 测试 preview 不写 workflow、不调用 provider；未知地区/品牌有明确 warnings；省级范围、竞品和本店混合目标均可检查。
- [ ] 工作台增加“新建寻客任务”；经营目标页创建入口移到列表之前；Rovi 跳转同一预览流程，避免两份业务实现。
- [ ] 展示地区、品牌/车型、建议用词和异地影响；支持回到输入修正与明确的词增删，保存目标的最终范围而非临时页面状态。
- [ ] 启动后定位本次任务并提供本次线索入口；浏览器验收后提交 `console: make prospecting plans discoverable`。

## T10 — 运行记录按业务结果组织

**覆盖：** F18/F19；依赖 T1/T3。
**修改：** `frontend/src/main.jsx`、`src/server/workspace-operations.ts`、`src/server/pages/system.ts`、`src/server/pages/run-view.ts`。
**接口：** 运行列表支持业务类型、T1 outcome、门店本地日期；一条摘要为“目标 / 状态 / 新增与重复 / 时间 / 下一步”。诊断日志留内部日志，不向普通 UI 输出原始堆栈。

- [ ] 顶部可筛选“寻客/内容/研究”和“需要处理”；长原因与步骤默认折叠，异常只保留一个可执行入口。
- [ ] fixture 验证无结果、受阻、部分完成三者区分；分页后筛选数量正确，过滤不只作用于最近 20 条内存记录。
- [ ] 跑 T1 相关测试和 no-internals；Computer Use 让用户从记录回答“完成了吗/产出多少/下一步做什么”；提交 `console: simplify business run history`。

## T11 — 车型资料语义与层级

**覆盖：** F20/F21/F22。
**修改：** `src/server/pages/{vehicles,setup}.ts`、`src/server/api/vehicles.ts`、`src/skills/operations/vehicle-brain/index.ts`、`src/server/vehicle-reference-library.ts`；仅确认需要持久化系列后改 `src/core/types.ts` 和 `src/db/schema.ts`。
**测试：** `test/unit/server/{vehicles-page,vehicle-lineup}.test.ts`、`test/unit/vehicle-brain/vehicle-brain.test.ts`。
**模型：** 先按已有 brand/model/year/trim 分组；额外系列采用可空 `series`，旧数据归“未分类”，不猜测。素材不能自动创建已在售、报价或库存事实。

- [ ] 页面分别显示“已登记在售资料”“有图片素材”“待补价格/库存”；从已有素材车型进入补资料表单，预填名称，价格库存仍需真实填写。
- [ ] 加品牌/车系或车型/年款筛选；配置归到同一车型下，避免把每个配置当一款不同车。
- [ ] 在寻客页选择竞品，无需先把竞品加到本店在售目录；添加在售品牌仍服从门店经营品牌设置。
- [ ] 测试多品牌、同名车型不同年款、旧记录未分类、只有素材没有库存、已归档车型；通过后提交 `vehicles: clarify catalog coverage and grouping`。

## T12 — 综合验收与上线准备

**覆盖：** F01–F22；测试 `test/e2e/console.e2e.test.ts` 和上述新增 integration。

- [ ] 每个任务先跑对应测试；最终跑 `npm run build`、`npm run build:frontend`、`npm run test:integration`、`npm run test:e2e`。记录结果；本计划编制阶段未执行这些命令。
- [ ] 在隔离测试门店 Computer Use 完成：创建竞品任务→确认范围→查看本次线索→批量审核三条→检查待发状态→登记虚构留资→预约后仍按联系方式筛到→单账号切周。
- [ ] 人工验证键盘焦点、复选框标签、批处理进度、空态与错误态、窄屏日历。提交 UI 截图作为验收证据，使用虚构客户数据。
- [ ] 发布前备份、验证 additive migration 与历史回填；旧程序兼容新增字段。回滚优先退代码，不删除新增归因/审计数据。
- [ ] 更新 ARCHITECTURE、模块 SKILL.md、已完成的 unfinished 注册项；记录准确后端/前端版本。部署仅纳入本次审核过的提交，按用户授权执行。
- [ ] 上线后用同一 22 项清单逐项复验；真实发送另有具体收件人授权且回读确认才算通过；没有通道的项记录为能力受限，不伪标完成。

## 完成标准与跟踪

每项最终写：修复提交 / 自动检查 / 浏览器操作路径 / 可见结果 / 未解决依赖。T0→全部；T1→F05/F12/F19；T2→F02/F03/F04/F22；T3→F06/F07/F08；T4→F10/F12；T5→F09；T6→F11/F12/F13；T7→F17；T8→F14/F15/F16；T9→F01/F04；T10→F18/F19；T11→F20/F21/F22。自查覆盖无遗漏；能力限制不能靠更名算修复。

### Task 13: Correct lead source discoverability after user rejection

User acceptance overrides the earlier completion claim: default leads remain visually mixed and the task/search source is not apparent. Correct this as one coherent UI/read-model change.

Requirements:
- Default /leads must visibly offer a task selector, with human task title and dealer-local execution time; preserve other filters, pagination and detail return scope. Only this dealer's tasks. Provide a visible search-term filter, scoped consistently with selected task. Do not require a pre-crafted URL.
- Each lead must prominently show its search term and originating/selected task with execution time; link to task or task-filtered leads. Multiple runs/hits must not silently display unrelated first-touch provenance when a task filter is selected. Show additional matches progressively. Use existing workflow_signal_hits and durable signal evidence; no invented historical associations or data migration guessed from current scope. Missing evidence must say 未记录任务 / 未记录搜索词, never infer 手动导入 merely from absent query.
- Simplify six competing columns into clear customer/intent, source-task, and follow-up/action regions. Primary identity and short quote visible, long evidence/account detail can be secondary or expandable. No source-hidden breakpoint; source must be visible at desktop, 1280px and mobile widths. Use existing design tokens and semantic controls. Preserve full quote access, contact facts, suppression and correct status/actions.
- Distinguish task-scoped results and all-task pool through heading/count/current-filter feedback, with clear reset. Tasks with same goal title must remain distinguishable by time. Avoid adding unrelated CRM features.
- Read ARCHITECTURE.md, CLAUDE.md and UI_DESIGN before edits. No production mutations, no sends. Synchronous SQLite and dealer boundaries required. Extend API/read model additively if needed.
- Meaningful tests: two tasks hitting same lead with different search terms; selected task displays matching evidence; historical unknown; task/search filters before pagination and correct counts; cross-dealer exclusion; clear/return filter preservation. Run focused tests and typecheck. Root performs default-page Computer Use and deploy.

### Task 14: Task-first lead page redesign approved through Impeccable

User explicitly requests redesign and confirmed default task-first workflow. Decision board ae7ae436 locked batches sketch, code-led. Read .impeccable/surfaces/src-server-pages-leads-ts.md direction contract and .impeccable/mocks/decision/batches.html first viewport reference. Replace page composition faithfully using existing tokens/shell, not a new brand.

- Default /leads shows stacked search task executions with human name, local time, real customer count and meaningful outcome. Most recent relevant task may be initially expanded as in approved sketch; selecting another opens its customers inline while other task rows remain compact. Task metadata appears once, not repeated on every customer row. URL-addressable selection; no client-only hidden complete datasets.
- Include relevant lead-acquisition goal runs even zero-hit/blocked runs; do not list unrelated maintenance work. Reuse existing business outcome/read models, no guessed success. Paginate tasks or otherwise bound work; do not compute every historical run and all customers N+1 over2703 runs. Distinct customer counts exactly match existing getTaskLeadResults membership semantics including retained legacy touched IDs, dealer-scoped. Label count vs filtered/open counts honestly.
- Short task toolbar: task name search, useful existing truthful task states only. Explicit secondary all-customer view retains access to unassigned historical sources and cross-task work. Existing links with workflow_run_id, goal_id, q, dates/contact/etc remain functional; don't silently lose requested scope. All-customer filters/details keep return scope. Default task browsing must not imply no leads when there are historical unassociated customers.
- Expanded task: compact customer/intent, specific search term, status/owner and next-action register. Primary needs and provenance visible; full quote/evidence on demand. Preserve all existing source correctness, contact facts, suppression/stage behavior, avatar and accessible customer link. No repeating task/time in every task-scoped row. All-customer view still exposes source task links.
- Progressive filters within results, explicit empty-task vs filtered-empty states and recoverable reset. Scope task search separately from customer search. Expand/collapse/task navigation keyboard accessible, works through native GET links without JS; mobile stack retains source/action. Keep light and dark modes and shared nav untouched.
- New-search CTA only links existing workspace prospect flow; no provider request until explicit existing action. Never send messages or mutate customer records from this page redesign. No production QA fixtures. No unnecessary schema migration.
- Read ARCHITECTURE.md, CLAUDE.md, docs/UI_DESIGN.md, and impeccable craft-floor.md immediately before UI edits. Update page-specific binding docs for final behavior; root/documenter owns DESIGN.md and sidecar.
- Meaningful tests for task selection/default, zero-hit acquisition vs maintenance, counts and pagination, cross-dealer exclusion, task search vs customer filters, legacy scope links/detail return, and source provenance preservation. Run focused suites and typecheck; root runs complete gate, two bounded UI inspection rounds, independent reviews and authorized deploy/merge.
