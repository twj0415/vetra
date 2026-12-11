import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useLayoutEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider, type DrawerProps } from "antd";
import zhCN from "antd/locale/zh_CN";

import { DesktopTitleBar } from "@/components/layout/desktop-title-bar";
import { WorkspaceBootstrapHydrator } from "@/components/workspace/workspace-bootstrap-hydrator";
import { FullScreenLoader } from "@/components/ui/aceternity/full-screen-loader";
import { getAntThemeConfig } from "@/lib/app-theme";
import { applySkinTheme } from "@/lib/skin-themes";
import { appQueryClient } from "@/lib/query-client";
import { canvasThemes } from "@/lib/canvas-theme";
import { useActiveTheme, useCanvasThemeStore } from "@/stores/canvas/use-canvas-theme-store";
import { applyAppearanceMetadata, useAppearanceStore } from "@/stores/use-appearance-store";
import { useUserStore } from "@/stores/use-user-store";
import { rememberDesktopStartupTheme, syncDesktopWindowTheme } from "@/services/desktop-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { desktopTitleBarInset } from "@/services/desktop-window-frame";

const ClientRootInit = lazy(() => import("@/components/layout/client-root-init").then((module) => ({ default: module.ClientRootInit })));

// 桌面自定义标题栏占用视口顶部；弹窗和左右抽屉从标题栏下方开始，遮罩仍铺满窗口。浏览器中该变量为 0px。
const titleBarTop = "var(--app-titlebar-height)";
const modalConfig = { centered: true, styles: { wrapper: { top: titleBarTop } } };
// 两个汉字的按钮不插空格（AntD 默认写成「删 除」，读屏也会读出空格）；已有按钮逐个关闭的写法与此一致。
const buttonConfig = { autoInsertSpace: false };
const drawerConfig = {
    styles: ({ props }: { props: DrawerProps }) => (props.placement === "top" || props.placement === "bottom" ? {} : { wrapper: { top: titleBarTop } }),
};

function ClientRootBoundary({ children }: { children: ReactNode }) {
    const authenticated = useUserStore((state) => Boolean(state.user));
    if (!authenticated) return children;
    return <Suspense fallback={<FullScreenLoader label="正在准备创作环境" detail="连接本地能力与模型配置" />}><ClientRootInit>{children}</ClientRootInit></Suspense>;
}

export function AppProviders({ children }: { children: ReactNode }) {
    const theme = useActiveTheme();
    const dark = theme === "dark";
    const appearance = useAppearanceStore((state) => state.appearance);
    const canvasScope = useCanvasThemeStore((state) => state.active);
    const canvasSurface = useCanvasThemeStore((state) => state.surface);
    const workspaceTheme = useThemeStore((state) => state.theme);
    // 消息和通知贴着视口顶边定位，需要随标题栏整体下移（默认 top 为 8px / 24px）。
    const titleBarInset = desktopTitleBarInset();

    // 启动时也同步一次：首次运行或外部改过保存文件时，以页面偏好为准。
    useEffect(() => rememberDesktopStartupTheme(workspaceTheme), [workspaceTheme]);

    useLayoutEffect(() => {
        const root = document.documentElement;
        root.classList.toggle("dark", dark);
        root.style.colorScheme = theme;
        syncDesktopWindowTheme(theme);
        applySkinTheme(appearance.activeSkin, theme);
        applyAppearanceMetadata(appearance);
        // 画布编辑器紧贴标题栏下方的是画布底色（含自定义外观）；其余页面由 CSS 回退到 --user-page-bg。
        if (canvasScope) root.style.setProperty("--app-titlebar-bg", canvasSurface ?? canvasThemes[theme].canvas.background);
        else root.style.removeProperty("--app-titlebar-bg");
    }, [appearance, canvasScope, canvasSurface, dark, theme]);

    return (
        <ConfigProvider locale={zhCN} theme={getAntThemeConfig(dark, appearance.activeSkin)} modal={modalConfig} drawer={drawerConfig} button={buttonConfig}>
            <DesktopTitleBar />
            <App message={{ duration: 3, maxCount: 3, top: 8 + titleBarInset }} notification={{ duration: 4.5, maxCount: 3, placement: "topRight", top: 24 + titleBarInset }}>
                <QueryClientProvider client={appQueryClient}>
                    <WorkspaceBootstrapHydrator>
                        <ClientRootBoundary>{children}</ClientRootBoundary>
                    </WorkspaceBootstrapHydrator>
                </QueryClientProvider>
            </App>
        </ConfigProvider>
    );
}
