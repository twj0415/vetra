import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

/** 节点外壳调用查看器能力的最小控制面；实现由 PanoramaViewport 注入。 */
export type PanoramaViewportController = {
    /** 渲染当前帧并返回 WebGL 画布（preserveDrawingBuffer 已开启，可直接 toDataURL/drawImage）。 */
    captureCanvas: () => HTMLCanvasElement | null;
    /** 以方形画幅渲染一帧，返回画布与恢复函数；四宫格导出用，画完必须调用 release 还原节点尺寸。 */
    captureSquare: (size: number) => { canvas: HTMLCanvasElement; release: () => void } | null;
    getView: () => { lon: number; lat: number };
    setView: (lonDeg: number, latDeg: number) => void;
};

export type PanoramaView = { lon: number; lat: number };

const PANORAMA_KEY_STEP = 4;
const PANORAMA_FOV_MIN = 25;
const PANORAMA_FOV_MAX = 110;
export const PANORAMA_QUAD_SIZE = 1024;

function clampFov(value: number) {
    return Math.max(PANORAMA_FOV_MIN, Math.min(PANORAMA_FOV_MAX, value));
}

export function PanoramaViewport({ url, controllerRef, initialView, allowWheelZoom, autoFocus, onError }: {
    url: string;
    controllerRef: { current: PanoramaViewportController | null };
    initialView?: PanoramaView | null;
    allowWheelZoom?: boolean;
    autoFocus?: boolean;
    onError: () => void;
}) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    // onError 是内联箭头函数，每次渲染都是新引用；直接放进 effect 依赖会让
    // 父级任何重渲染（悬停/选中/画布状态）都销毁重建 WebGL 上下文 ——
    // 表现就是环视画面闪动、视角回到初始位置。用 ref 稳定它。
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (autoFocus) hostRef.current?.focus({ preventScroll: true });
    }, [autoFocus]);

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        let disposed = false;
        let frame = 0;
        // three 体积大，按需加载，不进主包。
        const teardown: Array<() => void> = [];
        let lon = initialView?.lon ?? 0;
        let lat = initialView?.lat ?? 0;
        let fov = 75;

        void (async () => {
            const THREE = await import("three");
            if (disposed) return;

            // 截图/四宫格导出要求渲染缓冲跨帧可读，必须开启 preserveDrawingBuffer。
            const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
            const scene = new THREE.Scene();
            const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 1100);

            const loader = new THREE.TextureLoader();
            loader.setCrossOrigin("anonymous");
            const texture = await new Promise<InstanceType<typeof THREE.Texture> | null>((resolve) => {
                loader.load(url, resolve, undefined, () => resolve(null));
            });
            if (disposed) { renderer.dispose(); return; }
            if (!texture) { renderer.dispose(); onErrorRef.current(); return; }

            texture.colorSpace = THREE.SRGBColorSpace;
            const geometry = new THREE.SphereGeometry(500, 60, 40);
            const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide });
            scene.add(new THREE.Mesh(geometry, material));
            host.appendChild(renderer.domElement);
            renderer.domElement.style.cssText = "width:100%;height:100%;display:block;cursor:grab";

            let dragging = false;
            let lastX = 0;
            let lastY = 0;

            const onPointerDown = (event: PointerEvent) => {
                dragging = true;
                lastX = event.clientX;
                lastY = event.clientY;
                renderer.domElement.setPointerCapture(event.pointerId);
                event.stopPropagation();
            };
            const onPointerMove = (event: PointerEvent) => {
                if (!dragging) return;
                lon -= (event.clientX - lastX) * 0.18;
                lat += (event.clientY - lastY) * 0.18;
                lat = Math.max(-85, Math.min(85, lat));
                lastX = event.clientX;
                lastY = event.clientY;
            };
            const onPointerUp = (event: PointerEvent) => {
                dragging = false;
                if (renderer.domElement.hasPointerCapture(event.pointerId)) renderer.domElement.releasePointerCapture(event.pointerId);
            };
            // 节点内滚轮留给画布缩放（见组件头注释 5）；仅全屏覆盖层消费滚轮调视场角。
            const onWheel = (event: WheelEvent) => {
                if (!allowWheelZoom) return;
                event.preventDefault();
                event.stopPropagation();
                fov = clampFov(fov + event.deltaY * 0.05);
                camera.fov = fov;
                camera.updateProjectionMatrix();
            };
            const onKeyDown = (event: KeyboardEvent) => {
                let lonStep = 0;
                let latStep = 0;
                if (event.key === "ArrowLeft") lonStep = -PANORAMA_KEY_STEP;
                else if (event.key === "ArrowRight") lonStep = PANORAMA_KEY_STEP;
                else if (event.key === "ArrowUp") latStep = PANORAMA_KEY_STEP;
                else if (event.key === "ArrowDown") latStep = -PANORAMA_KEY_STEP;
                else return;
                event.preventDefault();
                event.stopPropagation();
                lon += lonStep;
                lat = Math.max(-85, Math.min(85, lat + latStep));
                host.focus({ preventScroll: true });
            };
            renderer.domElement.addEventListener("pointerdown", onPointerDown);
            renderer.domElement.addEventListener("pointermove", onPointerMove);
            renderer.domElement.addEventListener("pointerup", onPointerUp);
            renderer.domElement.addEventListener("pointercancel", onPointerUp);
            if (allowWheelZoom) renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
            host.addEventListener("keydown", onKeyDown);

            const resize = () => {
                const { clientWidth, clientHeight } = host;
                if (!clientWidth || !clientHeight) return;
                renderer.setSize(clientWidth, clientHeight, false);
                camera.aspect = clientWidth / clientHeight;
                camera.updateProjectionMatrix();
            };
            const observer = new ResizeObserver(resize);
            observer.observe(host);
            resize();

            const applyView = () => {
                const phi = THREE.MathUtils.degToRad(90 - lat);
                const theta = THREE.MathUtils.degToRad(lon);
                camera.lookAt(500 * Math.sin(phi) * Math.cos(theta), 500 * Math.cos(phi), 500 * Math.sin(phi) * Math.sin(theta));
            };
            const tick = () => {
                applyView();
                renderer.render(scene, camera);
                frame = requestAnimationFrame(tick);
            };
            tick();
            setLoading(false);

            const controller: PanoramaViewportController = {
                captureCanvas: () => {
                    applyView();
                    renderer.render(scene, camera);
                    return renderer.domElement;
                },
                captureSquare: (size) => {
                    const { clientWidth, clientHeight } = host;
                    if (!clientWidth || !clientHeight) return null;
                    renderer.setSize(size, size, false);
                    camera.aspect = 1;
                    camera.updateProjectionMatrix();
                    applyView();
                    renderer.render(scene, camera);
                    return {
                        canvas: renderer.domElement,
                        release: resize,
                    };
                },
                getView: () => ({ lon, lat }),
                setView: (lonDeg, latDeg) => {
                    lon = lonDeg;
                    lat = Math.max(-85, Math.min(85, latDeg));
                },
            };
            controllerRef.current = controller;

            teardown.push(() => {
                cancelAnimationFrame(frame);
                observer.disconnect();
                renderer.domElement.removeEventListener("pointerdown", onPointerDown);
                renderer.domElement.removeEventListener("pointermove", onPointerMove);
                renderer.domElement.removeEventListener("pointerup", onPointerUp);
                renderer.domElement.removeEventListener("pointercancel", onPointerUp);
                if (allowWheelZoom) renderer.domElement.removeEventListener("wheel", onWheel);
                host.removeEventListener("keydown", onKeyDown);
                renderer.domElement.remove();
                geometry.dispose();
                material.dispose();
                texture.dispose();
                if (controllerRef.current === controller) controllerRef.current = null;
                // forceContextLoss 才真正释放上下文；只 dispose 在部分浏览器上仍占着配额。
                renderer.forceContextLoss();
                renderer.dispose();
            });
        })();

        return () => {
            disposed = true;
            teardown.forEach((fn) => fn());
        };
    }, [allowWheelZoom, controllerRef, initialView, url]);

    return (
        <div ref={hostRef} className="relative h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-white/40" tabIndex={0} data-canvas-no-zoom onMouseDown={(event) => event.stopPropagation()}>
            {loading ? (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/70 text-xs text-white/85">
                    <Loader2 className="size-4 animate-spin" /> 全景加载中...
                </div>
            ) : null}
        </div>
    );
}
