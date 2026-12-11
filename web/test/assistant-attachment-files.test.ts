import { expect, test } from "bun:test";
import { ASSISTANT_ATTACHMENT_FILE_TYPES, assistantAttachmentFileAccept, assistantAttachmentFileKind } from "../src/lib/assistant-attachment-files";
import { creationUploadTypes } from "../src/pages/create/creation-upload";
import { modelCapabilityConfigFor } from "../src/lib/model-capabilities";
import { createModelChannel, defaultConfig } from "../src/stores/use-config-store";

test("file extension filtering rejects unreadable documents and arbitrary MIME types", () => {
    for (const extension of ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "exe", "epub", "heic", "tiff"]) {
        expect(assistantAttachmentFileKind({ name: `test.${extension}`, type: "image/png" })).toBeNull();
    }
    expect(assistantAttachmentFileKind({ name: "test.log", type: "text/plain" })).toBeNull();
    expect(assistantAttachmentFileKind({ name: "test.txt", type: "image/png" })).toBeNull();
    expect(assistantAttachmentFileKind({ name: "test.png", type: "video/mp4" })).toBeNull();
});

test("supported formats work with empty or generic browser MIME types and uppercase extensions", () => {
    for (const group of ASSISTANT_ATTACHMENT_FILE_TYPES) for (const extension of group.extensions) {
        for (const type of ["", "application/octet-stream"]) expect(assistantAttachmentFileKind({ name: `参考.${extension.toUpperCase()}`, type })).toBe(group.kind);
    }
    expect(assistantAttachmentFileKind({ name: "test", type: "image/png" })).toBeNull();
});

test("picker accept list and ingestion use the same mode and model restrictions", () => {
    const config = { ...defaultConfig, channels: [createModelChannel({ id: "studio", name: "Test", models: ["video"], modelProfiles: [{ model: "video", capability: "video", protocol: "sora" }] })] };
    const capability = modelCapabilityConfigFor(config, "studio::video");
    const video = creationUploadTypes("video", capability);
    expect(video.map(group => group.kind)).toEqual(["image"]);
    const image = creationUploadTypes("image");
    expect(assistantAttachmentFileKind({ name: "audio.wav", type: "audio/wav" }, image)).toBeNull();
    for (const types of [creationUploadTypes("text"), image, video]) {
        const accept = assistantAttachmentFileAccept(types).split(",");
        for (const type of ASSISTANT_ATTACHMENT_FILE_TYPES) for (const extension of type.extensions) {
            expect(assistantAttachmentFileKind({ name: `test.${extension}`, type: "" }, types) !== null).toBe(accept.includes(`.${extension}`));
        }
    }
});
