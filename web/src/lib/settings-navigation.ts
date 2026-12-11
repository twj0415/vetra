import { appHref } from "@/lib/app-routing";
import { APP_EVENTS } from "@/constants/events";
import { settingsPath, type SettingsSection } from "@/constants/routes";

/**
 * 画布深层组件没有路由上下文出口时统一跳转到正式设置页，避免重新引入全局配置弹窗。
 */
export function navigateToSettings(options?: { section?: SettingsSection; continueCreation?: boolean }) {
    const to = settingsPath(options?.section, { continueCreation: options?.continueCreation });
    const event = new CustomEvent<{ to: string }>(APP_EVENTS.navigate, { detail: { to }, cancelable: true });
    if (window.dispatchEvent(event)) window.location.assign(appHref(to));
}
