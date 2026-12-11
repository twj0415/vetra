import { useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

export type CreationWelcomeItem = { title: string; description: string };

const ROTATION_INTERVAL_MS = 6000;

/**
 * 创作首页欢迎语：按固定间隔轮播 constants/creative-copy.ts 中的标题与说明。
 * 各条叠放在同一网格单元，容器高度取最长一条，切换时下方输入框不跳动。
 * 已有草稿、指针停在文字上或系统要求减少动态效果时停止轮播；非当前条目对读屏隐藏。
 */
export function CreationWelcome({ items, paused = false }: { items: readonly CreationWelcomeItem[]; paused?: boolean }) {
    const reducedMotion = useReducedMotion();
    const [index, setIndex] = useState(0);
    const [hovered, setHovered] = useState(false);
    const rotating = items.length > 1 && !paused && !hovered && !reducedMotion;
    useEffect(() => {
        if (!rotating) return;
        const timer = window.setInterval(() => {
            // 后台标签页不切换，回到页面时从当前一条继续。
            if (document.visibilityState === "visible") setIndex(value => (value + 1) % items.length);
        }, ROTATION_INTERVAL_MS);
        return () => window.clearInterval(timer);
    }, [rotating, items.length]);
    const active = items.length ? index % items.length : 0;
    return <div className="creation-chat-welcome-rotator" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
        {items.map((item, itemIndex) => <div key={itemIndex} className="creation-chat-welcome-slide" data-active={itemIndex === active || undefined} aria-hidden={itemIndex === active ? undefined : true}>
            <h2>{item.title}</h2>
            <p className="creation-chat-welcome-description">{item.description}</p>
        </div>)}
    </div>;
}
