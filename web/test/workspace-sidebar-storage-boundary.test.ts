import { expect, test } from "bun:test";

test("the local workspace sidebar has no account storage meter", async () => {
    const sidebar = await Bun.file(new URL("../src/components/layout/workspace-sidebar-nav.tsx", import.meta.url)).text();
    expect(sidebar).not.toContain("WorkspaceSidebarStorageMeter");
});
