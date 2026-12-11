import type { ImageCapabilityConfig } from "./model-capabilities";
import { isVolcengineArkImageProtocol } from "./model-protocols";

export function seedreamProtocolFamily(model: string, protocol?: string) {
    return protocol === "openai-image" || isVolcengineArkImageProtocol(protocol) ? seedreamFamily(model) : "";
}

export function seedreamFamily(model = "") {
    const name = model.split("::").pop() || "";
    if (/^(?:doubao|dola)-seedream-5-0-pro-/.test(name)) return "pro";
    if (/^(?:doubao|dola)-seedream-5-0-flash-/.test(name)) return "flash";
    if (/^seedream-5-0-/.test(name)) return "lite";
    if (/^seedream-4-5-/.test(name)) return "4.5";
    if (/^seedream-4-0-/.test(name)) return "4.0";
    return "";
}

export function seedreamLayerDecompositionSupported(model: string, protocol?: string) {
    const family = seedreamProtocolFamily(model, protocol);
    if (family === "pro") return true;
    if (family === "flash") return !isVolcengineArkImageProtocol(protocol);
    return false;
}

export function seedreamImageCapability(model: string): ImageCapabilityConfig | undefined {
    const family = seedreamFamily(model);
    if (!family) return;
    const modern = family === "pro" || family === "flash";
    return {
        generation: true,
        ...(modern ? { layerDecomposition: true } : {}),
        references: { promptMaxChars: 32000, maxImages: modern ? 10 : 14, maxImageBytes: 30 * 1024 * 1024, maskSupported: false },
        size: { parameter: "size", values: modern ? ["1K", "1.5K", "2K"] : family === "lite" ? ["2K", "3K", "4K"] : family === "4.0" ? ["1K", "2K", "4K"] : ["2K", "4K"], default: "2K", allowCustom: true },
        quality: { supported: false, values: [], default: "auto" },
        transparentBackground: { supported: modern, default: false },
        responseFormat: { supported: true }, outputFormat: { supported: modern || family === "lite" }, maxOutputs: 15,
    };
}
