/**
 * 启动页（index.html 的 #vetra-splash）从第一帧一直存在，React 加载页只持有它，不再各自渲染一份。
 * 这样启动链路里 Provider、工作区恢复和路由 Suspense 接力时，入场动效只播一次，文字不会反复闪现。
 * 持有期间根节点带 data-splash-hold，全部释放后由 splash.css 淡出。
 */
type SplashHold = { id: number; label: string };

const holds: SplashHold[] = [];
let nextHoldId = 1;
// 启动链路结束前（启动页还没真正淡出）挂载的加载态应继续持有启动页，而不是在内容区再画一个小 logo。
// 最后一个持有方释放后，若同一轮提交里没有新的持有方接上，才算启动结束。
let bootSettled = false;

function splashElement() {
    return typeof document === "undefined" ? null : document.getElementById("vetra-splash");
}

function prefersReducedMotion() {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function showLabel(label: string, detail?: string) {
    const splash = splashElement();
    const target = splash?.querySelector<HTMLElement>("[data-splash-label]");
    if (!splash || !target) return;
    splash.setAttribute("aria-label", detail ? `${label}，${detail}` : label);
    if (target.textContent === label) return;
    target.textContent = label;
    if (!prefersReducedMotion() && typeof target.animate === "function") target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
}

/** 显示启动页并把状态文案切到 label；返回的函数在加载页卸载时调用。启动页不存在时（测试环境）为空操作。 */
export function holdSplashScreen(label: string, detail?: string) {
    if (!splashElement()) return () => undefined;
    const hold = { id: nextHoldId++, label };
    holds.push(hold);
    document.documentElement.dataset.splashHold = "true";
    showLabel(label, detail);
    let released = false;
    return () => {
        if (released) return;
        released = true;
        const index = holds.findIndex((item) => item.id === hold.id);
        if (index >= 0) holds.splice(index, 1);
        const current = holds.at(-1);
        // 最后一个持有方释放时保留文案，让启动页带着它淡出。
        if (current) showLabel(current.label);
        else {
            delete document.documentElement.dataset.splashHold;
            if (!bootSettled) window.setTimeout(() => { if (!holds.length) bootSettled = true; }, 0);
        }
    };
}

/** 启动页仍处在首次启动链路中：此时的路由加载应接着持有启动页。 */
export function isSplashBootPending() {
    return !bootSettled && Boolean(splashElement());
}

/** 外观配置自定义品牌后，启动页品牌字跟随更新；新字不再播放入场。 */
export function setSplashWordmark(text: string) {
    const target = splashElement()?.querySelector<HTMLElement>("[data-splash-wordmark]");
    if (!target || target.textContent === text) return;
    target.replaceChildren(...Array.from(text).map((char) => {
        const span = document.createElement("span");
        span.textContent = char;
        span.style.animation = "none";
        return span;
    }));
}
