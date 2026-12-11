/** Windows 标题栏高度，与系统标题栏和窗口按钮的标准高度一致。 */
export const DESKTOP_TITLE_BAR_HEIGHT = 32;

type WebView2Window = Window & { chrome?: { webview?: unknown } };

let customFrame = false;

export type DesktopWindowControls = {
    dragRegion?: Readonly<Record<`data-${string}`, string>>;
    toggleOnCaptionDoubleClick?: () => void;
    isMaximized: () => Promise<boolean>;
    minimize: () => void;
    toggleMaximize: () => void;
    close: () => void;
};

let controls: DesktopWindowControls | undefined;

export function configureDesktopWindowControls(next: DesktopWindowControls) {
    controls = next;
}

export function desktopWindowControls() {
    return controls;
}

/**
 * 桌面宿主声明窗口是否无边框，网页据此绘制标题栏并让出顶部高度。
 * 自绘窗口只在 WebView2 宿主中生效。
 * 必须在应用首帧渲染前调用，页面布局和弹层偏移只在启动时读取一次。
 */
export function applyDesktopWindowFrame(config: unknown) {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const frame = config && typeof config === "object" ? (config as { windowFrame?: unknown }).windowFrame : undefined;
    customFrame = frame === "custom" && Boolean((window as WebView2Window).chrome?.webview);
    const root = document.documentElement;
    root.dataset.windowFrame = customFrame ? "custom" : "native";
    root.style.setProperty("--app-titlebar-height", `${customFrame ? DESKTOP_TITLE_BAR_HEIGHT : 0}px`);
}

export function hasDesktopCustomFrame() {
    return customFrame;
}

/** 让出标题栏后，贴着视口顶边定位的浮层（消息、通知）需要整体下移的像素。 */
export function desktopTitleBarInset() {
    return customFrame ? DESKTOP_TITLE_BAR_HEIGHT : 0;
}

let splashHolds = 0;

/**
 * 全屏加载页显示期间给根节点加 data-desktop-splash，标题栏改用加载页底色（--app-splash-bg）。
 * 两者都随明暗主题，深色加载页比页面底色更深，不跟随会在顶部留下一条色差。返回的函数在加载页卸载时调用。
 */
export function holdDesktopSplashChrome() {
    if (typeof document === "undefined") return () => undefined;
    splashHolds += 1;
    document.documentElement.dataset.desktopSplash = "true";
    let released = false;
    return () => {
        if (released) return;
        released = true;
        splashHolds -= 1;
        if (splashHolds === 0) delete document.documentElement.dataset.desktopSplash;
    };
}
