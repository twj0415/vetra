import type { ModalFuncProps } from "antd";

/** `App.useApp().modal` 的最小接口，避免直接依赖 antd 内部类型。 */
type ConfirmApi = {
    confirm: (props: ModalFuncProps) => unknown;
};

/**
 * 确认弹窗统一入口。
 *
 * 保留 AntD 确认框的原有外观，不挂内容弹窗的 `.app-overlay` 皮肤。
 * 调用方的 Promise/关闭语义不变。
 */
export function appConfirm(modal: ConfirmApi, props: ModalFuncProps) {
    return modal.confirm({
        centered: true,
        ...props,
    });
}
