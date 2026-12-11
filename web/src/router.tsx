import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Outlet, useLocation, useParams } from "react-router";

import { createWorkspaceRouter } from "@/lib/app-routing";
import { FullScreenLoader, WorkspaceRouteLoader } from "@/components/ui/aceternity/full-screen-loader";
import { loadAssetsPage, loadCanvasPage, loadCanvasProjectPage, loadCreatePage, loadProjectDetailPage, loadSkillsPage, loadTasksPage } from "@/lib/workspace-route-modules";
import { CanvasRefreshShell } from "@/pages/canvas/canvas-refresh-shell";
import RouteErrorPage from "@/pages/route-error";
import { isCanvasEditorPath, ROUTES } from "@/constants/routes";

const AssetsPage = lazy(loadAssetsPage);
const SkillsPage = lazy(loadSkillsPage);
const CanvasPage = lazy(loadCanvasPage);
const CanvasProjectPage = lazy(loadCanvasProjectPage);
const CreatePage = lazy(loadCreatePage);
const NotFound = lazy(() => import("@/pages/not-found"));
const ProjectDetailPage = lazy(loadProjectDetailPage);
const SettingsPage = lazy(() => import("@/pages/settings"));
const LogsPage = lazy(() => import("@/pages/logs"));
const TasksPage = lazy(loadTasksPage);
const UserLayout = lazy(() => import("@/layouts/user-layout"));

function deferred(element: ReactNode) {
    return <Suspense fallback={<WorkspaceRouteLoader />}>{element}</Suspense>;
}

function fullScreenDeferred(element: ReactNode) {
    return <Suspense fallback={<FullScreenLoader label="正在打开创作空间" detail="准备当前页面" />}>{element}</Suspense>;
}

function WorkspaceLayout() {
    const { pathname } = useLocation();
    const isCanvasProjectRoute = isCanvasEditorPath(pathname);
    const fallback = isCanvasProjectRoute ? <CanvasRefreshShell /> : <FullScreenLoader label="正在打开创作空间" detail="准备当前页面" />;
    return <Suspense fallback={fallback}><UserLayout><Outlet /></UserLayout></Suspense>;
}

function ProjectCanvasAliasRoute() {
    const { projectId } = useParams();
    return <Navigate to={projectId ? `${ROUTES.library}/${projectId}` : ROUTES.library} replace />;
}

/** 旧的作品库入口统一跳到 ROUTES.library，保留查询参数。 */
function LibraryAliasRoute() {
    const { search } = useLocation();
    return <Navigate to={`${ROUTES.library}${search}`} replace />;
}

export const router = createWorkspaceRouter([
    {
        element: <WorkspaceLayout />,
        errorElement: <RouteErrorPage />,
        children: [
            { path: ROUTES.home, element: deferred(<CreatePage />) },
            { path: ROUTES.create, element: deferred(<CreatePage />) },
            { path: ROUTES.logs, element: deferred(<LogsPage />) },
            { path: ROUTES.tasks, element: deferred(<TasksPage />) },
            { path: ROUTES.assets, element: deferred(<AssetsPage />) },
            { path: ROUTES.skills, element: deferred(<SkillsPage />) },
            { path: ROUTES.settings, element: deferred(<SettingsPage />) },
            { path: "/projects", element: <LibraryAliasRoute /> },
            {
                path: "/projects/:projectId",
                element: <ProjectCanvasAliasRoute />,
            },
            {
                path: "/projects/:projectId/:view",
                element: deferred(<ProjectDetailPage />),
            },
            {
                path: "/projects/:projectId/chapters/:chapterId",
                element: deferred(<ProjectDetailPage />),
            },
            { path: ROUTES.library, element: deferred(<CanvasPage />) },
            { path: `${ROUTES.library}/:id`, element: <CanvasProjectPage /> },
        ],
    },
    { path: "*", element: fullScreenDeferred(<NotFound />) },
]);
