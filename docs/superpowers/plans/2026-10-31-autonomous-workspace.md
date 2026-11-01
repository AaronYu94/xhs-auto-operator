# Autonomous Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用户日常只需工作台与待我处理；以共享车型事实与参考图库支持可扩展内容工作。
**Architecture:** 保留 TypeScript SSR、现有路由与业务记录；先验收交互原型，再以独立任务契约接入现有 workflows。素材、任务与账号分离；图片生成新增 provider，发布仍经过现有能力与授权门槛。
**Tech Stack:** Node ≥24、TypeScript、SQLite、原生 HTML/CSS/JS，无新前端框架。
**Spec:** `.design/autonomous-workspace/INFORMATION_ARCHITECTURE.md`、同目录 DESIGN_BRIEF.md。

## Global Constraints
- 保留真实账号、历史数据、接口及权限，旧图片字符串列表兼容读取。
- 当前禁止实际自动发送/发布；原型不连接生产 API，不持久化用户图片。
- 不虚构运行、发布、车型细节、优惠或亲历体验。
- 工作模板可扩展，不能以有限模板 enum 封死自定义任务。

## Review Focus
- 不同年款/配置/颜色图片不得混用；素材测试覆盖相似车型筛选。
- 排程到执行期间政策到期：发布前校验有效期，转待处理。
- 网络中断、重复点击、进程重启：幂等任务创建、持久化进度、不重复发布。
- 未授权、未配置模型、只支持部分工具的账号：真实阻塞，不能显示自动完成。
- 导航折叠、窄屏、直接打开历史链接：仍能找到当前页和返回来源。

### Task 1: 信息架构与可操作样板
**Files:** `.design/autonomous-workspace/*`, `mock/autonomous/index.html`。
**Interfaces:** hash 页面 workspace / attention / vehicles / records / automation；内存任务和图片，无后端接口。
- [x] 固化两日常入口、辅助页面、引用关系和当前能力缺口。
- [x] 实现工作安排、自定义类型、任务详情、资料缺口、本地图片选择与角度标注（仅原型内存）。
- [x] 浏览器检查工作安排、政策确认、资料入口和 390px 窄屏图库。
- [ ] 本地图片选择端到端验收、素材处理后的空队列：自动文件选择受 Chrome 扩展权限阻挡，尚未宣称通过。

### Task 2: 车型参考资产模型与管理
**Files:** 新增 `src/operator/vehicle-assets.ts`；修改 `src/core/types.ts`, `src/db/schema.ts`, `src/server/api/ops.ts`, `src/server/pages/vehicles.ts`；新增 `test/unit/operator/vehicle-assets.test.ts`。
**Interfaces:** VehicleReferenceAsset {id, dealer_id, vehicle_id, source, view, exterior_color, interior_color, usage, provenance, revision, status}; listVehicleReferences(ctx, vehicleId, filter), addVehicleReference(ctx, vehicleId, input, actor)。与车型实体严格关联；vehicle_id 已承载年款/配置，不能再用自由文本猜车型。
- [ ] 写并运行失败测试：跨门店拒绝、旧 images 保留、同配置过滤、缺失视角返回缺口、重复导入不覆盖旧引用。
- [ ] 增加附加表、受控上传存储与服务端内容校验；旧字段通过只读兼容适配，不破坏历史。
- [ ] 实现图库与引用记录，来源/用途/视角可编辑；没有图片显示真实空状态。
- [ ] 运行聚焦测试、typecheck、迁移回滚演练并检查真实备份副本。

### Task 3: 可扩展内容任务与工作台
**Files:** 新增 `src/operator/content-jobs.ts`, `src/server/pages/work.ts`, `src/server/pages/attention.ts`；修改 `src/server/render.ts`, `src/server/pages/overview.ts`, `src/server/app.ts`；新增对应 unit/integration 测试。
**Interfaces:** ContentJob {id,dealer_id,instruction,template_key,vehicle_ids,account_ids,schedule,output_spec,publish_policy,state}; createContentJob(ctx,input,actor,requestId), getContentJob(ctx,id), listAttention(ctx,dealerId)。模板 key 可空，自定义 instruction 必填；已有 workflows 通过适配器执行，不新增另一个发布器。
- [ ] 测试幂等创建、计划仅保存不擅自执行、重启恢复、门店隔离、无模型/无账号阻塞、周期任务去重。
- [ ] 将自然语言转成可确认的结构化计划；未确定的关键事实成为待处理事项。
- [ ] 接入双日常导航与折叠辅助导航；历史链接不变，当前组自动展开。
- [ ] 运行 unit/integration/e2e；浏览器核验任务、结果与待处理之间的往返。

### Task 4: 参考图驱动的图文生成
**Files:** 新增 `src/providers/images/types.ts`, 选定供应商 adapter, `src/skills/content/image-generation/*`；扩展 `src/skills/content/post-generation/index.ts` 和内容审查；新增 provider 与编排测试。
**Interfaces:** ImageProvider.generate({prompt,references,outputSpec,requestId}) 返回已落地资产或明确失败；references 持久化资产 ID/版本，密钥只在服务端。先确定部署使用的实际供应商及其输入/费用约束，再实现 adapter；聊天中的 imagegen 工具不是产品后端。
- [ ] 测试缺参考图、角度不匹配、超时重试幂等、真实失败、不支持参考图的模型拒绝执行。
- [ ] 产物同时记录文案事实引用和图片来源；新图不能默认为真实车辆实拍。
- [ ] 车型外观检查与人工审查补位；不得声称生成模型能保证所有结构一致。
- [ ] 隔离真实调用验证生成/下载/预览；不发布内容。

### Task 5: 授权排程与正式迁移
**Files:** 修改 `src/skills/content/publishing/index.ts`、任务 scheduler 与 attention 适配；更新 ARCHITECTURE.md。
**Interfaces:** 沿用现有 publishNote 与审批策略；任务级 publish_policy 明确 draft_only / approval_required / explicitly_authorized，默认 draft_only。
- [ ] 测试价格政策发布前到期、账号权限变化、重复定时触发、结果不明不自动重发、人工取消。
- [ ] 完成两日常页的真实数据接入；按需资源页迁移，停止展示原型示例。
- [ ] 备份、完整测试、computer use 验收后部署。实际发布须另行获得用户明确授权，本计划不授予发布权限。

## Delivery status
本轮仅 Task 1；Task 2–5 是正式实现边界，不是已完成功能。工作区已有大量未提交修改，不能整体提交或覆盖线上来交付原型。
