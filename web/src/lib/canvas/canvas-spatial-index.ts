export type CanvasSpatialBounds = {
    left: number;
    top: number;
    right: number;
    bottom: number;
};

export type CanvasSpatialIndexEntry<T> = {
    id: string;
    bounds: CanvasSpatialBounds;
    value: T;
};

type GridCellRange = { minColumn: number; maxColumn: number; minRow: number; maxRow: number };

export type CanvasSpatialIndex<T> = {
    query: (bounds: CanvasSpatialBounds, limit?: number) => T[];
};

const DEFAULT_CELL_SIZE = 1024;
const MAX_CELLS_PER_ENTRY = 256;

/** Builds a uniform-grid index while retaining source order for deterministic rendering. */
export function buildCanvasSpatialIndex<T>(entries: CanvasSpatialIndexEntry<T>[], cellSize = DEFAULT_CELL_SIZE): CanvasSpatialIndex<T> {
    const gridSize = Number.isFinite(cellSize) && cellSize > 0 ? cellSize : DEFAULT_CELL_SIZE;
    const cells = new Map<string, number[]>();
    const broadEntries: number[] = [];
    const validEntries: CanvasSpatialIndexEntry<T>[] = [];

    for (const entry of entries) {
        const bounds = validBounds(entry.bounds);
        if (!bounds || !entry.id) continue;

        const entryIndex = validEntries.push({ ...entry, bounds }) - 1;
        const range = cellsCoveredBy(bounds, gridSize);
        if (cellCount(range) > MAX_CELLS_PER_ENTRY) {
            broadEntries.push(entryIndex);
            continue;
        }

        forEachCell(range, (column, row) => {
            const key = cellKey(column, row);
            const bucket = cells.get(key);
            if (bucket) bucket.push(entryIndex);
            else cells.set(key, [entryIndex]);
        });
    }

    return {
        query(queryBounds, limit) {
            const bounds = validBounds(queryBounds);
            if (!bounds || validEntries.length === 0) return [];

            const resultLimit = Number.isFinite(limit) && limit! > 0 ? Math.floor(limit!) : null;
            const range = cellsCoveredBy(bounds, gridSize);
            const candidates = cellCount(range) > MAX_CELLS_PER_ENTRY
                ? allEntryIndexes(validEntries.length)
                : collectCandidates(range, cells, broadEntries);

            candidates.sort((left, right) => left - right);
            const matches: T[] = [];
            for (const index of candidates) {
                const entry = validEntries[index];
                if (!overlaps(entry.bounds, bounds)) continue;
                matches.push(entry.value);
                if (resultLimit !== null && matches.length >= resultLimit) break;
            }
            return matches;
        },
    };
}

export function canvasNodeBounds(node: { position: { x: number; y: number }; width: number; height: number }): CanvasSpatialBounds {
    return {
        left: node.position.x,
        top: node.position.y,
        right: node.position.x + node.width,
        bottom: node.position.y + node.height,
    };
}

function validBounds(bounds: CanvasSpatialBounds | undefined): CanvasSpatialBounds | null {
    if (!bounds) return null;
    const { left, top, right, bottom } = bounds;
    if (![left, top, right, bottom].every(Number.isFinite) || left >= right || top >= bottom) return null;
    return { left, top, right, bottom };
}

function cellsCoveredBy(bounds: CanvasSpatialBounds, cellSize: number): GridCellRange {
    return {
        minColumn: Math.floor(bounds.left / cellSize),
        maxColumn: Math.ceil(bounds.right / cellSize) - 1,
        minRow: Math.floor(bounds.top / cellSize),
        maxRow: Math.ceil(bounds.bottom / cellSize) - 1,
    };
}

function cellCount(range: GridCellRange) {
    if (![range.minColumn, range.maxColumn, range.minRow, range.maxRow].every(Number.isFinite)) return Infinity;
    return (range.maxColumn - range.minColumn + 1) * (range.maxRow - range.minRow + 1);
}

function forEachCell(range: GridCellRange, visit: (column: number, row: number) => void) {
    for (let row = range.minRow; row <= range.maxRow; row++) {
        for (let column = range.minColumn; column <= range.maxColumn; column++) visit(column, row);
    }
}

function cellKey(column: number, row: number) {
    return `${column}:${row}`;
}

function collectCandidates(range: GridCellRange, cells: Map<string, number[]>, broadEntries: number[]) {
    const candidates = new Set<number>(broadEntries);
    forEachCell(range, (column, row) => {
        for (const entryIndex of cells.get(cellKey(column, row)) || []) candidates.add(entryIndex);
    });
    return [...candidates];
}

function allEntryIndexes(count: number) {
    return Array.from({ length: count }, (_, index) => index);
}

function overlaps(first: CanvasSpatialBounds, second: CanvasSpatialBounds) {
    return first.left < second.right && first.right > second.left && first.top < second.bottom && first.bottom > second.top;
}
