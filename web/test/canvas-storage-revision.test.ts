import { expect, test } from "bun:test";

import { parseCanvasStorageDocument } from "../src/lib/canvas/canvas-storage-revision";

test("loads older canvas records without node arrays so later persistence can continue", () => {
    const document = parseCanvasStorageDocument(JSON.stringify({
        state: {
            projects: [{ id: "legacy-canvas", title: "Legacy canvas" }],
        },
    }));

    expect(document.state.projects).toHaveLength(1);
    expect(document.state.projects[0].title).toBe("Legacy canvas");
    expect(document.state.projects[0].nodes).toEqual([]);
    expect(document.state.projects[0].connections).toEqual([]);
    expect(document.state.projects[0].chatSessions).toEqual([]);
});

test("loads null graph arrays and session messages without losing canvas content", () => {
    const project = {
        id: "canvas-null-arrays",
        title: "Canvas with empty collections",
        revision: 7,
        nodes: [{ id: "kept-node" }],
        connections: null,
        chatSessions: [{ id: "session-a", title: "Chat", messages: null }],
    };
    const document = parseCanvasStorageDocument(JSON.stringify({ state: { projects: [project] } }));

    expect(document.state.projects[0]).toEqual({
        ...project,
        connections: [],
        chatSessions: [{ ...project.chatSessions[0], messages: [] }],
    });
});
