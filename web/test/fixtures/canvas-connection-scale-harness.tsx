import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { CanvasConnectionDrafts } from "@/components/canvas/canvas-connection-drafts";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { CanvasProjectConnections } from "@/pages/canvas/canvas-project-connections";
import { canvasThemes } from "@/lib/canvas-theme";
import { applyCanvasLiveViewport } from "@/lib/canvas/canvas-live-viewport";
import { useCanvasThemeStore } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const from: CanvasNodeData = { id: "from", type: CanvasNodeType.Image, title: "From", position: { x: -1000, y: -1000 }, width: 10, height: 10, metadata: {} };
const to: CanvasNodeData = { ...from, id: "to" };
const connection = { id: "line", from: from.id, to: to.id, pathD: "M 0 -10000 L 0 10000" };
const nodeById = new Map([[from.id, from]]);
const relatedConnectionIds = new Set<string>();

function Harness() {
    const containerRef = useRef<HTMLDivElement>(null);
    const [viewport, setViewport] = useState({ x: 100, y: 100, k: 1 });
    const [theme, setTheme] = useState<"light" | "dark">("dark");
    const [active, setActive] = useState(false);
    const [draft, setDraft] = useState(false);
    const [selected, setSelected] = useState(0);

    useLayoutEffect(() => {
        Object.assign(window, { connectionFixture: {
            configure(scale: number, nextTheme: "light" | "dark", emphasized = false, showDraft = false) {
                delete containerRef.current!.dataset.canvasViewportInteracting;
                flushSync(() => {
                    useCanvasThemeStore.setState({ active: true, theme: nextTheme });
                    setViewport({ x: 100, y: 100, k: scale });
                    setTheme(nextTheme);
                    setActive(emphasized);
                    setDraft(showDraft);
                });
            },
            preview(scale: number) {
                containerRef.current!.dataset.canvasViewportInteracting = "true";
                applyCanvasLiveViewport(containerRef.current, { x: 100, y: 100, k: scale }, false);
            },
        } });
    }, []);

    return <>
        <output data-testid="selected" style={{ display: "none" }}>{selected}</output>
        <InfiniteCanvas containerRef={containerRef} viewport={viewport} appearance={{ mode: theme }} backgroundMode="blank" onViewportChange={setViewport}
            graphicsLayer={<>
                <CanvasProjectConnections containerRef={containerRef} viewport={viewport} displayConnections={[{ connection, from, to }]} selectedConnectionId={active ? connection.id : null} relatedConnectionIds={relatedConnectionIds} scriptScrollTopById={{}} onConnectionSelect={() => setSelected((count) => count + 1)} onConnectionContextMenu={(event) => event.preventDefault()} />
                <CanvasConnectionDrafts containerRef={containerRef} viewport={viewport} theme={canvasThemes[theme]} connectingParams={draft ? { nodeId: from.id, handleType: "source" } : null} batchConnectionPreview={null} mouseWorld={{ x: 200, y: 200 }} connectionTargetNodeId={null} nodeById={nodeById} scriptScrollTopById={{}} />
            </>}>
            <span />
        </InfiniteCanvas>
    </>;
}

createRoot(document.getElementById("root")!).render(<Harness />);
