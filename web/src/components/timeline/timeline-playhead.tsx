type TimelinePlayheadProps = {
    offsetPx: number;
    color: string;
    timeLabel?: string;
};

export function TimelinePlayhead({ offsetPx, color, timeLabel }: TimelinePlayheadProps) {
    return (
        <div
            aria-hidden="true"
            data-timeline-playhead=""
            className="pointer-events-none absolute inset-y-0 z-[14] w-[var(--stroke-1)] -translate-x-1/2 bg-current"
            style={{ left: offsetPx, color }}
        >
            {timeLabel ? <span className="absolute left-2 top-2 whitespace-nowrap text-[var(--fs-tiny)] font-semibold leading-none tabular-nums">{timeLabel}</span> : null}
        </div>
    );
}
