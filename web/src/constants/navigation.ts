import { Images, LibraryBig, ListTodo, PanelsTopLeft, Settings, WandSparkles } from "lucide-react";

import { ROUTES } from "@/constants/routes";

/**
 * 工作台主导航：侧栏与命令面板共用同一份名称、图标和路径。
 * id 与路径第一段一致，侧栏据此判断当前页面。
 */
export const NAVIGATION_ITEMS = [
    { id: "create", label: "创作", icon: WandSparkles, to: ROUTES.home },
    { id: "canvas", label: "作品", icon: PanelsTopLeft, to: ROUTES.library },
    { id: "tasks", label: "任务", icon: ListTodo, to: ROUTES.tasks },
    { id: "assets", label: "资产", icon: Images, to: ROUTES.assets },
    { id: "skills", label: "技能", icon: LibraryBig, to: ROUTES.skills },
    { id: "settings", label: "设置", icon: Settings, to: ROUTES.settings },
] as const;

export type NavigationItemId = (typeof NAVIGATION_ITEMS)[number]["id"];

export function navigationItem(id: NavigationItemId) {
    return NAVIGATION_ITEMS.find((item) => item.id === id)!;
}
