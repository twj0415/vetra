import { useEffect, useLayoutEffect, useState } from "react";

import { cn } from "@/lib/utils";
import { holdDesktopSplashChrome } from "@/services/desktop-window-frame";
import { holdSplashScreen, isSplashBootPending, setSplashWordmark } from "@/services/splash-screen";
import { brandStudioLabel, useAppearanceStore } from "@/stores/use-appearance-store";

type FullScreenLoaderProps = {
    label?: string;
    detail?: string;
};

/**
 * 全屏加载页的画面是 index.html 里从第一帧就存在的启动页（#vetra-splash），这里只持有它并切换状态文案。
 * 启动页不存在时（测试或嵌入环境）退回一个仅供读屏的状态节点。
 */
export function FullScreenLoader({ label = "正在恢复工作区", detail = "同步账号、模型和作品数据" }: FullScreenLoaderProps) {
    const brandLabel = useAppearanceStore((state) => brandStudioLabel(state.appearance));
    const [hasSplash] = useState(() => typeof document !== "undefined" && Boolean(document.getElementById("vetra-splash")));
    // 加载页铺满窗口，桌面标题栏在它显示期间改用加载页底色。
    useLayoutEffect(() => holdDesktopSplashChrome(), []);
    useLayoutEffect(() => holdSplashScreen(label, detail), [label, detail]);
    useEffect(() => setSplashWordmark(brandLabel), [brandLabel]);
    if (hasSplash) return <div data-full-screen-loader hidden />;
    return <div data-full-screen-loader role="status" aria-live="polite" className="sr-only">{`${label}，${detail}`}</div>;
}

export function WorkspaceRouteLoader({ label = "正在打开页面" }: { label?: string }) {
    const [visible, setVisible] = useState(false);
    // 首次启动时页面代码还没到，继续由全屏启动页承接，内容区不再出现第二个 logo；之后的页面切换照常显示内容区加载态。
    const [bootHold] = useState(isSplashBootPending);
    useLayoutEffect(() => (bootHold ? holdDesktopSplashChrome() : undefined), [bootHold]);
    useLayoutEffect(() => (bootHold ? holdSplashScreen(label) : undefined), [bootHold, label]);

    useEffect(() => {
        const timer = window.setTimeout(() => setVisible(true), 140);
        return () => window.clearTimeout(timer);
        }, []);

    if (bootHold) return <section data-workspace-route-loader hidden />;
    return (
        <section data-workspace-route-loader className={cn("workspace-route-loader", visible && "is-visible")} role="status" aria-live="polite" aria-label={label}>
            <div className="workspace-route-loader-content">
                <span className="vetra-loading-logo is-compact" aria-hidden="true" />
                <span>{label}</span>
            </div>
        </section>
    );
}
