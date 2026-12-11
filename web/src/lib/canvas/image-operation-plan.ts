export interface PixelSize {
    width: number;
    height: number;
}

/** 选区使用相对原图的 0..1 坐标，与预览的 CSS 尺寸无关。 */
export interface ImageCropRect extends PixelSize {
    x: number;
    y: number;
}

export type ImageUpscaleAlgorithm = "nearest" | "bilinear" | "high";

export interface ImageUpscaleParams {
    targetLongEdge: number;
    algorithm: ImageUpscaleAlgorithm;
}

export interface ImageSplitParams {
    rows: number;
    columns: number;
}

export interface ImageSplitPiece {
    row: number;
    column: number;
    dataUrl: string;
}

export type ImageTile = ImageCropRect & { row: number; column: number };

export const MAX_UPSCALE_LONG_EDGE = 4096;
export const MAX_IMAGE_GRID = 5;

const isPositivePixelCount = (value: number) => Number.isSafeInteger(value) && value > 0;
const isGridCount = (value: number) => Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_GRID;

export function assertPixelSize(size: PixelSize): void {
    if (!isPositivePixelCount(size.width) || !isPositivePixelCount(size.height)) {
        throw new RangeError("图片尺寸必须是正整数");
    }
}

/** 长边缩放到目标值（上限 4K），短边按原比例取整且至少 1 像素。 */
export function resolveUpscaleSize(width: number, height: number, requested: number): PixelSize {
    assertPixelSize({ width, height });
    if (!(Number.isFinite(requested) && requested > 0)) throw new RangeError("目标尺寸无效");
    const longEdge = Math.min(MAX_UPSCALE_LONG_EDGE, Math.max(1, Math.round(requested)));
    const scaleShort = (short: number, long: number) => Math.max(1, Math.round((short * longEdge) / long));
    if (width >= height) return { width: longEdge, height: scaleShort(height, width) };
    return { width: scaleShort(width, height), height: longEdge };
}

/** 未给选区时取居中的最大正方形；给了选区则向外取整到整像素并裁到图片范围内。 */
export function resolveCropPixels(size: PixelSize, selection?: ImageCropRect): ImageCropRect {
    assertPixelSize(size);
    if (!selection) {
        const side = Math.min(size.width, size.height);
        return { x: Math.floor((size.width - side) / 2), y: Math.floor((size.height - side) / 2), width: side, height: side };
    }
    const values = [selection.x, selection.y, selection.width, selection.height];
    if (values.some((value) => !Number.isFinite(value)) || selection.width <= 0 || selection.height <= 0) {
        throw new RangeError("裁剪区域无效");
    }
    const left = Math.max(0, Math.floor(selection.x * size.width));
    const top = Math.max(0, Math.floor(selection.y * size.height));
    const right = Math.min(size.width, Math.ceil((selection.x + selection.width) * size.width));
    const bottom = Math.min(size.height, Math.ceil((selection.y + selection.height) * size.height));
    if (right <= left || bottom <= top) throw new RangeError("裁剪区域超出图片边界");
    return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 相邻切片共用同一条整数切线，所以每个原图像素恰好落在一块切片里。按行优先返回。 */
export function planImageTiles(size: PixelSize, grid: ImageSplitParams): ImageTile[] {
    assertPixelSize(size);
    if (!isGridCount(grid.rows) || !isGridCount(grid.columns)) throw new RangeError("切分行列数必须在 1 到 5 之间");
    if (grid.columns > size.width || grid.rows > size.height) throw new RangeError("切分数量不能超过图片像素尺寸");
    const columnLines = cutLines(size.width, grid.columns);
    const rowLines = cutLines(size.height, grid.rows);
    const tiles: ImageTile[] = [];
    for (let row = 0; row < grid.rows; row++) {
        for (let column = 0; column < grid.columns; column++) {
            tiles.push({
                row,
                column,
                x: columnLines[column],
                y: rowLines[row],
                width: columnLines[column + 1] - columnLines[column],
                height: rowLines[row + 1] - rowLines[row],
            });
        }
    }
    return tiles;
}

function cutLines(length: number, parts: number): number[] {
    const lines: number[] = [];
    for (let index = 0; index <= parts; index++) lines.push(Math.floor((length * index) / parts));
    return lines;
}
