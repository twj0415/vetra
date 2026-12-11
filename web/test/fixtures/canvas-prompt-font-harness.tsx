import { createRoot } from "react-dom/client";
import { useState } from "react";
import { App, ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CanvasNodePromptPanel } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasTextEditorModal } from "@/components/canvas/canvas-text-editor-modal";
import { getAntThemeConfig } from "@/lib/app-theme";
import { applySkinTheme, DEFAULT_CLASSIC_SKIN } from "@/lib/skin-themes";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const query = new URLSearchParams(location.search);
const dark = query.get("theme") === "dark";
useThemeStore.getState().setTheme(dark ? "dark" : "light");
applySkinTheme(DEFAULT_CLASSIC_SKIN, dark ? "dark" : "light");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const initial: CanvasNodeData = { id: "font-preview", type: CanvasNodeType.Image, title: "测试图片", width: 500, height: 300, position: { x: 0, y: 0 }, metadata: { prompt: "镜头缓缓推进，窗边的猫望向远处。保留自然光影与细节。" } };
const textNode: CanvasNodeData = {
    ...initial,
    type: CanvasNodeType.Text,
    title: "测试文本",
    metadata: { prompt: "独立的生成提示词", content: "正文第一段\n正文最后一段" },
};

function Harness() {
    const [node, setNode] = useState(query.has("text") ? textNode : initial);
    const [composed, setComposed] = useState("使用已连接的素材，生成温暖的场景。");
    const [editingText, setEditingText] = useState(false);
    return <ConfigProvider theme={getAntThemeConfig(dark, DEFAULT_CLASSIC_SKIN)}><App><QueryClientProvider client={client}>
        <main style={{ padding: 12, maxWidth: 680, margin: "auto" }}>
            <section data-testid="node-panel" style={{ width: "100%", position: "relative" }}>
                <CanvasNodePromptPanel
                    projectId="font-test"
                    node={node}
                    isRunning={false}
                    workspaceMode="simple"
                    onPromptChange={(_, prompt) => setNode(current => ({ ...current, metadata: { ...current.metadata, prompt } }))}
                    onConfigChange={() => {}}
                    onGenerate={() => { throw new Error("编辑操作不能生成任务"); }}
                    onOpenTextEditor={() => setEditingText(true)}
                />
            </section>
            <section data-testid="config-composer" style={{ marginTop: 24 }}>
                <CanvasConfigComposer value={composed} inputs={[]} onChange={setComposed} onClose={() => {}} workspaceMode="simple" />
            </section>
            <output hidden data-testid="prompt-value">{node.metadata?.prompt}</output>
            {editingText ? (
                <CanvasTextEditorModal
                    node={node}
                    open
                    onClose={() => setEditingText(false)}
                    onSave={(_id, title, content, richText) => setNode(current => ({
                        ...current,
                        title,
                        metadata: { ...current.metadata, content, richText },
                    }))}
                />
            ) : null}
        </main>
    </QueryClientProvider></App></ConfigProvider>;
}

createRoot(document.getElementById("root")!).render(<Harness />);
