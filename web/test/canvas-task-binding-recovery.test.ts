import { expect, test } from "bun:test";

import { explainGenerationError } from "@/lib/generation-error";
import { ApiError } from "@/services/api/request";
import { isCanvasRevisionConflict } from "@/services/canvas-revision-conflict";
import { CanvasGenerationDurableAckError } from "@/services/canvas-generation-errors";

const conflict = new ApiError("节点已绑定到其他任务，未覆盖该节点", {
    status: 409, reason: "node_task_mismatch", requestId: "req-bind-conflict",
});



test("canvas binding conflicts are local result failures, not model parameter rejection", () => {
    const explanation = explainGenerationError(conflict);
    expect(explanation.category).toBe("result_target_unavailable");
    expect(explanation.httpStatus).toBe(409);
    expect(explanation.requestId).toBe("req-bind-conflict");
    expect(explanation.message).not.toContain("参数");
});

test("a task identity conflict is not treated as an outdated canvas revision", () => {
    expect(isCanvasRevisionConflict(conflict)).toBe(false);
    expect(new CanvasGenerationDurableAckError(conflict).code).toBe("result_target_unavailable");
    expect(isCanvasRevisionConflict(new ApiError("画布已有更新", { status: 409, reason: "stale_revision" }))).toBe(true);
});
