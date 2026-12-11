import { dirname, resolve } from "node:path";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, normalizePath, type Plugin } from "vite";

import { resolveHeavyMediaEnabled } from "./media-build-mode";

const webDir = dirname(fileURLToPath(import.meta.url));
const versionFile = normalizePath(resolve(webDir, "../VERSION"));
const versionOverride = process.env.CANVAS_BUILD_VERSION?.trim();
const appVersion = versionOverride || readFileSync(versionFile, "utf8").trim();
const heavyMediaEnabled = resolveHeavyMediaEnabled(process.env.VETRA_FULL_MEDIA_RESOURCES);

function pruneOptionalMediaPlugin(): Plugin {
    let dist: string;
    return {
        name: "vetra-prune-optional-media",
        apply: "build",
        configResolved(config) {
            dist = resolve(config.root, config.build.outDir);
        },
        closeBundle() {
            if (heavyMediaEnabled) return;
            for (const directory of ["mediapipe", "lighting-presets", "three"]) {
                rmSync(resolve(dist, directory), { recursive: true, force: true });
            }
            rmSync(resolve(dist, "canvas/models/blaze-face-full-range-sparse.tflite"), { force: true });
            const staticDir = resolve(dist, "static");
            if (!existsSync(staticDir)) return;
            for (const file of readdirSync(staticDir)) {
                if (file.startsWith("ffmpeg-core-")) rmSync(resolve(staticDir, file), { force: true });
            }
        },
    };
}

export default defineConfig({
    plugins: [
        react(),
        pruneOptionalMediaPlugin(),
        {
            name: "vetra-watch-version",
            apply: "serve",
            configResolved(config) {
                if (!versionOverride) config.configFileDependencies.push(versionFile);
            },
        },
    ],
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
        __VETRA_HEAVY_MEDIA_ENABLED__: JSON.stringify(heavyMediaEnabled),
        "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion),
    },
    resolve: {
        alias: {
            "@": resolve(webDir, "src"),
        },
    },
    build: {
        license: { fileName: "BUNDLED-JS-LICENSES.md" },
        // Keep the SPA route `/assets` distinct from Vite's emitted static files.
        // Otherwise vite preview treats `/assets` as the physical asset directory
        // and a direct refresh of the asset library can return 404.
        assetsDir: "static",
        rolldownOptions: {
            output: {
                strictExecutionOrder: true,
                codeSplitting: {
                    // Keep route-level lazy imports isolated. Recursively merging dependencies
                    // pulls unrelated pages into the initial modulepreload graph.
                    includeDependenciesRecursively: false,
                    minSize: 40 * 1024,
                    groups: [
                        {
                            // Shared interop helpers must not be emitted into a route entry:
                            // AntD would import that entry back and execute its bootstrap early.
                            name: "vendor-babel-runtime",
                            minSize: 0,
                            test: /node_modules[\\/]@babel[\\/]runtime[\\/]/,
                            priority: 40,
                        },
                        {
                            name: "vendor-react",
                            test: /node_modules[\\/](?:react(?:-dom|-router|-router-dom)?|scheduler|zustand|use-sync-external-store|@tanstack[\\/](?:query-core|react-query))[\\/]/,
                            priority: 30,
                        },
                        {
                            name: "vendor-icons",
                            test: /node_modules[\\/](?:lucide-react|@ant-design[\\/]icons)[\\/]/,
                            priority: 20,
                            entriesAware: true,
                            entriesAwareMergeThreshold: 48 * 1024,
                        },
                        {
                            name: "vendor-antd",
                            test: /node_modules[\\/](?:antd|@ant-design|@rc-component|rc-[^\\/]+|dayjs)[\\/]/,
                            priority: 10,
                            entriesAware: true,
                            entriesAwareMergeThreshold: 80 * 1024,
                        },
                    ],
                },
            },
        },
    },
});
