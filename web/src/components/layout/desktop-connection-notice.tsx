import { useSyncExternalStore } from "react";
import { Alert } from "antd";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";

export function DesktopConnectionNotice() {
    const state = useSyncExternalStore(desktopRuntimeSession.subscribe, desktopRuntimeSession.getState);
    if (state !== "recovering" && state !== "unavailable") return null;
    const recovering = state === "recovering";
    return (
        <div className="pointer-events-none fixed inset-x-3 top-3 z-[1090] flex justify-end">
            <Alert showIcon type={recovering ? "warning" : "error"} role={recovering ? "status" : "alert"}
                title={recovering ? "正在重连本地后端" : "本地后端未能恢复"}
                description={recovering ? undefined : "未确认的改动不视为已保存。"} />
        </div>
    );
}
