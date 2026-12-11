import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useCanvasAssistantWindowStore, type AssistantLauncherPosition } from "@/stores/canvas/use-canvas-assistant-window-store";
import "./canvas-assistant-launcher.css";

export function CanvasAssistantMark() {
    return <span className="canvas-assistant-mark" aria-hidden="true" />;
}

type LauncherProps = { hidden: boolean; onOpen: () => void };

export function CanvasAssistantLauncher(props: LauncherProps) {
    const scope = useCanvasAssistantWindowStore(state => state.scope);
    return <ScopedLauncher key={scope} {...props} />;
}

function ScopedLauncher({ hidden, onOpen }: LauncherProps) {
    const position = useCanvasAssistantWindowStore(state => state.launcherPosition);
    const setPosition = useCanvasAssistantWindowStore(state => state.setLauncherPosition);
    const [draft, setDraft] = useState<AssistantLauncherPosition | null>(null);
    const gesture = useRef<{ id: number; startX: number; startY: number; origin: AssistantLauncherPosition; dragged: boolean } | null>(null);
    const suppressClick = useRef(false);

    function updateDrag(event: PointerEvent<HTMLButtonElement>) {
        const current = gesture.current;
        if (!current || current.id !== event.pointerId) return null;
        const dx = event.clientX - current.startX;
        const dy = event.clientY - current.startY;
        current.dragged ||= Math.hypot(dx, dy) >= 6;
        if (!current.dragged) return null;
        return { x: current.origin.x + dx, y: current.origin.y + dy };
    }

    function finishDrag(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
        const current = gesture.current;
        if (!current || current.id !== event.pointerId) return;
        const finalPosition = cancelled ? null : updateDrag(event);
        suppressClick.current = current.dragged || cancelled;
        gesture.current = null;
        setDraft(null);
        if (finalPosition) {
            const button = event.currentTarget;
            const bounds = button.offsetParent;
            if (bounds) {
                setPosition({
                    x: Math.max(0, Math.min(finalPosition.x, bounds.clientWidth - button.offsetWidth)),
                    y: Math.max(0, Math.min(finalPosition.y, bounds.clientHeight - button.offsetHeight)),
                });
            }
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    }

    const displayedPosition = draft ?? position;
    const style = displayedPosition ? {
        "--launcher-x": `${displayedPosition.x}px`,
        "--launcher-y": `${displayedPosition.y}px`,
    } as CSSProperties : undefined;

    return (
        <button
            type="button"
            className="canvas-assistant-launcher"
            hidden={hidden}
            style={style}
            data-canvas-no-zoom
            data-dragging={draft !== null}
            aria-label="打开画布助手"
            onPointerDown={event => {
                event.stopPropagation();
                if (!event.isPrimary || event.button !== 0) return;
                const button = event.currentTarget;
                suppressClick.current = false;
                gesture.current = {
                    id: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    origin: { x: button.offsetLeft, y: button.offsetTop },
                    dragged: false,
                };
                button.setPointerCapture(event.pointerId);
            }}
            onPointerLeave={event => {
                delete event.currentTarget.dataset.hovering;
            }}
            onPointerMove={event => {
                const next = updateDrag(event);
                if (next) {
                    delete event.currentTarget.dataset.hovering;
                    setDraft(next);
                } else if (!gesture.current && event.pointerType === 'mouse') {
                    const button = event.currentTarget;
                    const bounds = button.getBoundingClientRect();
                    const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
                    const y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
                    button.style.setProperty('--launcher-pointer-x', String(x));
                    button.style.setProperty('--launcher-pointer-y', String(y));
                    button.dataset.hovering = '';
                }
            }}
            onPointerUp={event => finishDrag(event)}
            onPointerCancel={event => finishDrag(event, true)}
            onLostPointerCapture={event => finishDrag(event, true)}
            onClick={event => {
                event.stopPropagation();
                if (event.detail === 0 || !suppressClick.current) onOpen();
            }}
        >
            <span className="canvas-assistant-launcher-art">
                <CanvasAssistantMark />
            </span>
        </button>
    );
}
