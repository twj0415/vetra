import { resolve } from "node:path";
import { mergeConfig } from "vite";
import app from "../../vite.config";

export default mergeConfig(app, {
    build: {
        rolldownOptions: {
            input: {
                index: resolve(import.meta.dirname, "../../index.html"),
                "media-acceptance": resolve(import.meta.dirname, "tauri-media-acceptance.ts"),
            },
            output: {
                entryFileNames: (chunk: { name: string }) => chunk.name === "media-acceptance" ? "static/media-acceptance.js" : "static/[name]-[hash].js",
            },
        },
    },
});
