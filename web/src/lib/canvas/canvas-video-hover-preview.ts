type VideoPreviewSource = { url: string; release: () => void };

let activePreviewCancel: (() => void) | undefined;

export const VIDEO_HOVER_DELAY_MS = 350;
export const VIDEO_HOVER_PREVIEW_MS = 3000;

export function bindCanvasVideoHoverPreview(
    element: HTMLElement,
    resolveSource: (signal: AbortSignal) => Promise<VideoPreviewSource>,
) {
    let cancelElementPreview: (() => void) | undefined;

    const startOnPointerEnter = (event: PointerEvent) => {
        if (!isEligibleHover(element, event)) return;

        activePreviewCancel?.();

        const controller = new AbortController();
        const viewport = element.closest<HTMLElement>("[data-canvas-viewport]");
        let video: HTMLVideoElement | undefined;
        let releaseSource: (() => void) | undefined;
        let hoverDelay: ReturnType<typeof setTimeout> | undefined;
        let maxLifetime: ReturnType<typeof setTimeout> | undefined;
        let playbackLifetime: ReturnType<typeof setTimeout> | undefined;
        let hasStopped = false;
        let intersectionObserver: IntersectionObserver | undefined;
        let viewportObserver: MutationObserver | undefined;

        const stop = () => {
            if (hasStopped) return;
            hasStopped = true;

            clearTimeout(hoverDelay);
            clearTimeout(maxLifetime);
            clearTimeout(playbackLifetime);
            controller.abort();
            intersectionObserver?.disconnect();
            viewportObserver?.disconnect();

            if (video) {
                video.style.opacity = "0";
                video.pause();
                video.remove();
                video.removeAttribute("src");
                video.load();
                video = undefined;
            }

            releaseSource?.();
            releaseSource = undefined;
            if (activePreviewCancel === stop) activePreviewCancel = undefined;
            if (cancelElementPreview === stop) cancelElementPreview = undefined;
        };

        const finishWhenInactive = (entries: IntersectionObserverEntry[]) => {
            if (entries.some((entry) => !entry.isIntersecting)) stop();
        };
        intersectionObserver = new IntersectionObserver(finishWhenInactive);
        intersectionObserver.observe(element);

        if (viewport) {
            viewportObserver = new MutationObserver(() => {
                if (viewport.getAttribute("data-canvas-viewport-interacting") === "true") stop();
            });
            viewportObserver.observe(viewport, { attributes: true, attributeFilter: ["data-canvas-viewport-interacting"] });
        }

        for (const eventName of ["pointerdown", "wheel", "keydown", "blur"] as const) {
            window.addEventListener(eventName, stop, { capture: true, passive: true, signal: controller.signal });
        }
        document.addEventListener("visibilitychange", stop, { signal: controller.signal });
        document.addEventListener("play", stopIfAnotherMediaStarts, { capture: true, signal: controller.signal });

        function stopIfAnotherMediaStarts(event: Event) {
            if (event.target !== video) stop();
        }

        async function loadPreview() {
            if (hasStopped) return;
            const mediaIsPlaying = [...document.querySelectorAll("video, audio")]
                .some((media) => !(media as HTMLMediaElement).paused);
            if (mediaIsPlaying) {
                stop();
                return;
            }

            let source: VideoPreviewSource;
            try {
                source = await resolveSource(controller.signal);
            } catch {
                stop();
                return;
            }

            if (hasStopped) {
                source.release();
                return;
            }

            releaseSource = source.release;
            if (!source.url || !element.isConnected || document.hidden) {
                stop();
                return;
            }

            video = document.createElement("video");
            video.muted = true;
            video.playsInline = true;
            video.preload = "metadata";
            video.style.opacity = "0";
            video.className = "pointer-events-none absolute inset-0 size-full rounded-[var(--node-radius)] bg-black object-contain";
            video.setAttribute("aria-hidden", "true");
            video.dataset.canvasHoverPreview = "true";
            video.addEventListener("ended", stop, { signal: controller.signal });
            video.addEventListener("error", stop, { signal: controller.signal });
            video.addEventListener("timeupdate", stopAfterPreviewWindow, { signal: controller.signal });
            video.addEventListener("playing", startPlaybackTimeout, { signal: controller.signal });
            revealAfterFrame(video);

            video.src = source.url;
            element.appendChild(video);
            void video.play().catch(stop);
        }

        function stopAfterPreviewWindow() {
            if (video && video.currentTime >= VIDEO_HOVER_PREVIEW_MS / 1000) stop();
        }

        function startPlaybackTimeout() {
            if (playbackLifetime) return;
            playbackLifetime = setTimeout(stop, VIDEO_HOVER_PREVIEW_MS);
        }

        function revealAfterFrame(target: HTMLVideoElement) {
            if (typeof target.requestVideoFrameCallback === "function") {
                target.requestVideoFrameCallback(() => {
                    if (!hasStopped && video === target) target.style.opacity = "1";
                });
                return;
            }

            target.addEventListener("playing", () => {
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    if (!hasStopped && video === target) target.style.opacity = "1";
                }));
            }, { once: true, signal: controller.signal });
        }

        cancelElementPreview = stop;
        activePreviewCancel = stop;
        maxLifetime = setTimeout(stop, 8000);
        hoverDelay = setTimeout(() => { void loadPreview(); }, VIDEO_HOVER_DELAY_MS);
    };

    const stopOnPointerLeave = () => cancelElementPreview?.();
    element.addEventListener("pointerenter", startOnPointerEnter);
    element.addEventListener("pointerleave", stopOnPointerLeave);
    element.addEventListener("pointercancel", stopOnPointerLeave);

    return () => {
        stopOnPointerLeave();
        element.removeEventListener("pointerenter", startOnPointerEnter);
        element.removeEventListener("pointerleave", stopOnPointerLeave);
        element.removeEventListener("pointercancel", stopOnPointerLeave);
    };
}

function isEligibleHover(element: HTMLElement, event: PointerEvent) {
    return event.pointerType === "mouse"
        && event.buttons === 0
        && !document.hidden
        && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        && !element.closest('[data-canvas-viewport-interacting="true"]');
}
