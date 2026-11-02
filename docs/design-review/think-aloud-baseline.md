# Think-aloud remediation baseline

审计日期：2026-11-01（America/New_York）。本报告是代码、测试及既有观察的基线；不代表线上已验收。审计工作区：`/Users/aaronyu/.codex/worktrees/think-aloud-fixes/xhs-auto-operator`，固定提交 `63549f858eeb1ec0b394b730a40132a997314816`，Node v26.4.0。

## 证据与边界

- 线上观察来源：`docs/superpowers/plans/2026-11-01-think-aloud-findings.md`，记录了先前 yuke-ai.com Computer Use；本审计没有重新连接线上、读取配置/会话、发送消息或部署。
- 线上后端 SHA、前端构建版本、已部署 DM 二进制、生产配置是否启用、账号实例位置和会话健康均为 **未验证**。不能把线上功能不可用解释为代码不存在，也不能据此开启配置。
- Nodi 的恢复信息指向另一个脏主工作区，属于历史线索；本隔离工作区的 git HEAD 是上述固定提交。
- 审计开始时已有修改：`test/unit/server/{no-internals,run-view,workspace-operations}.test.ts`；未跟踪依赖链接 `node_modules`、`mock/shadcn-preview/node_modules`。审计期间另一个实现任务继续修改控制台文件；这些不属于本审计。
- 主协调者提供的基线结果（本审计未重复执行）：typecheck 通过；目标相关 55 测试通过；全量单测 1499/1500，已有失败为 `test/unit/server/lead-avatar.test.ts` 的 avatar fallback 断言。不能声称完整构建通过。

## F01–F22 初始分流

这是调查/交付分流，不是完成状态；具体线上表现沿用 findings 文档。

| 项 | 基线判断 | 后续范围 |
|---|---|---|
| F01 | 修代码 | 寻客入口与任务流程发现性 |
| F02 | 待复现；已有竞品规划代码 | 区分线上版本、目标解析和实际选词，不能重建引擎 |
| F03 | 待复现 | 地区范围与任务隔离，不能从全店词表推断串任务 |
| F04 | 修代码 | 可纠正的范围/词表预览 |
| F05 | 修代码 | 业务状态口径 |
| F06–F08 | 修代码 | 任务归因、结果/日期筛选 |
| F09 | 修代码 | 批量审核，独立于发送 |
| F10 | 修代码 | 审核/发送队列谓词 |
| F11 | 配置/部署/环境待核实；已有实现需加固 | 不确认是仅需部署；见下方能力审计 |
| F12 | 修代码 | 同一账号能力状态、原因和检查时间一致 |
| F13 | 已确认本地接收适配未实现 | 不能宣称自动收件；保留人工和聚光路径 |
| F14 | 既有识别实现；修展示并贯通验证 | 空样本不能证明识别缺失 |
| F15–F16 | 修代码 | 联系方式独立筛选、更正与审计 |
| F17 | 修代码 | 单账号日历筛选及范围保持 |
| F18–F19 | 修代码 | 运行记录组织与内部错误人话转换 |
| F20 | 数据未录入 + 修计数语义 | 图片数量不能推断产品、价格或库存 |
| F21 | 修代码前确认数据模型 | 车系层级与旧数据兼容 |
| F22 | 修代码 | 竞品目标与本店经营目录分离 |

复现应使用 `test/helpers/context.ts` 的内存 SQLite、ManualClock 与 `test/helpers/fixtures.ts` 的 seed helpers；现有 `fixtures/dealers/hangzhou-bmw-group.json` 是测试门店/账号数据来源，不能作为任何真实门店默认值。跨店、同店双账号、异地时区、未知账号、重复消息及空联系方式应分别构造。本审计没有新增 fixture，也未对真实客户造数据。

## 发送、发送确认、接收是三项独立能力

| 能力 | 已确认的本地实现 | 未验证/限制 |
|---|---|---|
| 发送单条 | `McpXhsProvider.sendMessage` 调用可选 dm_sender；`sendOutreach` 先审核及 guards；线索页已有独立确认发送按钮 | 不代表线上启用或平台当前可操作；没有真实发送验收 |
| 读回发送结果 | Go sender 提交后运行 `confirmSent`，未确认返回 SEND_UNKNOWN；provider 将 unknown 映射为非重试 REQUIRES_REVIEW | DOM 匹配的证据强度有缺口，见下方；不等于独立收件通道 |
| 收取新回复 | `listInboundMessages` 直接返回 dmFailure；默认 receive_messages UNAVAILABLE；发现未知 DM tool 则 REQUIRES_REVIEW，绝不调用 | `tools/xhs-dm-read/main.go` 仅支持 -probe，其他模式明确失败，没有消息输出/游标/幂等接入；不能称自动同步 |

发送 readiness 位于 `src/providers/xhs/mcp-provider.ts:1237`：要求可解析的账号实例、该账号 endpoint、非 Rednote、loopback endpoint、helper 可执行、对应 cookies 文件存在。它没有证明登录仍有效或成功发过消息；文件存在不能作为真实发送验收。DM-like tools 会阻止将未知工具当可信发送通道。`src/providers/xhs/index.ts:220` 默认不配置 sender，指定 sender 时必须同时有 data_dir。

发布脚本证据：`scripts/deploy.sh` 只有 setup/release/tls/domain/login-helper 分支，login-helper 只构建 visible-login；`deploy/server/release.sh` 构建前端并运行项目 build，再同步源码、重启；`scripts/xhs-mcp-fleet.sh` 只提供 build-login-helper。以上路径没有构建/安装 dm-send 或 dm-read 的步骤。源码上传不等于服务器具有可执行 sender。是否通过其他运维步骤安装过，**未验证**。

本报告不采信源码注释中“平台绝对不支持某接口”的概括为平台事实：未检查当前官方资料或服务商资格；这里确认的是本仓库实际接入的能力。

## 可复现的安全/证据缺口（待修，未操作生产）

1. `src/providers/xhs/dm-send.ts:69` 对没有回执的裸 SEND_OK 合成 `dm:${Date.now()}`，仍返回 sent；与必须有确认依据不符。`test/unit/providers/xhs-mcp-auth.test.ts:1015` 的 parser 测试只覆盖带 id 的 OK，没有裸 OK/矛盾退出码用例。
2. `tools/xhs-dm-send/main.go:313` 的 `confirmSent` 搜索全页面同文叶节点和空输入框，不记录发送前消息，也不要求匹配当前收件人的新增出站消息；缺少 DOM id 时合成收件人+时间。旧同文消息、非消息区域同文、乐观渲染的 pending/error 都未被排除。观察到文本并不自动构成远端接受的证据；当前测试替身不验证真实页面协议。
3. `src/skills/sales/outreach/index.ts:411` 在读取 APPROVED 后 await capability，发送前没有重新读版本/状态，也没有检查上次未知结果。页面在 `src/server/pages/leads.ts:487` 隐藏未知结果的按钮，但不是服务端阻止再次调用的证据。`test/unit/server/dm-send-outcome.test.ts:41` 仅渲染 HTML；没有覆盖重复请求、取消/编辑与发送交错。provider 实例 lane 只串行 helper，不替代业务去重或版本校验。
4. `src/server/pages/leads.ts:460` 将 unavailable、requires_auth、requires_review、过期/缺少检测统一显示“尚未确认”；已有具体失败不应伪装成未检查。该处是 F12 的实际最小展示缺口。

## 最小 T6 交付建议

先修单条发送的服务端未知结果拦截、同一 outreach 并发占用/状态与内容复核；拒绝无确认依据的 OK，并加对应契约测试。确认方法需要把新出站消息、目标会话与明确接受结果关联；无法确认就返回 unknown，不应靠合成 id 消除不确定性。然后复用现有 capability/确认发送入口统一状态显示，保留 SENT 与 SENT_MANUALLY 区分，不新建 UI 直连通道。

不要先开发批量发送或把 probe 包装成自动收件。收件实现是独立后续范围：真实协议验证、稳定消息 id/发送者/时间、游标与重放幂等、归属、接入现有 processInboundMessage 后再验收。部署配置与真实单条发送验证须在用户授权测试账号/收件人/文本后进行；本计划没有这项授权。

## 本审计运行的验证

| 命令 | 结果 |
|---|---|
| `node --test test/unit/server/dm-channel.test.ts test/unit/server/dm-send-outcome.test.ts test/unit/providers/xhs-mcp.test.ts` | 退出 0；33/33 通过 |
| `node --test test/unit/providers/xhs-mcp-auth.test.ts` | 测试摘要 52/52 通过；shell 退出 0；日志 `/tmp/xhs-capability-auth-test.log` |

这些是替身/内存数据库验证，证明现有接口与限制的本地行为，不证明 live 发送、读回或收件可用。未构建 Go 工具，未读取 secret/cookie/database，未修改生产配置。
