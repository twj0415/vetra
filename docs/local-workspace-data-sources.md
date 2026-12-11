# vetra 本地工作区数据源边界

桌面 profile 的目标不是把所有内容都塞进同一个存储，而是让每类数据只有一个明确的事实来源；浏览器缓存只承担展示加速或兼容降级，不承担云端同步语义。

| 数据域 | 本地事实来源 | 浏览器侧职责 | 云端同步 |
| --- | --- | --- | --- |
| 画布、项目、文件夹 | 本地后端 Go SQLite；服务不可用时保留用户 scope 隔离的 IndexedDB/localForage 缓存 | 首屏展示缓存、未提交草稿与操作记录；后端读取失败要显示错误并保留草稿 | 关闭 |
| 素材元数据 | Go SQLite `asset.Library`（`GET /assets?page=`、`POST /assets/batch`）；scoped IndexedDB 为本地缓存 | 展示缓存与未提交草稿；查询失败不得显示成空库 | 关闭 |
| 图片、视频、音频、模型二进制 | Go 资源服务的本地文件目录 | Blob/Object URL 缓存 | 关闭 |
| 模型渠道与 API Key | Go 工作区数据目录中的 `local-model-config.json` | Zustand 镜像与表单状态 | 关闭 |
| 生成任务、状态、日志 | Go 本地 SQLite | 查询缓存与实时展示 | 关闭 |
| 助手执行历史与检查点 | 官方 Pi Durable SQLite；Go SQLite 保存业务回合、权限及操作回执 | 历史投影、输入草稿与展示缓存，不另存执行账本 | 关闭 |
| 插件安装与启用状态 | 本地后端插件包、registry 及 SQLite 平台/用户状态 | scoped IndexedDB/localForage 保存安装信息镜像与本地配置；有效启用状态优先采用后端返回值 | 关闭 |

外部素材插件（例如 Eagle）不属于本地素材事实来源。本地素材选择器不会枚举、读取或写入这些来源；插件独立入口的能力以对应实现与权限为准，不能通过切换所谓 Hosted profile 恢复云端同步。旧内置 Agent 记忆表仅保留历史，不能视为当前助手的执行账本。

## 运行规则

- 桌面启动使用合成的 `local` 工作区身份，不读取登录态。身份规则在 `workspace.Service`：本地工作区投影为 `username=local`、管理员、已启用；HTTP JSON 仍由 `AuthUser` 输出。
- 本地上传优先调用本机 Go 资源接口；资源服务暂不可用时才退回 IndexedDB，且不设置 `pendingRemoteUpload`。
- `resource:<id>` 只表示本机 Go 资源，不代表 SaaS 或对象存储。
- 用户可在“存储设置”中选择其他磁盘并迁移完整数据目录，详见 [存储设置](storage-settings.md)。
- 参考素材对象存储由用户显式启用。只在渠道拒绝本地参考素材且要求公网 URL 时上传本次参考资源；这不是工作区云同步。
- Tauri 启动 `cmd/desktop-sidecar`，由它提供本机工作区 API。
- 后续新增功能必须先声明所属数据域及其事实来源，禁止在本地模式新增隐式云端回退。

## 本地任务事件

`waitForGenerationTask` 在调用方提供 `onTextDelta` 或显式启用 `useTextEvents` 时，通过 `/api/tasks/:id/text-events` SSE 接收文本任务事件；游标是递增事件 `id`，断线以 `?after=` 恢复。其他任务沿用状态查询与交付进度轮询，不把文本 SSE 写成全部任务的默认订阅方式。
