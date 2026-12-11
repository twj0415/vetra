import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Popover } from "antd";
import { useReducedMotion } from "motion/react";
import { Download, LoaderCircle, RotateCcw } from "lucide-react";
import { AppDialog } from "@/components/ui/product/app-modal";
import { Tooltip } from "@/components/ui/base/tooltip";

import { AppChangelogButton, APP_VERSION } from "@/components/layout/app-changelog-modal";
import { isNativeDesktopRuntime } from "@/lib/runtime-mode";
import { cn } from "@/lib/utils";
import {
    desktopUpdateActionLabel,
    desktopUpdateDetailLabel,
    desktopUpdateProgressLabel,
    desktopUpdateProgressPercent,
    formatDesktopVersionLabel,
    hasResumableDesktopUpdate,
    shouldShowDesktopUpdaterControls,
    userFacingDesktopUpdateError,
    type DesktopUpdateState,
} from "@/services/desktop-update";
import { useDesktopUpdate } from "@/hooks/use-desktop-update";
import DiagnosticsPanel from "@/pages/settings/diagnostics-panel";

import "./workspace-sidebar-update.css";

const AppChangelogDialog = lazy(() => import("@/components/layout/app-changelog-dialog").then((module) => ({ default: module.AppChangelogDialog })));

type UpdateStatusLine = { title: string; detail: string; percent: number | null; tone: "active" | "paused" };

function statusLine(state: DesktopUpdateState, persistBusy: boolean, percent: number | null): UpdateStatusLine | null {
    if (persistBusy) return { title: "正在保存工作区", detail: "保存完成后开始安装", percent: null, tone: "active" };
    switch (state.status) {
        case "checking":
            return { title: "正在检查更新", detail: "正在获取版本信息", percent: null, tone: "active" };
        case "downloading":
            return { title: state.totalBytes > 0 && state.downloadedBytes >= state.totalBytes ? "正在校验更新包" : "正在下载更新", detail: desktopUpdateDetailLabel(state), percent: state.downloadedBytes > 0 ? percent : null, tone: "active" };
        case "ready":
            return { title: "更新包已下载", detail: "安装前会保存当前工作", percent: null, tone: "active" };
        case "installing": {
            const title = state.installPrepared || state.phase === "restarting" ? "正在重启应用" : state.phase === "verifying" ? "正在校验更新包" : "正在准备安装";
            return { title, detail: desktopUpdateDetailLabel(state), percent: null, tone: "active" };
        }
        case "error":
            return hasResumableDesktopUpdate(state)
                ? { title: "下载已暂停", detail: desktopUpdateDetailLabel(state), percent, tone: "paused" }
                : { title: "更新失败", detail: desktopUpdateDetailLabel(state), percent: null, tone: "paused" };
        default:
            return null;
    }
}

export function WorkspaceSidebarUpdate({ collapsed, presentation = "inline", menuContainer }: { collapsed: boolean; presentation?: "inline" | "menu"; menuContainer?: HTMLElement | null }) {
    const reducedMotion = useReducedMotion();
    const updater = useDesktopUpdate();
    const { state, persistBusy, actionBusy, runtime } = updater;
    const [saveWarningOpen, setSaveWarningOpen] = useState(false);
    const [changelogOpen, setChangelogOpen] = useState(false);
	const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
    useEffect(() => {
        if (updater.canForceInstall) setSaveWarningOpen(true);
    }, [updater.canForceInstall]);
    const installed = formatDesktopVersionLabel(state.currentVersion || APP_VERSION);
    const developmentBuild = state.status === "disabled" && (runtime === "desktop" || isNativeDesktopRuntime());
    const latest = formatDesktopVersionLabel(state.latestVersion);
    const showControls = shouldShowDesktopUpdaterControls(updater.snapshot);
    const busy = persistBusy || actionBusy || state.status === "checking" || state.status === "downloading" || state.status === "installing";
    const percent = desktopUpdateProgressPercent(state);
    const resumable = hasResumableDesktopUpdate(state);
    const enabled = runtime === "desktop" && state.status !== "disabled";
    const actionLabel = !enabled ? (runtime === "desktop" ? state.error || "此安装包未启用自动更新" : "自动更新仅桌面端可用") : persistBusy ? "正在保存" : state.status === "available" ? "下载并安装更新" : showControls ? desktopUpdateActionLabel(state.status) : state.status === "checking" ? "正在检查更新" : state.status === "error" ? "重试检查更新" : "检查更新";
    const errorText = state.status === "error" ? userFacingDesktopUpdateError(state.error) : "";
    const updateLabel = updater.canForceInstall ? "保存未完成，点击查看处理方式" : state.status === "error" ? `${errorText.replace(/[。！，]$/, "")}，${resumable ? "点击继续下载" : "点击重试"}` : latest ? `${actionLabel} ${latest}` : actionLabel;
    const line = runtime === "desktop" && (showControls || state.status === "checking" || state.status === "error") ? statusLine(state, persistBusy, percent) : null;
    const elapsed = usePhaseElapsed(busy, persistBusy ? "saving" : `${state.status}:${state.phase ?? ""}`);
    const slow = elapsed >= 30 && (persistBusy || state.status === "installing" || state.phase === "verifying");
    const amount = state.totalBytes > 0 ? desktopUpdateProgressLabel(state) : "";
    const tooltip = line ? [line.title, amount, line.detail].filter((value, index, values) => Boolean(value) && values.indexOf(value) === index).join("\n") : updateLabel;
    const showBar = !persistBusy && ((state.status === "checking") || (state.status === "downloading") || (state.status === "installing" && state.phase !== "restarting") || (line?.tone === "paused" && line.percent !== null));
    const indeterminate = state.status === "checking" || (state.status === "downloading" && state.totalBytes > 0 && state.downloadedBytes >= state.totalBytes) || (state.status === "installing" && !state.installPrepared);
    const handleUpdate = () => {
        if (updater.canForceInstall) {
            setSaveWarningOpen(true);
            return;
        }
        if (state.status === "error") return showControls ? updater.downloadAndInstall() : updater.retry();
        return showControls ? updater.downloadAndInstall() : updater.check();
    };
    const statusContent = line ? <div className={cn("app-workspace-update-status", line.tone === "paused" && "is-paused")} role="status" aria-live="polite">
        <span className="app-workspace-update-status-title">{line.title}</span>
        <span className="app-workspace-update-status-detail">{line.detail}</span>
        {state.status === "error" && !showControls ? <button type="button" className="app-workspace-update-diagnostics" disabled={busy} onClick={() => void updater.retry()}>重试检查更新</button> : null}
		{state.status === "error" ? <button type="button" className="app-workspace-update-diagnostics" onClick={() => setDiagnosticsOpen(true)}>更新失败排查</button> : null}
        {slow ? <span className="app-workspace-update-status-detail">{persistBusy ? "仍在等待保存完成" : "耗时较长，请保持应用开启"}</span> : null}
        {showBar ? <UpdateProgressBar state={state} percent={percent} reducedMotion={Boolean(reducedMotion)} paused={state.status === "error"} /> : null}
    </div> : null;
    const menuStatus = line ? <div className={cn("app-workspace-update-menu-status", line.tone === "paused" && "is-paused")} role="status" aria-live="polite">
        <div className="app-workspace-update-menu-status-heading">
            <span className="app-workspace-update-menu-status-title">{line.title}</span>
            {line.percent !== null ? <span className="app-workspace-update-menu-status-percent tabular-nums">{line.percent}%</span> : null}
        </div>
        {showBar ? <span className="app-workspace-update-menu-track-trigger">
                <UpdateProgressBar state={state} percent={percent} reducedMotion={Boolean(reducedMotion)} paused={state.status === "error"} indeterminate={indeterminate} />
            </span> : null}
        {state.status === "ready" || state.status === "error" ? <div className="app-workspace-update-menu-status-actions">
            <button type="button" className="app-workspace-update-diagnostics" disabled={busy} onClick={() => void handleUpdate()}>{state.status === "ready" ? "安装更新" : resumable ? "继续下载" : "重试更新"}</button>
            {state.status === "error" ? <button type="button" className="app-workspace-update-diagnostics" onClick={() => setDiagnosticsOpen(true)}>更新失败排查</button> : null}
        </div> : null}
        {slow ? <span className="app-workspace-update-status-detail">耗时较长，请保持应用开启</span> : null}
    </div> : null;

    const updateDetails = <div className="app-workspace-update-details" role="group" aria-label="更新详情">
        <div className="app-workspace-update-details-heading">
            <span>{line?.title || (showControls ? "发现新版本" : "版本信息")}</span>
            {line?.percent !== null && line?.percent !== undefined ? <span className="app-workspace-update-status-percent">{line.percent}%</span> : null}
        </div>
        <div className="app-workspace-update-details-version"><span>当前版本</span><span>{installed}{developmentBuild ? " · 开发版" : ""}</span></div>
        {latest ? <div className="app-workspace-update-details-version"><span>最新版本</span><span>{latest}</span></div> : null}
        {showBar ? <UpdateProgressBar state={state} percent={percent} reducedMotion={Boolean(reducedMotion)} paused={state.status === "error"} indeterminate={indeterminate} /> : null}
        {amount ? <span className="app-workspace-update-status-detail">{amount}</span> : null}
        {line?.detail && line.detail !== amount ? <span className="app-workspace-update-status-detail">{line.detail}</span> : null}
        {slow ? <span className="app-workspace-update-status-detail">{persistBusy ? "仍在等待保存完成" : "耗时较长，请保持应用开启"}</span> : null}
    </div>;
    const controlsContent = (
        <div className={cn("app-workspace-update", presentation === "menu" && line && "has-status", collapsed && "is-collapsed")} data-desktop-update-status={state.status} data-desktop-update-runtime={runtime}>
            {presentation === "menu" && line ? menuStatus : <>
                {presentation === "menu" ? <button type="button" className="app-workspace-update-version" onClick={() => setChangelogOpen(true)} aria-label={installed ? `当前版本 ${installed}，${developmentBuild ? "开发版，" : ""}查看更新日志` : "查看更新日志"}>
                    <span className="tabular-nums">{developmentBuild ? "开发版" : installed}</span>
                </button> : <AppChangelogButton className="app-workspace-update-version" showIcon={false} showVersion version={installed} versionClassName="tabular-nums" ariaLabel={installed ? `当前版本 ${installed}，查看更新日志` : "查看更新日志"} />}
                {presentation !== "menu" || showControls ? <Popover open={collapsed && Boolean(line)} content={collapsed ? statusContent : null} placement="rightBottom" arrow={false} rootClassName="app-workspace-update-popover">
                <div className="app-workspace-update-progress" role="status" aria-live="polite">
                    {!line ? <span className="sr-only">{updateLabel}</span> : null}
                    <Tooltip title={presentation === "inline" ? tooltip : undefined} placement="right">
                    <button type="button" className={cn("app-workspace-update-action", showControls && "has-update", busy && "is-busy")} disabled={!enabled || busy} onClick={() => void handleUpdate()} aria-label={updateLabel}>
                        {busy ? <LoaderCircle className="size-4 animate-spin" strokeWidth={1.8} aria-hidden="true" /> : state.status === "error" ? <RotateCcw className="size-4" strokeWidth={1.8} aria-hidden="true" /> : <Download className="size-4" strokeWidth={1.8} aria-hidden="true" />}
                    </button>
                    </Tooltip>
                </div>
                </Popover> : null}
                {presentation !== "menu" && !collapsed ? statusContent : null}
            </>}
        </div>
    );
    const hasUpdateDetails = Boolean(latest || line);
    const controls = presentation === "menu" && hasUpdateDetails ? <Popover content={updateDetails} trigger={["hover", "focus"]} placement="topRight" arrow={false} rootClassName="app-workspace-update-details-popover">
        <div className="app-workspace-update-details-trigger" tabIndex={line ? 0 : undefined} aria-label={line ? "查看更新详情" : undefined}>{controlsContent}</div>
    </Popover> : controlsContent;

    // Keep update monitoring and dialogs mounted when the footer menu closes.
    return (
        <>
            {menuContainer === undefined ? controls : menuContainer ? createPortal(controls, menuContainer) : null}
            {changelogOpen ? <Suspense fallback={null}><AppChangelogDialog open onClose={() => setChangelogOpen(false)} version={installed} /></Suspense> : null}
            <DiagnosticsPanel open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
            <AppDialog
                open={saveWarningOpen && updater.canForceInstall}
                title="保存未完成，是否仍然更新？"
                size="compact"
                onClose={() => setSaveWarningOpen(false)}
                footer={<>
                    <Button onClick={() => setSaveWarningOpen(false)}>返回处理</Button>
                    <Button type="primary" onClick={() => { setSaveWarningOpen(false); void updater.install(); }}>重试保存</Button>
                    <Button danger onClick={() => { setSaveWarningOpen(false); void updater.forceInstall(); }}>仍然更新</Button>
                </>}
            >
                <p>{errorText}</p>
                <p className="mt-3">更新会关闭并重启应用，尚未保存的修改可能丢失。</p>
                <p className="mt-3">你可以先返回处理，或重试保存。</p>
            </AppDialog>
        </>
    );
}

function UpdateProgressBar({ state, percent, reducedMotion, paused, indeterminate = false }: { state: DesktopUpdateState; percent: number | null; reducedMotion: boolean; paused: boolean; indeterminate?: boolean }) {
    const label = state.status === "checking" ? "检查更新进度" : "更新下载进度";
    return (
        <span
            className={cn("app-workspace-update-progress-bar", paused && "is-paused", indeterminate && "is-indeterminate")}
            role="progressbar"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={desktopUpdateProgressLabel(state)}
        >
            <span style={{ width: `${percent ?? (indeterminate ? 35 : reducedMotion ? 100 : 32)}%` }} />
        </span>
    );
}

function usePhaseElapsed(active: boolean, phase: string) {
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        setElapsed(0);
        if (!active) return;
        const started = Date.now();
        const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
        return () => window.clearInterval(timer);
    }, [active, phase]);
    return elapsed;
}
