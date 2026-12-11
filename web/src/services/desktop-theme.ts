import type { ThemeName } from "@/stores/use-theme-store";
import { isTauriWorkspaceDocument, setTauriWindowTheme } from "@/services/desktop/tauri-runtime";

/**
 * 把工作台主题交给桌面壳保存，下次启动在网页画出前就用对应的窗口底色和描边。
 * 与 index.html 首帧读取的 theme_store 同源；画布编辑器的独立主题不参与启动外观。
 * 保存失败（旧版壳、迁移中）只影响下次启动的第一帧，不打断当前操作。
 */
export function rememberDesktopStartupTheme(theme: ThemeName) {
    if (isTauriWorkspaceDocument()) void setTauriWindowTheme(theme, true).catch(() => undefined);
}

/** 原生窗口的明暗模式（Windows 无边框窗口的 DWM 描边、macOS 标题栏外观）跟随页面主题。 */
export function syncDesktopWindowTheme(theme: ThemeName) {
    if (isTauriWorkspaceDocument()) void setTauriWindowTheme(theme, false).catch(() => undefined);
}
