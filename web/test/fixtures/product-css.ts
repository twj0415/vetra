import { build } from "vite";

export async function productCss() {
    const result = await build({ configFile: false, root: import.meta.dir + "/../..", logLevel: "error", build: { write: false, rollupOptions: { input: import.meta.dir + "/../../src/styles/globals.css" } } });
    if (Array.isArray(result) || !("output" in result)) throw new Error("Expected one CSS build");
    // 与应用的加载顺序一致：globals、collection-page（application.tsx 全局引入，含页面标题行 token）、workspace-product（user-layout 引入）。
    return result.output.filter(output => output.type === "asset" && output.fileName.endsWith(".css")).map(output => output.source).join("\n")
        + await Bun.file(import.meta.dir + "/../../src/styles/collection-page.css").text()
        + await Bun.file(import.meta.dir + "/../../src/styles/workspace-product.css").text();
}
