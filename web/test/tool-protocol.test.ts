import { expect, test } from "bun:test";
import { readToolProtocolHttpError, refusedStrictParameter, requestWithStrictFallback, ToolProtocolHTTPError } from "../src/services/api/tool-protocol";
import type { ResponseFunctionTool } from "../src/services/api/image-contracts";

const tool: ResponseFunctionTool = { type: "function", function: { name: "result", parameters: { type: "object" }, strict: true } };
const rejection = (status: number, code: string, parameter: string, providerMessage = "") => new ToolProtocolHTTPError(status, code, parameter, providerMessage, "request failed");

test("strict downgrade requires explicit upstream parameter evidence", () => {
    expect(refusedStrictParameter(rejection(400, "unsupported_parameter", "tools[0].function.strict"), "tools[0].function.strict")).toBe(true);
    expect(refusedStrictParameter(rejection(400, "unsupported_parameter", "strict"), "tools[0].function.strict")).toBe(true);
    expect(refusedStrictParameter(rejection(422, "", "", "Unknown parameter: 'tools[0].function.strict'"), "tools[0].function.strict")).toBe(true);
    expect(refusedStrictParameter(rejection(400, "invalid_schema", "tools[0].function.strict"), "tools[0].function.strict")).toBe(false);
    expect(refusedStrictParameter(rejection(400, "unsupported_parameter", "strict", "invalid schema"), "tools[0].function.strict")).toBe(false);
    expect(refusedStrictParameter(rejection(429, "unsupported_parameter", "tools[0].function.strict"), "tools[0].function.strict")).toBe(false);
    expect(refusedStrictParameter(rejection(400, "unsupported_parameter", "tools[0].function.parameters"), "tools[0].function.strict")).toBe(false);
});

test("HTTP rejection parsing preserves provider fields and ignores local envelope", async () => {
    const upstream = new Response(JSON.stringify({ error: { code: "unsupported_parameter", param: "strict", message: "strict is unsupported" } }), { status: 400 });
    const error = await readToolProtocolHttpError(upstream, "请求失败");
    expect(refusedStrictParameter(error, "tools[0].function.strict")).toBe(true);
    const local = new Response(JSON.stringify({ code: 400, reason: "bad_request", msg: "strict is unsupported" }), { status: 400 });
    const localError = await readToolProtocolHttpError(local, "请求失败");
    expect(refusedStrictParameter(localError, "tools[0].function.strict")).toBe(false);
});

test("one compatible retry only after strict rejection", async () => {
    const observed: Array<boolean | undefined> = [];
    const send = async (definitions: ResponseFunctionTool[]) => {
        observed.push(definitions[0].function.strict);
        if (observed.length === 1) throw rejection(400, "unsupported_parameter", "tools[0].function.strict");
        return "ok";
    };
    expect(await requestWithStrictFallback([tool], "strict", "chat-completion", send)).toBe("ok");
    expect(observed).toEqual([true, undefined]);
    expect(tool.function.strict).toBe(true);
});

test("invalid output, cancellation and compatible configuration do not replay", async () => {
    let calls = 0;
    await expect(requestWithStrictFallback([tool], "strict", "chat-completion", async () => { calls++; throw Error("invalid JSON"); })).rejects.toThrow("invalid JSON");
    expect(calls).toBe(1);
    const controller = new AbortController(); controller.abort();
    await expect(requestWithStrictFallback([tool], "strict", "chat-completion", async () => { calls++; throw rejection(400, "unsupported_parameter", "tools[0].function.strict"); }, controller.signal)).rejects.toThrow();
    expect(calls).toBe(2);
    const modes: Array<boolean | undefined> = [];
    await requestWithStrictFallback([tool], "compatible", "responses", async defs => { modes.push(defs[0].function.strict); return "ok"; });
    expect(modes).toEqual([undefined]);
});


test("second strict tool can authorize one bounded retry", async () => {
    const observed: Array<Array<boolean | undefined>> = [];
    const tools = [tool, { ...tool, function: { ...tool.function, name: "second" } }];
    const result = await requestWithStrictFallback(tools, "strict", "responses", async definitions => {
        observed.push(definitions.map(definition => definition.function.strict));
        if (observed.length === 1) throw rejection(400, "unsupported_parameter", "tools[1].strict");
        return "ok";
    });
    expect(result).toBe("ok");
    expect(observed).toEqual([[true, true], [undefined, undefined]]);
});
