import type { SrtEntry, SubtitleHighlight } from "@/types/timeline";
import { outputSchema, validateStructuredValue } from "@/lib/structured-output";
interface SubtitleHighlightLLMResult {
    entryIndex: number;
    shouldHighlight: boolean;
    highlightText: string;
    start: number;
    end: number;
}

export function parseSubtitleHighlightResponse(payload: unknown, entries: SrtEntry[]): SubtitleHighlight[] {
    validateStructuredValue(payload, outputSchema("subtitle-highlights/v1"), "subtitle-highlights/v1");

    const rawHighlights = Array.isArray((payload as { highlights?: unknown[] }).highlights) ? (payload as { highlights: unknown[] }).highlights : [];
    const entryMap = new Map(entries.map((entry) => [entry.index, entry]));

    const seen = new Set<number>();
    const highlights = rawHighlights.flatMap((item) => {
        const selection = item as SubtitleHighlightLLMResult;
        if (seen.has(selection.entryIndex)) throw new Error(`字幕高亮重复引用字幕 ${selection.entryIndex}`);
        seen.add(selection.entryIndex);
        const entry = entryMap.get(selection.entryIndex);
        if (!entry) throw new Error(`字幕高亮引用了不存在的字幕 ${selection.entryIndex}`);
        if (!selection.shouldHighlight) {
            if (selection.highlightText || selection.start !== 0 || selection.end !== 0) {
                throw new Error(`字幕 ${selection.entryIndex} 未选择高亮却返回了高亮范围`);
            }
            return [];
        }
        if (selection.end <= selection.start || selection.end > entry.text.length ||
            selection.highlightText !== entry.text.slice(selection.start, selection.end)) {
            throw new Error(`字幕 ${selection.entryIndex} 的高亮范围与原文不一致`);
        }
        return [{
            entryIndex: selection.entryIndex,
            start: selection.start,
            end: selection.end,
            highlightText: selection.highlightText,
            sourceText: entry.text,
        }];
    });

    return highlights;
}
