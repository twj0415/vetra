import { App } from "antd";
import copy from "copy-to-clipboard";

export function useCopyText() {
    const { message } = App.useApp();

    return async (value: string, successText = "已复制") => {
        try {
            if (await copy(value)) void message.success(successText);
            else void message.error("复制未成功，请选择内容后复制");
        } catch {
            void message.error("复制未成功，请选择内容后复制");
        }
    };
}
