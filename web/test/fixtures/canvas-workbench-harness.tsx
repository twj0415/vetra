import "../../src/styles/globals.css";
import "../../src/styles/workspace-product.css";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { App, Button, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { CanvasAssistantLauncher } from "../../src/pages/canvas/canvas-assistant-launcher";
import { CanvasAssistantWindow } from "../../src/pages/canvas/canvas-assistant-window";
import { CanvasFreeformEmptyState } from "../../src/components/canvas/canvas-empty-state";
import { CanvasNode } from "../../src/components/canvas/canvas-node";
import { CanvasNodeToolbar } from "../../src/components/canvas/canvas-node-toolbar";
import { CanvasNodePromptPanel } from "../../src/components/canvas/canvas-node-prompt-panel";
import { CanvasMediaVersionModal } from "../../src/components/canvas/canvas-media-version-modal";
import { CanvasZoomControlsSurface } from "../../src/components/canvas/canvas-zoom-controls-surface";
import { CanvasNodeContextMenu } from "../../src/components/canvas/canvas-context-menu";
import { CanvasOverlayLayerProvider } from "../../src/components/canvas/canvas-overlay-layer";
import { CanvasConnectionCreateMenu } from "../../src/components/canvas/canvas-workspace-overlays";
import { CanvasToolbar } from "../../src/components/canvas/canvas-toolbar";
import { CanvasTopBar } from "../../src/pages/canvas/canvas-project-top-bar";
import { useCanvasUpload } from "../../src/pages/canvas/use-canvas-upload";
import { useCanvasConnectionController } from "../../src/pages/canvas/use-canvas-connection-controller";
import { CanvasSidePanels } from "../../src/components/canvas/panels/canvas-side-panels";
import type { CanvasSidePanelActions, CanvasSidePanelId } from "../../src/components/canvas/panels/canvas-side-panel-types";
import { InfiniteCanvas } from "../../src/components/canvas/infinite-canvas";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { DEFAULT_DRAWING_ENGINE } from "../../src/lib/canvas/canvas-drawing-engine";
import { setActiveUserScope } from "../../src/lib/user-scope";
import { useCanvasAssistantWindowStore } from "../../src/stores/canvas/use-canvas-assistant-window-store";
import { useCanvasThemeStore, useCanvasThemeScope } from "../../src/stores/canvas/use-canvas-theme-store";
import { canvasThemes, darkCanvasWorkbenchColors } from "../../src/lib/canvas-theme";
import { useUserStore } from "../../src/stores/use-user-store";
import { useConfigStore } from "../../src/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type ContextMenuState } from "../../src/types/canvas";
import "../../src/pages/canvas/canvas-assistant-sidebar.css";
import "../../src/pages/canvas/canvas-workbench.css";

setActiveUserScope("canvas-window-a");
const query = new URLSearchParams(location.search);
useCanvasThemeStore.getState().setTheme(query.has("light") ? "light" : "dark");
const noop = () => {};
const noSelection = new Set<string>();
const noScriptScroll = {};
const imageFixture = (color: string) => "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><rect width="640" height="400" fill="${color}"/><circle cx="490" cy="112" r="46" fill="#ffd28f"/><path d="M0 390 210 125 385 340 490 210 640 380V400H0Z" fill="#27384e"/></svg>`,
);
const firstImage = imageFixture("#6c8cac");
const secondImage = imageFixture("#8d728e");
const imageNode: CanvasNodeData = {
    id: "sample-image", type: CanvasNodeType.Image, title: "场景参考", width: 320, height: 200,
    position: { x: 44, y: 185 },
    metadata: {
        content: firstImage,
        currentMediaVersionId: "sample-image-v1",
        mediaVersions: [
            { id: "sample-image-v1", number: 1, createdAt: "2026-01-01T00:00:00Z", source: "upload", media: { content: firstImage } },
            { id: "sample-image-v2", number: 2, createdAt: "2026-01-02T00:00:00Z", source: "generate", media: { content: secondImage } },
        ],
    },
};
const nodeToolbarActions = {
    onKeep: noop, onLeave: noop, onInfo: noop, onEditText: noop, onDecreaseFont: noop, onIncreaseFont: noop,
    onToggleDialog: noop, onAnnotate: noop, onGenerateImage: noop, onUpload: noop, onDownload: noop, onSaveAsset: noop,
    onMaskEdit: noop, onDecomposeLayers: noop, onEmotion: noop, onPortraitTexture: noop, onCrop: noop, onSplit: noop,
    onUpscale: noop, onSuperResolve: noop, onAngle: noop, onLighting: noop, onPanorama: noop, onViewImage: noop,
    onExtractVideoFrames: noop, onExtractAudioFromVideo: noop, onTrimVideoSegments: noop, onSubtitles: noop,
    onTimeline: noop, onReversePrompt: noop, onRetry: noop, onToggleFreeResize: noop, onToggleLocked: noop, onDelete: noop,
    extractingVideoFrames: false, extractingAudio: false, trimmingVideo: false,
} satisfies Omit<ComponentProps<typeof CanvasNodeToolbar>, "node" | "viewport" | "containerRef">;
const sidePanelActions: CanvasSidePanelActions = {
    locateNode: noop,
    renameNode: noop,
    retryNode: noop,
    reloadNodeResource: noop,
    openNodeTaskDetails: noop,
    cancelNodeTask: noop,
    cancelTask: noop,
    restoreTask: async () => {},
    insertAssets: async () => [],
    uploadFiles: noop,
    addProjectChapter: noop,
    locateProjectStyle: noop,
};
function UploadableImageComposer({ node, onNodeChange, onCommand }: {
    node: CanvasNodeData;
    onNodeChange: (node: CanvasNodeData) => void;
    onCommand: (command: string) => void;
}) {
    const [nodes, setNodes] = useState([node]);
    const nodesRef = useRef(nodes);
    nodesRef.current = nodes;
    const selectedNodeIdsRef = useRef(new Set([node.id]));
    const { imageInputRef, handleUploadRequest, handleReferenceUploadRequest, handleImageInputChange } = useCanvasUpload({
        canvasId: "workbench-fixture",
        nodesRef,
        selectedNodeIdsRef,
        getCanvasCenter: () => node.position,
        screenToCanvas: (x, y) => ({ x, y }),
        setNodes,
        setSelectedNodeIds: noop,
        setSelectedConnectionId: noop,
        setContextMenu: noop,
        setDialogNodeId: noop,
        onUploadedReference: (sourceId, targetId) => {
            if (targetId === node.id && nodesRef.current.some(item => item.id === sourceId && item.metadata?.content)) {
                onCommand("reference-uploaded");
            }
        },
    });
    useEffect(() => onNodeChange(nodes[0]), [nodes, onNodeChange]);

    return <>
        <input type="file" ref={imageInputRef} onChange={handleImageInputChange} hidden />
        <CanvasNodePromptPanel projectId="workbench-fixture" node={node} isRunning={false}
            onPromptChange={noop} onConfigChange={noop} onGenerate={noop}
            onImagePreset={(_, preset) => onCommand(preset)}
            onUploadImage={nodeId => handleUploadRequest(nodeId, undefined, true)}
            onUploadReference={handleReferenceUploadRequest} />
    </>;
}

function Harness() {
    useCanvasThemeScope();
    const theme = useCanvasThemeStore(state => state.theme);
    const [open, setOpen] = useState(!query.has("empty"));
    const [dockable, setDockable] = useState(window.innerWidth >= 1050);
    const [width, setWidth] = useState(400);
    const [draft, setDraft] = useState("");
    const [created, setCreated] = useState("");
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [canvasTool, setCanvasTool] = useState<"move" | "box-select">("move");
    const [sidePanel, setSidePanel] = useState<CanvasSidePanelId | null>(null);
    const [showMediaVersions, setShowMediaVersions] = useState(query.has("versions"));
    const containerRef = useRef<HTMLDivElement>(null);
    const [viewport, setViewport] = useState({ x: 0, y: 0, k: 1 });
    const blankImage = query.has("blank-image");
    const hasImage = query.has("image") || blankImage;
    const hasNode = query.has("nodes") || hasImage;
    const [node, setNode] = useState<CanvasNodeData>(hasImage ? (blankImage ? { ...imageNode, metadata: {} } : imageNode) : { id: "sample-text", type: CanvasNodeType.Text, title: "故事梗概", width: 320, height: 200, position: { x: 100, y: 160 }, metadata: { content: "在这里继续创作。", workflowKind: "story_input" } });
    const connectionNodesRef = useRef([node]);
    connectionNodesRef.current = [node];
    const connectionsRef = useRef<CanvasConnection[]>([]);
    const viewportRef = useRef(viewport);
    viewportRef.current = viewport;
    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const bounds = containerRef.current?.getBoundingClientRect();
        const { x, y, k } = viewportRef.current;
        return { x: (clientX - (bounds?.left ?? 0) - x) / k, y: (clientY - (bounds?.top ?? 0) - y) / k };
    }, []);
    const connectionController = useCanvasConnectionController({
        projectId: "workbench-fixture",
        config: useConfigStore(state => state.config),
        defaultDrawingEngine: DEFAULT_DRAWING_ENGINE,
        nodesRef: connectionNodesRef,
        connectionsRef,
        viewportRef,
        scriptScrollTopById: noScriptScroll,
        screenToCanvas,
        setNodes: noop,
        setConnections: noop,
        setSelectedNodeIds: noop,
        setSelectedConnectionId: noop,
        setContextMenu,
        setDialogNodeId: noop,
        setDrawingNodeId: noop,
    });
    const { pendingConnectionCreate } = connectionController;
    useEffect(() => {
        const update = () => setDockable(window.innerWidth >= 1050);
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, []);
    useEffect(() => { document.documentElement.classList.toggle("dark", theme === "dark"); }, [theme]);
    Object.assign(window, { canvasWorkbenchFixture: {
        setActiveUserScope,
        setTheme: useCanvasThemeStore.getState().setTheme,
        setOpen,
        getPreference: () => ({ mode: useCanvasAssistantWindowStore.getState().mode, rect: useCanvasAssistantWindowStore.getState().rect }),
        setAssistantRect: useCanvasAssistantWindowStore.getState().setRect,
        getViewport: () => viewport,
        setViewport,
    } });
    const emptyState = <CanvasFreeformEmptyState />;
    const nodeContent = <CanvasNode data={node} scale={viewport.k} isSelected isRelated={false} isFocusRelated={false} isConnectionTarget={false} showImageInfo={false} readOnly={query.has("readonly")} onMouseDown={noop} onHoverStart={noop} onHoverEnd={noop} onConnectStart={connectionController.handleConnectStart} onConnectionRailActivate={connectionController.handleConnectionRailActivate} openConnectionRail={pendingConnectionCreate?.quick ? pendingConnectionCreate.connection.handleType : undefined} onResize={noop} onContentChange={noop} onContextMenu={noop} onTitleChange={(_, title) => setNode(value => ({ ...value, title }))} renderNodeContent={hasImage ? undefined : () => <p style={{ padding: 16 }}>{node.metadata?.content}</p>} />;
    return <MemoryRouter><ConfigProvider theme={getAntThemeConfig(theme === "dark")}><App>
        <div id="outside-canvas" className="app-user-workspace" style={{ height: 48 }}>工作台样式探针 <output aria-label="已执行命令">{created}</output></div>
        <main className="canvas-workbench-theme" data-canvas-theme={theme} data-canvas-occlusion-root style={{ ...(theme === "dark" ? darkCanvasWorkbenchColors : undefined), position: "relative", display: "flex", height: "calc(100vh - 48px)", overflow: "hidden", background: canvasThemes[theme].canvas.background }}>
            <CanvasOverlayLayerProvider>
                <div data-canvas-editor style={{ position: "relative", flex: 1, minWidth: 0 }}>
                    {query.has("chrome") ? <>
                        <CanvasTopBar workspaceView="workflow" onWorkspaceViewChange={noop} versionsOpen={false} onToggleVersions={noop} title="未命名工作区" titleDraft="未命名工作区" isTitleEditing={false} onTitleDraftChange={noop} onStartTitleEditing={noop} onFinishTitleEditing={noop} onCancelTitleEditing={noop} canUndo={false} canRedo={false} onCreateCanvas={noop} onDeleteProject={noop} onSave={noop} onForceSave={noop} onImportImage={noop} onImportLibTV={noop} onImportTapNow={noop} onUndo={noop} onRedo={noop} mediaPerformanceMode="auto" onMediaPerformanceModeChange={noop} onOpenSearch={noop} onOpenVersions={() => setCreated("canvas-versions")} onEnterFocusMode={noop} localOnly />
                        <CanvasToolbar selectedCount={0} workspaceMode="professional" canvasTool={canvasTool} onToolChange={setCanvasTool} isProjectLinked={false} canUndo={false} canRedo={false} appearance={{ mode: theme }} backgroundMode="dots" showImageInfo={false} onAddImage={() => setCreated("image")} onAddVideo={() => setCreated("video")} onAddAudio={() => setCreated("audio")} onAddText={() => setCreated("text")} onChooseStyle={noop} onAddFolder={noop} onAddDrawing={noop} onAddExtensionNode={noop} onAddWorkflow={noop} onUndo={noop} onRedo={noop} onUpload={noop} onDelete={noop} onClear={noop} onDeselect={noop} onAppearanceChange={noop} onSaveAppearanceDefault={noop} onBackgroundModeChange={noop} snapToGrid={false} onSnapToGridChange={noop} showConnections onShowConnectionsChange={noop} onShowImageInfoChange={noop} onOpenMyAssets={noop} onOpenProjectCharacters={noop} onOpenGenerationHistory={noop} shortcutRequestNonce={0} />
                        <CanvasSidePanels panel={sidePanel} onPanelChange={setSidePanel} compact={false} theme={theme} projectId="workbench-fixture" nodes={[]} selectedNodeIds={noSelection} activeTasks={[]} personalAssets={[]} readOnly={false} actions={sidePanelActions} />
                    </> : null}
                    {query.has("chrome") ? <InfiniteCanvas
                        containerRef={containerRef}
                        viewport={viewport}
                        appearance={{ mode: theme }}
                        backgroundMode="dots"
                        onViewportChange={setViewport}
                        boxSelectEnabled={canvasTool === "box-select"}
                        graphicsLayer={hasNode ? undefined : emptyState}
                        onCanvasDoubleClick={({ clientX: x, clientY: y }) => setContextMenu({ type: "canvas", x, y, position: { x, y }, createOpen: true })}
                    >
                        {hasNode ? nodeContent : null}
                    </InfiniteCanvas> : hasNode ? nodeContent : emptyState}
                    {pendingConnectionCreate && <CanvasConnectionCreateMenu
                        pending={pendingConnectionCreate}
                        viewport={viewport}
                        viewportSize={{ width: containerRef.current?.clientWidth ?? window.innerWidth, height: containerRef.current?.clientHeight ?? window.innerHeight }}
                        containerRef={containerRef}
                        getDisabledReason={type => connectionController.getConnectionCreateDisabledReason(type, pendingConnectionCreate)}
                        onCreate={type => setCreated(type)}
                        onClose={connectionController.cancelPendingConnectionCreate}
                    />}
                    {hasImage ? <>
                        <CanvasNodeToolbar {...nodeToolbarActions} node={node} viewport={viewport} containerRef={containerRef} promptPanelNodeId={query.has("composer") ? node.id : undefined} onImagePreset={(_, preset) => setCreated(preset)} onOpenVersions={() => setShowMediaVersions(true)} onSplit={(_, { rows, columns }) => setCreated(`${rows}x${columns}`)} />
                        {query.has("composer") ? (
                            <div style={{ position: "absolute", top: 410, left: 90, width: "min(720px, calc(100% - 105px))", zIndex: 8 }}>
                                {blankImage ? <UploadableImageComposer node={node} onNodeChange={setNode} onCommand={setCreated} /> : (
                                    <CanvasNodePromptPanel projectId="workbench-fixture" node={node} isRunning={false} onPromptChange={noop} onConfigChange={noop} onGenerate={noop} onChooseCanvasStyle={() => setCreated("canvas-style")} onImagePreset={(_, preset) => setCreated(preset)} />
                                )}
                            </div>
                        ) : null}
                        <div className="canvas-view-controls absolute left-[var(--canvas-inset-x)] flex items-end" style={{ zIndex: 12 }}>
                            <CanvasZoomControlsSurface colorTheme={theme} scale={viewport.k} onScaleChange={k => setViewport(value => ({ ...value, k }))} onFitContent={noop} snapToGrid={false} onSnapToGridChange={noop} showConnections onToggleConnections={noop} isMiniMapOpen={false} onToggleMiniMap={noop} containerRef={containerRef} />
                        </div>
                    </> : null}
                    <CanvasMediaVersionModal node={showMediaVersions ? imageNode : null} onClose={() => setShowMediaVersions(false)} onAdopt={async () => true} onExtract={async () => true} onDelete={() => true} />
                    {contextMenu ? <CanvasNodeContextMenu
                        menu={contextMenu}
                        onClose={() => setContextMenu(null)}
                        onAddNode={setCreated}
                        canUndo={false}
                        canRedo={false}
                        canPaste={false}
                        onAddFolder={noop}
                        onChooseStyle={noop}
                        onUpload={noop}
                        onOpenAssets={noop}
                        onOpenProjectCharacters={noop}
                        onOpenGenerationHistory={noop}
                        onUndo={noop}
                        onRedo={noop}
                        onPaste={noop}
                        onCopyNode={noop}
                        onCreateGenerationCopy={noop}
                        onDuplicate={noop}
                        onDelete={noop}
                        onSaveAsset={noop}
                        onViewMedia={noop}
                        onEditText={noop}
                        onOpenDrawing={noop}
                        onGenerateImage={noop}
                        onCopyContent={noop}
                        onCopyMediaUrl={noop}
                        onUploadToArkPrivateAsset={noop}
                        onSetAssetCategory={noop}
                        onToggleFrame={noop}
                    /> : null}
                    {query.has("chrome") ? <CanvasAssistantLauncher hidden={open} onOpen={() => setOpen(true)} /> : null}
                </div>
                <CanvasAssistantWindow open={open} dockable={dockable} width={width} onWidthChange={next => setWidth(Math.max(320, Math.min(560, next)))} onClose={() => setOpen(false)}>
                    {(controls, onHeaderPointerDown) => <div className="canvas-assistant-panel">
                        <header className="canvas-assistant-header" onPointerDown={onHeaderPointerDown}><h2>画布助手</h2>{controls}<Button aria-label="关闭画布助手" onClick={() => setOpen(false)}>关闭</Button></header>
                        <div className="canvas-assistant-log"><p>让助手辅助你的创作</p><p>这份夹具验证窗口和内容状态，不调用模型。</p></div>
                        <div className="canvas-assistant-composer canvas-assistant-composer-chat">
                            <div className="canvas-assistant-input"><textarea aria-label="创作草稿" value={draft} onChange={event => setDraft(event.target.value)} style={{ width: "100%", minHeight: 80, color: "inherit", background: "transparent" }} /></div>
                            <div className="canvas-assistant-composer-footer">
                                <div className="canvas-assistant-composer-settings">
                                    <div className="canvas-assistant-composer-tools"><Button aria-label="添加参考素材" /></div>
                                    <span className="canvas-assistant-model">模型</span>
                                    <span className="canvas-assistant-permission">当前画布</span>
                                </div>
                                <div className="canvas-assistant-composer-actions"><Button aria-label="发送" /></div>
                            </div>
                        </div>
                    </div>}
                </CanvasAssistantWindow>
            </CanvasOverlayLayerProvider>
        </main>
    </App></ConfigProvider></MemoryRouter>;
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={queryClient}><Harness /></QueryClientProvider>,
);
