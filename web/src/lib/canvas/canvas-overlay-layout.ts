// Adapted from Open AI Canvas. See LICENSE and NOTICE.

export type CanvasOverlayBounds = { left: number; top: number; right: number; bottom: number };
type Size = { width: number; height: number };

export function canvasToolbarLayoutLevel(availableWidth: number, measuredWidths: readonly number[], current: number) {
    for (let level = 0; level < current; level++) {
        if (measuredWidths[level] > 0 && measuredWidths[level] <= availableWidth) return level;
    }
    return measuredWidths[current] > availableWidth ? Math.min(2, current + 1) : current;
}

export function avoidCanvasNodePanels(anchor: { left: number; top: number }, size: Size, bounds: CanvasOverlayBounds, panels: readonly CanvasOverlayBounds[]) {
    let { left, top } = anchor;
    const halfWidth = size.width / 2;
    for (const panel of panels) {
        if (left + halfWidth <= panel.left || left - halfWidth >= panel.right || top <= panel.top || top - size.height >= panel.bottom) continue;
        if (panel.left - bounds.left >= size.width + 8) left = panel.left - halfWidth - 8;
        else if (bounds.right - panel.right >= size.width + 8) left = panel.right + halfWidth + 8;
        else if (panel.top - bounds.top >= size.height + 8) top = panel.top - 8;
        else if (bounds.bottom - panel.bottom >= size.height + 8) top = panel.bottom + size.height + 8;
    }
    return { left, top };
}

export function canvasBottomRowLayout(controls: { left: number; right: number }, row: { left: number; right: number }, toolbarWidth: number, gap: number) {
    const maxShift = Math.max(0, Math.floor((row.right - row.left - toolbarWidth) / 2));
    const shiftFrom = (start: number) => Math.min(maxShift, Math.max(0, Math.round((start - row.left) / 2)));
    const besideControls = controls.right + gap;
    if (besideControls + toolbarWidth > row.right) return { shift: shiftFrom(controls.left), stacked: true };
    const clearControls = Math.ceil(besideControls - (row.left + row.right - toolbarWidth) / 2);
    return { shift: Math.min(maxShift, Math.max(shiftFrom(controls.left), clearControls, 0)), stacked: false };
}
