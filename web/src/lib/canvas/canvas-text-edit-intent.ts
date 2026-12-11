// 新建文本节点后直接进入正文编辑：创建方登记一次，节点挂载时取走。
// 只存在本页内存里且很快过期，节点没挂载（例如被视口裁掉）时不会在之后突然进入编辑。
const INTENT_TTL_MS = 3000;
const pending = new Map<string, number>();

export function requestCanvasNodeTextEdit(nodeId: string) {
    pending.set(nodeId, Date.now());
}

export function takeCanvasNodeTextEdit(nodeId: string) {
    const requestedAt = pending.get(nodeId);
    pending.delete(nodeId);
    return requestedAt !== undefined && Date.now() - requestedAt <= INTENT_TTL_MS;
}
