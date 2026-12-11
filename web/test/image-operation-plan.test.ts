import { describe, expect, test } from "bun:test";
import { planImageTiles, resolveCropPixels, resolveUpscaleSize } from "../src/lib/canvas/image-operation-plan";

describe("local image pixel planning", () => {
    test("crop clamps both edges and rejects empty or non-finite rectangles", () => {
        expect(resolveCropPixels({ width: 101, height: 51 }, { x: 0.9, y: 0, width: 0.5, height: 1 })).toEqual({ x: 90, y: 0, width: 11, height: 51 });
        expect(resolveCropPixels({ width: 101, height: 51 })).toEqual({ x: 25, y: 0, width: 51, height: 51 });
        for (const rect of [{ x: 2, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 0, height: 1 }, { x: NaN, y: 0, width: 1, height: 1 }]) {
            expect(() => resolveCropPixels({ width: 101, height: 51 }, rect)).toThrow(RangeError);
        }
    });

    test("odd-sized grids cover each original pixel exactly once", () => {
        for (let rows = 1; rows <= 5; rows++) for (let columns = 1; columns <= 5; columns++) {
            const coverage = new Uint8Array(11 * 7);
            for (const tile of planImageTiles({ width: 11, height: 7 }, { rows, columns })) {
                for (let y = tile.y; y < tile.y + tile.height; y++) for (let x = tile.x; x < tile.x + tile.width; x++) coverage[y * 11 + x]++;
            }
            expect([...coverage].every((count) => count === 1)).toBe(true);
        }
    });

    test("invalid grids cannot create zero-pixel or excessive tiles", () => {
        for (const grid of [{ rows: 0, columns: 2 }, { rows: 2.5, columns: 2 }, { rows: 6, columns: 2 }, { rows: NaN, columns: 2 }]) {
            expect(() => planImageTiles({ width: 10, height: 10 }, grid)).toThrow(RangeError);
        }
        expect(() => planImageTiles({ width: 1, height: 1 }, { rows: 2, columns: 2 })).toThrow(RangeError);
    });

    test("resize retains aspect ratio and the existing 4K limit", () => {
        expect(resolveUpscaleSize(300, 200, 9000)).toEqual({ width: 4096, height: 2731 });
        expect(resolveUpscaleSize(200, 300, 1024)).toEqual({ width: 683, height: 1024 });
        for (const requested of [NaN, Infinity, 0, -1]) expect(() => resolveUpscaleSize(300, 200, requested)).toThrow(RangeError);
        expect(() => resolveUpscaleSize(0, 200, 1024)).toThrow(RangeError);
    });
});
