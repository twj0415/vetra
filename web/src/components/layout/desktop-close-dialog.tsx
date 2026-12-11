import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/ui/product/app-modal";
import { isNativeDesktopRuntime } from "@/lib/runtime-mode";
import { readDesktopCloseState, resolveDesktopClose, type DesktopCloseState } from "@/services/desktop-runtime";
import { desktopRuntimeSession } from "@/services/desktop/runtime-session";

export function DesktopCloseDialog() {
    const [state, setState] = useState<DesktopCloseState>({ state: "idle" });
    useEffect(() => {
        if (!isNativeDesktopRuntime()) return;
        const root = document.querySelector<HTMLElement>("#root");
        if (!root) return;
        const workspace = root;
        const originalInert = root.inert;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let attempt: { ticket: number; lifetime: AbortController } | undefined;
        let previousSave: Promise<void> = Promise.resolve();

        async function answer(ticket: number, lifetime: AbortController) {
            let decision: "saved" | "blocked";
            let epoch: number | undefined;
            try {
                const { prepareWorkspaceClose } = await import("@/services/desktop/prepare-workspace-close");
                const session = desktopRuntimeSession.capture();
                const signal = AbortSignal.any([lifetime.signal, session.signal]);
                signal.throwIfAborted();
                await prepareWorkspaceClose(signal);
                signal.throwIfAborted();
                epoch = session.epoch;
                decision = "saved";
            } catch {
                decision = "blocked";
            }
            if (lifetime.signal.aborted) return;
            // Rust owns the deadline; a reply racing expiry or cancellation is rejected.
            await resolveDesktopClose(ticket, decision, epoch).catch(() => undefined);
        }

        async function poll() {
            try {
                const next = await readDesktopCloseState();
                if (stopped || !next) return;
                if (next.state !== "saving" || next.ticket !== attempt?.ticket) {
                    attempt?.lifetime.abort();
                    attempt = undefined;
                }
                if (next.state !== "idle" && !workspace.inert) {
                    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
                    workspace.inert = true;
                }
                if (next.state === "saving" && !attempt) {
                    const current = { ticket: next.ticket, lifetime: new AbortController() };
                    attempt = current;
                    // Cancelled attempts do not authorize exit, but a durable write may still finish.
                    previousSave = previousSave.then(() => answer(current.ticket, current.lifetime));
                }
                if (next.state === "idle") workspace.inert = originalInert;
                const ticket = (view: DesktopCloseState) => "ticket" in view ? view.ticket : undefined;
                setState((current) => current.state === next.state && ticket(current) === ticket(next) ? current : next);
            } catch {
                // A missing host response cannot authorize a close; let the next poll observe expiry.
            } finally {
                if (!stopped) timer = setTimeout(() => void poll(), 200);
            }
        }

        void poll();
        return () => {
            stopped = true;
            clearTimeout(timer);
            attempt?.lifetime.abort();
            root.inert = originalInert;
        };
    }, []);

    if (state.state === "idle") return null;
    const draining = state.state === "draining";
    const failed = state.state === "blocked" || state.state === "timed_out";
    const title = state.state === "timed_out" ? "保存确认超时" : failed ? "有改动尚未确认保存" : draining ? "正在关闭工作区" : "正在确认保存";
    const returnToWorkspace = () => {
        if (!("ticket" in state)) return;
        void resolveDesktopClose(state.ticket, "cancelled").catch(() => undefined);
    };
    return <AppModal open title={title} zIndex={1100} closable={false} mask={{ closable: false }} keyboard={!draining} onCancel={returnToWorkspace}
        footer={draining ? null : <Button onClick={returnToWorkspace}>{failed ? "返回工作区" : "取消关闭"}</Button>}>
        {failed && <p role="alert">窗口未关闭。请检查未保存的改动，再试一次。</p>}
    </AppModal>;
}
