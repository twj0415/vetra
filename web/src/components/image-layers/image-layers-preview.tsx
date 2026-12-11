import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { ImageLayer, ImageLayersDocument } from "@/lib/image-layers/document";

function LayerImage({ layer, document }: { layer: ImageLayer; document: ImageLayersDocument }) {
    const [url, setUrl] = useState("");
    useEffect(() => { const next = URL.createObjectURL(layer.image); setUrl(next); return () => URL.revokeObjectURL(next); }, [layer.image]);
    const width = layer.renderWidth ?? layer.imageWidth ?? document.width;
    const height = layer.renderHeight ?? layer.imageHeight ?? document.height;
    return layer.visible ? <img src={url || undefined} alt="" draggable={false} style={{ position: "absolute", width: (width / document.width * 100) + "%", height: (height / document.height * 100) + "%", maxWidth: "none", left: (layer.left / document.width * 100) + "%", top: (layer.top / document.height * 100) + "%", opacity: layer.opacity, pointerEvents: "none" }} /> : null;
}

export function ImageLayersPreview({ document, selectedId, disabled, onMove }: { document: ImageLayersDocument; selectedId?: string; disabled: boolean; onMove: (id: string, left: number, top: number) => void }) {
    const [offset, setOffset] = useState<{ id: string; left: number; top: number }>();
    const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number; scale: number; id: string } | undefined>(undefined);
    const layer = document.layers.find(item => item.id === selectedId);
    const movable = !disabled && layer && layer.visible && !layer.locked;
    const selection = offset?.id === layer?.id ? offset : layer;
    const clamp = (n: number) => Math.max(-8192, Math.min(8192, Math.round(n)));
    return <div className="image-layers-live-preview" role="img" aria-label="图层合成预览，选择图层后可拖动" tabIndex={0}
        style={{ "--image-layers-ratio": document.width / document.height, aspectRatio: document.width + "/" + document.height, cursor: movable ? "move" : "default", touchAction: movable ? "none" : "auto" } as CSSProperties}
        onPointerDown={event => {
            if (!movable || event.button !== 0) return;
            event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: layer.left, top: layer.top, scale: document.width / event.currentTarget.getBoundingClientRect().width, id: layer.id };
        }}
        onPointerMove={event => {
            const start = drag.current; if (!start || start.pointer !== event.pointerId) return;
            setOffset({ id: start.id, left: clamp(start.left + (event.clientX - start.x) * start.scale), top: clamp(start.top + (event.clientY - start.y) * start.scale) });
        }}
        onPointerUp={event => {
            const start = drag.current; if (!start || start.pointer !== event.pointerId) return;
            const left = clamp(start.left + (event.clientX - start.x) * start.scale), top = clamp(start.top + (event.clientY - start.y) * start.scale);
            drag.current = undefined; setOffset(undefined); event.currentTarget.releasePointerCapture(event.pointerId);
            if (left !== start.left || top !== start.top) onMove(start.id, left, top);
        }}
        onPointerCancel={() => { drag.current = undefined; setOffset(undefined); }}
        onLostPointerCapture={() => { drag.current = undefined; setOffset(undefined); }}
        onKeyDown={event => {
            if (!movable || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation(); const step = event.shiftKey ? 10 : 1;
            onMove(layer.id, clamp(layer.left + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0)), clamp(layer.top + (event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0)));
        }}>
        {document.layers.map(item => <LayerImage key={item.id} document={document} layer={offset?.id === item.id ? { ...item, ...offset } : item} />)}
        {layer?.visible && selection ? <span className={`image-layers-selection${layer.locked ? " image-layers-selection-locked" : ""}`} aria-hidden style={{ left: selection.left / document.width * 100 + "%", top: selection.top / document.height * 100 + "%", width: ((layer.renderWidth ?? layer.imageWidth ?? document.width) / document.width * 100) + "%", height: ((layer.renderHeight ?? layer.imageHeight ?? document.height) / document.height * 100) + "%" }} /> : null}
    </div>;
}
