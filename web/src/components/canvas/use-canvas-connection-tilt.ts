import { useLayoutEffect, type RefObject } from "react";

import { canvasConnectionTilt } from "@/lib/canvas/canvas-connection-tilt";

/**
 * 连线目标卡片在拖线悬停期间跟随指针倾斜，并移动高光位置。
 * React 只负责进入目标时的首帧（锁定的进入点），后续指针帧直接写 CSS 变量，不重渲染节点内容。
 * 系统“减少动态效果”或画布 no-motion 时清掉倾斜和高光。
 */
export function useCanvasConnectionTilt(nodeRef: RefObject<HTMLDivElement | null>, shellRef: RefObject<HTMLDivElement | null>, active: boolean) {
    useLayoutEffect(() => {
        const node = nodeRef.current;
        const shell = shellRef.current;
        if (!node || !shell || !active) return;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let frame: number | null = null;
        let pointer: { x: number; y: number } | null = null;
        const motionDisabled = () => reducedMotion.matches || Boolean(node.closest(".no-motion"));
        const clear = () => {
            shell.style.removeProperty("--connection-glare-x");
            shell.style.removeProperty("--connection-glare-y");
        };
        const update = () => {
            frame = null;
            if (!pointer) return;
            if (motionDisabled()) {
                clear();
                return;
            }
            // 量平直的外层节点：量正在旋转的卡片会把变换后的边界反馈进下一帧角度，边缘会抖。
            const rect = node.getBoundingClientRect();
            const tilt = canvasConnectionTilt({ position: { x: rect.left, y: rect.top }, width: rect.width, height: rect.height }, pointer);
            if (!tilt) return;
            shell.style.setProperty("--connection-tilt-x", `${tilt.rotateX}deg`);
            shell.style.setProperty("--connection-tilt-y", `${tilt.rotateY}deg`);
            shell.style.transformOrigin = tilt.origin;
            const [glareX, glareY] = tilt.origin.split(" ");
            shell.style.setProperty("--connection-glare-x", glareX);
            shell.style.setProperty("--connection-glare-y", glareY);
        };
        const move = (event: PointerEvent) => {
            if (!event.isPrimary) return;
            pointer = { x: event.clientX, y: event.clientY };
            if (frame === null) frame = window.requestAnimationFrame(update);
        };
        const syncMotionPreference = () => {
            if (motionDisabled()) clear();
        };
        window.addEventListener("pointermove", move, { passive: true });
        reducedMotion.addEventListener("change", syncMotionPreference);
        return () => {
            window.removeEventListener("pointermove", move);
            reducedMotion.removeEventListener("change", syncMotionPreference);
            if (frame !== null) window.cancelAnimationFrame(frame);
            clear();
        };
    }, [active, nodeRef, shellRef]);
}
