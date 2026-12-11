# Agent 底座落地计划与验收

状态：创作模式已退出运行面，设计、短剧与通用创作功能统一在现有工作区。基础代码与专项验证已完成；完整应用交互、恢复矩阵与真实模型验收仍未完成。本文的验收要求不等于全部通过记录。

配套说明：[架构概览](agent-foundation-overview.md)、[架构设计](agent-foundation-design.md)、[功能清单](agent-capability-decomposition.md)。

## 1. 实施约束

- 沿用 Pi Durable 唯一执行循环、Go 业务回合与 operations，保留 Provider、Protocol、自定义渠道和插件扩展。
- 创作、画布和作品共用全部已有功能，不再按平面设计、短剧或通用方向筛选，不保留固定通用模式的空壳。
- 展示名称、欢迎语、输入提示与文本建议由 `web/src/constants/creative-copy.ts` 提供。节点、菜单、工具、技能和权限沿用各自的业务配置。
- 文本/图片/视频生成方式、simple/professional 界面复杂度与 read-only/canvas/full-access 授权各自保留。
- 保留用户已有改动与业务数据，不使用真实工作区数据库做迁移实验，不自动提交、合并或发布。
- 新 API、数据结构与授权边界同步专题文档。开发中功能不得因取消模式被误开放。

## 2. 实施阶段

### P0：保留既有行为

盘点 19 个内置节点、菜单、图片动作、页面、operations、插件和技能入口。保留历史作品、画布、任务、成果和助手会话；不批量改写创作内容，不重发已提交的生成任务。

### P1：删除模式运行面

删除模式设置组件、API、状态存储、策略投影、三份预设与 Agent 回合中的模式快照。前端菜单、节点操作、作品页面和五类成果统一使用已有实现；Go 和宿主不再按模式筛选操作。

保留插件有效状态、界面复杂度与真实发布限制：script、media-conversion 和逐帧拉片仍未开放新建；文件夹、引用组和分镜组共用现有 frame。历史已有节点仍可维护。

数据库升级到 v27，删除旧模式表、回合模式字段和技能模式字段，保留业务数据。v23 仅保留迁移账本，不再产生模式初始化或回合结算副作用。旧程序回退需使用对应备份，不能只更换二进制。

### P2：插件上下文与任务技能

从已提交的 plugin_registry 装配有效插件说明，保留 v3 manifest、插件启用状态、精确依赖版本、循环与冲突校验。专业声明用于提供说明与技能，不再声明创作模式。

宿主按 profile、当前授权和插件上下文装配规则与工具呈现。技能根据当前任务、用户常用和明确选择加载，沿用固定版本读取；不全量注入全部技能。发现工具不扩大 Go 执行权限。

### P3：保留真实写入边界

任务目标准入校验节点存在、用户归属、当前画布与生成提议所属回合。画布结构校验与节点发布限制落在 canvasdocument；项目写入继续使用事务，保留真实工作流字段。

成果保留五种类型、追加版本、current/accepted 双指针、采用、CAS 与幂等。已采用成果按固定版本带入文本节点，不因原先创作方向拒绝交接；仍校验用户归属、目标版本和重复提交。

### P4：恢复与验收

验证取消模式后权限、任务、历史读取、采用、交接和插件管理仍正常。零模型替身、真实业务操作、真实模型验收与正式发布分别记录，不用局部测试代替完整验收。

## 3. 模块映射

| 责任 | 入口 | 调整 |
| --- | --- | --- |
| 展示文案 | `web/src/constants/creative-copy.ts` | 桌面工作区与官网演示共用的展示文案 |
| 设置与页面 | settings、create、canvas、projects | 移除模式选择与页面分流 |
| 节点与菜单 | node-registry、tool-registry、use-canvas-node-operations | 共用注册表，保留插件与发布状态 |
| 画布文档 | backend/internal/canvasdocument/ | 结构、标识和开发中节点校验 |
| 任务目标 | backend/internal/task/target.go | 归属、节点存在与提议回合校验 |
| 项目写入 | backend/internal/project/write.go | 保留事务与工作流，移除方向门槛 |
| 插件上下文 | backend/internal/plugincontext/ | 从已提交注册表装配有效专业说明 |
| 回合与授权 | assistantturns、operations、agentops | 删除模式字段与筛选，保留范围与操作权限 |
| 宿主 | context-assembly、operation-bridge、durable-session-owner | 消费插件说明与现有授权，不增加执行循环 |
| 成果 | artifact、creation-artifacts、handoff | 五类成果统一使用与交接 |
| 数据库 | local_schema_unified.go、schema.go | v27 清除模式结构，v23 仅留账本 |

## 4. 验收要求

以下为待逐项对照的完整验收范围，不表示均已运行通过。

| 场景 | 必须观察到 |
| --- | --- |
| 统一工作区 | 设计与短剧功能同时可用，无设置、对话或作品方向选择 |
| 展示配置修改 | 只改变名称和提示，不改变节点、工具或权限 |
| 跨方向连续任务 | 同一工作区连续创作，技能按任务加载 |
| 旧模式 API | 路由已删除，无前端请求和可写状态 |
| 19 类节点与旁路入口 | 搜索、粘贴、复制、批量与 Agent 共用真实发布限制 |
| 历史节点 | 内容与预览保留，可维护；开发中能力不被误开放 |
| 插件安装与依赖 | 安装不等于有效启用；缺依赖、版本冲突与循环明确报错 |
| 插件或技能中途不可用 | 阻止新依赖操作，原任务按合同回读，不自动安装或替换实现 |
| 只读与当前画布权限 | 伪造、嵌套写入与其他画布写入均被拒绝 |
| 用户归属 | 猜 ID、旧回执、跨对话引用不扩大权限 |
| 并发改稿与画布写入 | CAS 冲突，不覆盖用户新内容 |
| 成果采用与交接 | 固定源版本、目标 CAS、幂等，原稿更新不覆盖目标 |
| 生成参数变化 | 原提议不能执行用户未确认的新版本 |
| 已提交生成 | 不因统一功能重发、改参数或重复确认付费 |
| 未知生成回执 | 保留 unknown，不编造失败后自动重试 |
| 恢复与压缩 | 核验当前入口、授权和插件，不重跑旧副作用 |
| 停止与晚到写入 | 停止围栏有效，晚到调用不得继续写入 |
| 迁移或磁盘失败 | 真实报错，不用本地 UI 成功代替持久化成功 |
| 非法参数与截断 | 零写入，失败可追溯 |

恢复专项还需覆盖：Go 已写入但宿主未保存结果、Durable 完成但 Go 未结算、补充要求后的旧 intentEpoch、重复 requestId 与撤销并发、活动回合中插件停用与升级。

## 5. 本次验证记录

使用临时数据库、真实 React 组件和本地 API 替身；没有修改真实工作区数据库或调用付费模型。

| 目录 | 命令 | 实际结果 |
| --- | --- | --- |
| web | bun run build | TypeScript 与 Vite 构建通过；保留大 chunk 提示 |
| 仓库根 | bun test agent-host/context-assembly.test.mjs agent-host/system-prompt.test.mjs agent-host/operation-bridge.test.mjs | 22 通过，138 断言 |
| backend | go test ./internal/database -run '^TestUnifiedWorkspace\|^TestHostedCleanupCreatesRecoverableSQLiteBackup' -count=1 | 通过；清除旧结构、保留数据、v22 升级与重开，并回读升级前备份中的旧模式数据与列 |
| backend | go test ./internal/canvasdocument ./internal/task ./internal/canvas ./internal/project ./internal/artifact ./internal/plugins ./internal/skills ./internal/assistantturns ./internal/protocol | 九包通过，覆盖跨方向节点、任务目标和提议归属 |
| backend | go test ./internal/agentops -run '^(TestAssistantScopeAllowsOnlyVerifiedResources\|TestEmptyAssistantScopeDeniesExecution\|TestAssistantVisibleSetExcludesWorkspaceWideOps\|TestNilAssistantScopeDoesNotFilterCatalog\|TestReferenceBindingCatalogPermissionModes)$' -count=1 | 五项权限范围专项通过 |
| backend | go build ./... | 编译通过 |
| web | bun test test/canvas-unified-workspace.test.ts test/canvas-node-toolbar.test.ts test/canvas-toolbar-mode-switch.test.tsx | 20 通过，87 断言；跨方向菜单同时可用，保留开发中限制，无需旧模式 preload |
| web | bun test test/settings-hub.browser.test.ts -t 'unified workspace settings' | 2 通过，16 断言；明暗主题下全部设置分类无创作方向选择，也不请求旧模式 API |
| web | bun test test/creative-artifacts.browser.test.ts | 2 通过，20 断言；五类成果同时可选，保存回执重试、版本采用、交接幂等与目标冲突保护 |

## 6. 当前限制

- 全量 go test ./... 尚未通过：此前运行超时，存在 Windows 临时 SQLite 文件占用、旧迁移 fixture 缺表，以及 agentops 的 Windows 文件权限 0600/0666 断言差异。专项通过不能替代全量回归。
- 浏览器专项使用 API 替身，未启动完整应用做桌面端到端联调。
- libtv/implementation-p1 中旧模式 preload 与对应日志是先前验收归档，保留原始证据；当前工具栏测试直接执行，不再使用引用已删除模块的旧 preload。
- 未调用真实或付费模型，未做实际生成、创作质量与性能对比，不宣称质量或速度提升。
- 交接仍为已采用成果到文本节点的单向快照；完整图层、矢量编辑、任意插件成果 schema 与双向同步不在本次实现范围。
- 本次没有升级 Pi SDK、自动提交、合并或发布；用户原有模型、PSD 及其他工作区改动保留。
