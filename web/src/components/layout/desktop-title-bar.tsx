import { useEffect, useState, type MouseEvent } from "react";

import { desktopWindowControls, hasDesktopCustomFrame } from "@/services/desktop-window-frame";
import "./desktop-title-bar.css";
import { PRODUCT_NAME } from "@/constants/brand";

// Segoe Fluent Icons / Segoe MDL2 Assets 中系统标题栏按钮使用的字形。
const GLYPH_MINIMISE = "\uE921";
const GLYPH_MAXIMISE = "\uE922";
const GLYPH_RESTORE = "\uE923";
const GLYPH_CLOSE = "\uE8BB";

/**
 * Windows 无边框窗口的标题栏，挂在 AppProviders 根部，路由出错时仍可移动和关闭窗口。
 * 关闭按钮与系统关闭按钮共用桌面宿主退出路径。
 */
export function DesktopTitleBar() {
    const enabled = hasDesktopCustomFrame();
    const controls = desktopWindowControls();
    const [maximised, setMaximised] = useState(false);
    const [active, setActive] = useState(() => typeof document === "undefined" || document.hasFocus());

    useEffect(() => {
        if (!enabled) return;
        let disposed = false;
        let blurTimer = 0;
        const syncMaximised = () => {
            void controls
                ?.isMaximized()
                .then((value) => {
                    if (!disposed) setMaximised(Boolean(value));
                })
                .catch(() => undefined);
        };
        const handleFocus = () => setActive(true);
        // 焦点进入页面内 iframe 也会触发 window blur；下一拍用 hasFocus 区分真正离开窗口。
        const handleBlur = () => {
            window.clearTimeout(blurTimer);
            blurTimer = window.setTimeout(() => setActive(document.hasFocus()), 0);
        };
        syncMaximised();
        window.addEventListener("resize", syncMaximised);
        window.addEventListener("focus", handleFocus);
        window.addEventListener("blur", handleBlur);
        return () => {
            disposed = true;
            window.clearTimeout(blurTimer);
            window.removeEventListener("resize", syncMaximised);
            window.removeEventListener("focus", handleFocus);
            window.removeEventListener("blur", handleBlur);
        };
    }, [controls, enabled]);

    if (!enabled) return null;

    const handleDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
        if (event.target instanceof Element && event.target.closest(".desktop-title-bar-controls")) return;
        controls?.toggleOnCaptionDoubleClick?.();
    };
    const maximiseLabel = maximised ? "向下还原" : "最大化";

    return (
        <div className="desktop-title-bar" data-inactive={active ? undefined : "true"} {...controls?.dragRegion} onDoubleClick={handleDoubleClick}>
            <div className="desktop-title-bar-caption">
                <span className="desktop-title-bar-logo" aria-hidden="true" />
                <span className="desktop-title-bar-title">{PRODUCT_NAME}</span>
            </div>
            <div className="desktop-title-bar-controls">
                {/* 与系统标题栏一致，窗口按钮不进入 Tab 顺序；键盘用户仍可用 Win+方向键和 Alt+F4。 */}
                <button type="button" tabIndex={-1} className="desktop-title-bar-button" aria-label="最小化" title="最小化" onClick={() => controls?.minimize()}>
                    <span aria-hidden="true">{GLYPH_MINIMISE}</span>
                </button>
                <button type="button" tabIndex={-1} className="desktop-title-bar-button" aria-label={maximiseLabel} title={maximiseLabel} onClick={() => controls?.toggleMaximize()}>
                    <span aria-hidden="true">{maximised ? GLYPH_RESTORE : GLYPH_MAXIMISE}</span>
                </button>
                <button type="button" tabIndex={-1} className="desktop-title-bar-button is-close" aria-label="关闭" title="关闭" onClick={() => controls?.close()}>
                    <span aria-hidden="true">{GLYPH_CLOSE}</span>
                </button>
            </div>
        </div>
    );
}
