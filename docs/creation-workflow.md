# 创作流程与文档入口

本页是创作页当前使用规则与后续开发的阅读入口。创作页、画布助手和专业能力的分类各自独立，不能把旧方案中的“模式”混用。

## 当前交互

- 创作页使用文本、图片、视频三种输入方式；模型和参数位于输入框底栏。图片、视频点击生成就是本次提交授权，文本 Agent 不创建媒体草稿。
- 画布助手通过生成建议进入现有确认和任务链；不能把创作页的直接提交规则套用于画布助手。
- 设计、短剧和通用创作共用工作区，不提供作品或会话级专业模式选择。节点和工具由真实实现、插件状态与授权决定。
- Pi Durable 是唯一助手执行运行时；Go 管业务轮次、操作授权与回执。断流先核对原回执，未知提交不能自动换号或重新生成。

这些是当前代码合同，不代表真实供应商、完整桌面交互或全部恢复场景已经验收。

## 阅读顺序

| 需要了解什么 | 文档 |
| --- | --- |
| 创作页输入、直接提交与恢复 | [三种输入方式的实现记录](refactor/creation-modes-implementation.md) |
| 助手权限、专业插件、技能与成果 | [底座快速说明](refactor/agent-foundation-overview.md)、[架构合同](refactor/agent-foundation-design.md)、[验收与限制](refactor/agent-foundation-rollout.md) |
| 官方 SDK 与 Durable 接入 | [Pi 复用矩阵](refactor/pi-official-reuse.md) |
| 后续交互工作 | [交互改进计划](refactor/creation-agent-interaction-plan.md)，涉及输入方式时以本页及三模式记录为准 |
| API 与持久化 | [HTTP API](content/docs/backend/http-api.mdx)、[数据库](content/docs/backend/backend-database.mdx) |
| 历史需求、设计、审查与逐批测试证据 | [归档索引](archive/index.md) |

历史草稿确认流程、模型设置弹窗和确认偏好方案保留供追溯，不能直接恢复为当前创作页需求。后续计划提出的新行为，实施前仍须核对当前入口、调用方和相邻测试。
