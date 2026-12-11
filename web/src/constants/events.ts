/**
 * 页面内跨模块通信的 window 自定义事件。名称统一用 `vetra:` 前缀，派发与监听都引用这里。
 *
 * 只在单个模块内派发和消费的元素级事件（例如 lib/canvas/canvas-live-viewport.ts 的视口预览）留在模块内；
 * 后端 SSE 的事件名属于 HTTP 协议，见对应的 services/api 模块。
 */
export const APP_EVENTS = {
    /** 侧栏折叠状态变化，detail: { collapsed: boolean }。 */
    sidebarCollapsedChange: "vetra:sidebar-collapsed-change",
    /** 没有路由上下文的深层组件请求跳转，detail: { to: string }，可取消。 */
    navigate: "vetra:navigate",
    /** 技能库变化，已打开的页面重新读取技能。 */
    skillsChanged: "vetra:skills-changed",
    /** 生成任务创建、状态变化、取消，detail: { task }。 */
    taskCreated: "vetra:task-created",
    taskUpdated: "vetra:task-updated",
    taskCancelled: "vetra:task-cancelled",
    /** 同一时间只展开一个模型选择器，detail: 选择器 id。 */
    modelPickerOpen: "vetra:model-picker-open",
} as const;
