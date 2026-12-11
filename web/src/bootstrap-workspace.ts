import { bootstrapDesktopRuntime } from "@/services/desktop-runtime";

export async function startApplication() {
    await bootstrapDesktopRuntime();
    const { useCanvasStore } = await import("@/stores/canvas/use-canvas-store");
    const { hydrateLocalCanvasProjectsFromBackend } = await import("@/services/local-workspace-repository");
    const { bootstrapAppearance } = await import("@/services/appearance-bootstrap");
    // 浏览器缓存晚于后端读入完成时，会用旧连接数组盖掉刚合并的画布。
    await useCanvasStore.persist.rehydrate();
    await hydrateLocalCanvasProjectsFromBackend();
    await bootstrapAppearance().catch(() => console.warn("外观初始化未完成，继续打开工作区"));
    await import("./application");
}
