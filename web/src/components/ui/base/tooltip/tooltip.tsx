import { Fragment, isValidElement, type ComponentProps, type ReactNode } from "react";
import { Focusable, Tooltip as RACTooltip, TooltipTrigger, type Placement } from "react-aria-components";

import { cn } from "@/lib/utils";

/**
 * Tooltip — 气泡提示（自研，react-aria-components overlay）。
 *
 * - API 对齐 AntD Tooltip（title/placement/children），title 为空时不渲染浮层。
 * - 浮层定位、进出场、焦点管理由 RAC 承担（ADR-0008：复杂浮层以 RAC 为无障碍地基）。
 * - 样式只吃语义 token：bg-surface-strong（light #fff / dark #2a2a2a）+ text-foreground +
 *   border-border hairline，无裸色；motion 走 RAC 动画类 + motion-reduce 关停。
 * - 触发元素必须接住 RAC 下发的悬停和焦点事件，普通 span 接不住，提示会一直不出现。
 *   单个元素子节点（按钮、链接等）交给 RAC Focusable 直接接收；子组件需要转发 ref 并把 props
 *   透传到 DOM（antd Button、IconButton 都满足）。文字、片段等其它内容包一层可聚焦的 span。
 * - placement 映射 AntD → RAC（topLeft→top left …）。
 * 对标：AntD Tooltip；boardui base/tooltip。
 */

export type TooltipPlacement = "top" | "topLeft" | "topRight" | "bottom" | "bottomLeft" | "bottomRight" | "left" | "right";

const PLACEMENT_MAP: Record<TooltipPlacement, Placement> = {
    top: "top",
    topLeft: "top left",
    topRight: "top right",
    bottom: "bottom",
    bottomLeft: "bottom left",
    bottomRight: "bottom right",
    left: "left",
    right: "right",
};

// RAC 的类型只接受原生元素；运行时只要求子组件转发 ref 并透传 props。
type FocusableChild = ComponentProps<typeof Focusable>["children"];

export interface TooltipProps {
    title?: ReactNode;
    placement?: TooltipPlacement;
    /** 悬停延迟 ms（默认 350，贴近 AntD mouseEnterDelay） */
    delay?: number;
    className?: string;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    children: ReactNode;
}

export function Tooltip({ title, placement = "top", delay = 350, className, open, onOpenChange, children }: TooltipProps) {
    if (!title) return <>{children}</>;

    const trigger = (isValidElement(children) && children.type !== Fragment
        ? children
        : <span className="inline-flex" tabIndex={0}>{children}</span>) as FocusableChild;

    return (
        <TooltipTrigger delay={delay} isOpen={open} onOpenChange={onOpenChange}>
            <Focusable>{trigger}</Focusable>
            <RACTooltip placement={PLACEMENT_MAP[placement]} offset={6} className={cn("z-50 max-w-64 rounded-md border border-border bg-surface-strong px-2 py-1 text-xs leading-relaxed text-foreground shadow-md", "ra-pop-in", className)}>
                {title}
            </RACTooltip>
        </TooltipTrigger>
    );
}
