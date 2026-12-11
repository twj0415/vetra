import * as tools from "../../src/lib/canvas/canvas-image-data";

declare global {
    interface Window { __raster: typeof tools }
}
window.__raster = tools;
