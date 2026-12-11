const workspaceRouteLoaders = {
    assets: () => import("@/pages/assets"),
    skills: () => import("@/pages/skills"),
    canvas: () => import("@/pages/canvas"),
    create: () => import("@/pages/create"),
    logs: () => import("@/pages/logs"),
    tasks: () => import("@/pages/tasks"),
    projectDetail: () => import("@/pages/projects/detail"),
};

export const loadAssetsPage = workspaceRouteLoaders.assets;
export const loadTasksPage = workspaceRouteLoaders.tasks;
export const loadSkillsPage = workspaceRouteLoaders.skills;
export const loadCanvasPage = workspaceRouteLoaders.canvas;
export const loadCanvasProjectPage = () => import("@/pages/canvas/project");
export const loadCreatePage = workspaceRouteLoaders.create;
export const loadProjectDetailPage = workspaceRouteLoaders.projectDetail;

export function preloadWorkspaceRoute(pathnameOrSlug: string) {
    const segments = pathnameOrSlug.split(/[?#]/, 1)[0].replace(/^\//, "").split("/").filter(Boolean);
    const slug = segments[0] || "create";
    if (slug === "projects" && segments.length > 1) {
        void workspaceRouteLoaders.projectDetail();
        return;
    }
    const load = workspaceRouteLoaders[slug as keyof typeof workspaceRouteLoaders];
    if (load) void load();
}
