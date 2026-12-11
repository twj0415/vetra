import { X } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import type { ModalProps } from "antd";
import { AppModal } from "./app-modal";
import "./app-dialog.css";

export type AppDialogSize = "compact" | "standard" | "wide" | "full";

/** 尺寸只映射到 --modal-width-* token，业务不再自写 width。 */
const SIZE_WIDTH: Record<AppDialogSize, string> = {
    compact: "min(var(--modal-width-compact), calc(100vw - var(--space-6)))",
    standard: "min(var(--modal-width-standard), calc(100vw - var(--space-6)))",
    wide: "min(var(--modal-width-wide), calc(100vw - var(--space-6)))",
    full: "min(var(--modal-width-full), calc(100vw - var(--space-6)))",
};

export type AppDialogProps = {
    open: boolean;
    title: ReactNode;
    subtitle?: ReactNode;
    /** 宽度档位，映射到 --modal-width-*。 */
    size?: AppDialogSize;
    /**
     * 显式宽度逃生口：仅当档位无法表达既有版式时使用。
     * 新弹窗先选档位，不要写像素字面值。
     */
    width?: number | string;
    /** 底栏内容。表面与毛边由外壳提供，业务不再自画 border-top。 */
    footer?: ReactNode;
    /** 标题右侧、关闭按钮之前的操作。 */
    extra?: ReactNode;
    closeLabel?: string;
    /** 忙碌时禁用 Esc、遮罩与关闭按钮。 */
    busy?: boolean;
    /** 叠加预览等浮层接管 Esc 时可关闭本弹窗的键盘关闭行为。 */
    keyboard?: boolean;
    /** 遮罩点击是否关闭；缺省跟随 busy。需要"只有显式按钮才能关"的弹窗传 false。 */
    maskClosable?: boolean;
    onClose: () => void;
    afterClose?: () => void;
    /** 追加在 .ant-modal 上，用于业务级布局微调。 */
    className?: string;
    /** 追加在浮层根节点上（如 admin 主题的 .admin-modal-root）。 */
    rootClassName?: string;
    /** 追加在内容区上，用于内容自带滚动/内距的场景。 */
    bodyClassName?: string;
    /** antd 原生入场包装，仅用于保留既有动效。 */
    modalRender?: ModalProps["modalRender"];
    children: ReactNode;
};

/**
 * 全局三段式弹窗外壳。
 *
 * 标题必须交给 antd 的 title：antd 只在存在 title 时才给 role="dialog" 写
 * aria-labelledby，自绘顶栏会让整个弹窗失去可访问名称。这里把标题渲染进
 * antd 的 header，视觉由 app-dialog.css 接管。
 */
export function AppDialog({
    open,
    title,
    subtitle,
    size = "standard",
    width,
    footer,
    extra,
    closeLabel = "关闭",
    busy = false,
    keyboard = true,
    maskClosable,
    onClose,
    afterClose,
    className,
    rootClassName,
    bodyClassName,
    modalRender,
    children,
}: AppDialogProps) {
    const close = () => {
        if (!busy) onClose();
    };

    return (
        <AppModal
            open={open}
            flush
            closable={false}
            width={width ?? SIZE_WIDTH[size]}
            keyboard={keyboard && !busy}
            mask={{ closable: maskClosable ?? !busy }}
            onCancel={close}
            afterClose={afterClose}
            className={cn("app-dialog", className)}
            rootClassName={rootClassName}
            modalRender={modalRender}
            title={
                <div className="app-dialog-heading">
                    <div className="app-dialog-heading-copy">
                        <span className="app-dialog-title">{title}</span>
                        {subtitle ? <p className="app-dialog-subtitle">{subtitle}</p> : null}
                    </div>
                    <div className="app-dialog-actions">
                        {extra}
                        <button type="button" className="app-dialog-close" aria-label={closeLabel} disabled={busy} onClick={close}>
                            <X size={18} aria-hidden />
                        </button>
                    </div>
                </div>
            }
            footer={footer ? <div className="app-dialog-footer">{footer}</div> : null}
        >
            <section className="app-dialog-shell">
                <div className={cn("app-dialog-body", bodyClassName)}>{children}</div>
            </section>
        </AppModal>
    );
}
