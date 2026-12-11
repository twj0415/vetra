import { Modal, type ModalProps } from "antd";
import type { CSSProperties } from "react";

import { cn } from "@/lib/utils";

// 用途：产品弹窗壳。消费 token 由内容自己负责。
// 统一挂 .app-overlay：面板底色、顶栏/底栏表面、毛边与投影都来自 --modal-* token，
// 业务弹窗不再各自覆盖 antd 的容器背景。接管 AntD Modal 的重复 flush 内边距。
const FLUSH_STYLES = {
    container: { padding: 0, overflow: "hidden" },
    body: { padding: 0 },
} as const;

export const APP_OVERLAY_CLASS = "app-overlay";

export type AppModalProps = ModalProps & {
    /** 内容自带外壳时去掉 AntD 默认内边距，避免每个业务弹窗复制同一套 styles。 */
    flush?: boolean;
};

export function AppModal({ flush = false, destroyOnHidden = true, centered = true, styles, rootClassName, ...props }: AppModalProps) {
    const mergeResolvedStyles = (resolved: unknown) => {
        const base = resolved && typeof resolved === "object" ? (resolved as Record<string, unknown>) : {};
        if (!flush) return base;
        const container = base.container && typeof base.container === "object" ? (base.container as CSSProperties) : {};
        const body = base.body && typeof base.body === "object" ? (base.body as CSSProperties) : {};
        return {
            ...base,
            container: { ...container, ...FLUSH_STYLES.container },
            body: { ...body, ...FLUSH_STYLES.body },
        };
    };
    const mergedStyles =
        typeof styles === "function"
            ? (info: { props: ModalProps }) => mergeResolvedStyles(styles(info))
            : mergeResolvedStyles(styles);

    return <Modal destroyOnHidden={destroyOnHidden} centered={centered} rootClassName={cn(APP_OVERLAY_CLASS, rootClassName)} {...props} styles={mergedStyles as ModalProps["styles"]} />;
}
