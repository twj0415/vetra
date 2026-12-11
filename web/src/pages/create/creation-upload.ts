import { ASSISTANT_ATTACHMENT_FILE_TYPES } from "@/lib/assistant-attachment-files";
import type { ModelCapabilityConfig } from "@/lib/model-capabilities";

export function creationUploadTypes(mode: "text" | "image" | "video", capability?: ModelCapabilityConfig) {
    return ASSISTANT_ATTACHMENT_FILE_TYPES.filter(type => {
        if (mode === "text") return true;
        if (mode === "image") return type.kind === "image" && (!capability?.image || capability.image.references.maxImages > 0);
        const refs = capability?.video?.references;
        return type.kind === "image" ? !refs || refs.maxImages > 0
            : type.kind === "video" ? !refs || refs.maxVideos > 0
                : type.kind === "audio" && (!refs || refs.maxAudios > 0);
    });
}
