import { expect, test } from "bun:test";

async function source(path: string) {
    return Bun.file(new URL(path, import.meta.url)).text();
}

test("技能入口打开现有列表页并支持侧栏预加载", async () => {
    const [router, sidebar, loaders, navigation] = await Promise.all([
        source("../src/router.tsx"),
        source("../src/components/layout/workspace-sidebar-nav.tsx"),
        source("../src/lib/workspace-route-modules.ts"),
        source("../src/constants/navigation.ts"),
    ]);
    expect(router).toContain("{ path: ROUTES.skills, element: deferred(<SkillsPage />) }");
    expect(router).toContain("const SkillsPage = lazy(loadSkillsPage)");
    expect(router).not.toContain("SkillsReferencePage");
    expect(sidebar).toContain("NAVIGATION_ITEMS.filter");
    expect(navigation).toContain('id: "skills", label: "技能"');
    expect(loaders).toContain('skills: () => import("@/pages/skills")');
});
