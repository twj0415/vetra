import { createClientId } from "@/lib/client-id";
import { seedreamLayerDecompositionSupported, seedreamProtocolFamily } from "@/lib/seedream-image";
import { explainGenerationError } from "@/lib/generation-error";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import { IMAGE_LAYERS_LIMITS, readImageBlobDimensions, validateImageLayersDocument, type ImageLayer, type ImageLayersDocument } from "@/lib/image-layers/document";
import { assertUserScope, type CapturedUserScope } from "@/lib/user-scope-guard";
import { modelCapabilityConfigFor, imageLayerDecompositionEnabled } from "@/lib/model-capabilities";
import { channelHasGenerationCredential, modelOptionName, resolveModelChannel, resolveModelRequestConfig, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { parseBackendGenerationResult, submitBackendGenerationTask } from "@/services/api/generation-task";
import { createGenerationTask, findGenerationTaskByOperation, queryFailedGenerationProviderTask, queryGenerationTask, recoverGenerationTaskDelivery, waitForGenerationTask, type GenerationTask } from "@/services/api/task-center";
import { ApiError } from "@/services/api/request";
import { getResourceBlob, getResource, resourceIdFromStorageKey, resourceStorageKey } from "@/services/api/resources";
import { isReferenceHTTPSLink, type ResolveReferenceLinks } from "@/services/api/reference-link-replacement";

export type ImageLayersReceipt = {
    version: 1;
    sourceResourceId: string;
    model: string;
    operationId: string;
    projectId?: string;
    taskId?: string;
};

export type ImageLayersModelOptions = {
    sourceResourceId: string;
    projectId?: string;
    config: AiConfig;
    model: string;
    prompt?: string;
    layerCount?: number;
    expectedScope: CapturedUserScope;
    resume: boolean;
    signal: AbortSignal;
    resolveReferenceLinks?: ResolveReferenceLinks;
    onReceipt?: (receipt: ImageLayersReceipt) => void;
    onTask?: (task: GenerationTask) => void;
};

const receiptKey = (source: string) => `image-layers-job:${source}`;

export async function readImageLayersReceipt(source: string, scope: CapturedUserScope): Promise<ImageLayersReceipt | undefined> {
    assertUserScope(scope);
    const raw = await localForageStorageForScope(scope.userScope).getItem(receiptKey(source));
    assertUserScope(scope);
    if (!raw) return;
    const receipt = JSON.parse(raw) as ImageLayersReceipt;
    if (receipt.version !== 1 || receipt.sourceResourceId !== source || !receipt.operationId || !receipt.model) throw new Error("拆层任务记录无效，请在任务中心核对，避免重复提交");
    return receipt;
}

async function saveReceipt(receipt: ImageLayersReceipt, scope: CapturedUserScope) {
    assertUserScope(scope);
    await localForageStorageForScope(scope.userScope).setItem(receiptKey(receipt.sourceResourceId), JSON.stringify(receipt));
    assertUserScope(scope);
}

// Seedream bills every layer output by pixel tier (above 2.61 MP costs double on Pro). 2K always puts
// the base image in the higher tier, and 2K layers push results with more than about five layers past
// IMAGE_LAYERS_LIMITS.maxEstimatedBytes after the upstream has already charged for them.
export const SEEDREAM_LAYER_SIZE = "1.5K";

export function imageLayersModelConfig(config: AiConfig, model: string): AiConfig {
    if (!selectableModelsByCapability(config, "image", "layer-decomposition").includes(model)) throw new Error("请选择已启用图片拆层的模型");
    const channel = resolveModelChannel(config, model);
    const request = resolveModelRequestConfig(config, model);
    const family = seedreamProtocolFamily(modelOptionName(model), request.interfaceType);
    const seedream = family === "pro" || family === "flash";
    if (family === "flash" && !seedreamLayerDecompositionSupported(modelOptionName(model), request.interfaceType)) throw new Error("火山方舟 Seedream Flash 当前不支持图片拆层");
    if (!seedream && !imageLayerDecompositionEnabled(modelCapabilityConfigFor(config, model), request.interfaceType)) throw new Error("当前模型未启用图片拆层");
    if (!request.baseUrl.trim() || !channelHasGenerationCredential(channel, modelOptionName(model))) throw new Error("请先在模型设置中填写拆层渠道地址和密钥");
    return { ...config, taskWorkflowProvider: "model", model, imageModel: model, count: "1", size: seedream ? SEEDREAM_LAYER_SIZE : "auto", quality: "auto", transparentBackground: "false", systemPrompt: "", seedreamMode: seedream ? "layers" : undefined, seedreamOutputFormat: "png" };
}

async function findReceiptTask(receipt: ImageLayersReceipt, scope: CapturedUserScope, signal: AbortSignal) {
    assertUserScope(scope); signal.throwIfAborted();
    if (receipt.taskId) return queryGenerationTask(receipt.taskId, { expectedScope: scope, signal });
    // A lost admission response is observed, never silently submitted again.
    const task = await findGenerationTaskByOperation(receipt.operationId, receipt.projectId || "", signal);
    assertUserScope(scope); signal.throwIfAborted();
    if (!task) throw new Error("尚未找到这次拆层提交的回执，请稍后继续获取或在任务中心核对；不会自动重复提交");
    return task;
}

export class ImageLayersTaskUnconfirmedError extends Error {
    constructor(readonly operationId: string) {
        super("原拆层任务尚未确认结束。可继续获取原任务，或确认重复计费风险后解除关联");
        this.name = "ImageLayersTaskUnconfirmedError";
    }
}

function imageLayersTaskNeedsConfirmation(task: GenerationTask) {
    if (task.status === "succeeded" || ["completed", "failed", "cancelled"].includes(task.officialStatus || "") || task.providerCancelStatus === "confirmed") return false;
    const failure = explainGenerationError({ code: task.errorCode, message: task.error || "" }, { stage: task.stage, failureDiagnostics: task.failureDiagnostics });
    return failure.uncertain || task.errorCode === "submission_unknown"
        || task.officialStatus === "pending" || task.officialStatus === "processing"
        || task.providerCancelStatus === "requested" || task.providerCancelStatus === "uncertain"
        || Boolean((task.status === "failed" || task.status === "cancelled") && task.providerRequestId);
}

export async function clearCompletedImageLayersReceipt(source: string, scope: CapturedUserScope, signal: AbortSignal, options?: { acknowledgedOperationId?: string }) {
    return withImageLayersLock(source, scope, async () => {
        const receipt = await readImageLayersReceipt(source, scope);
        if (!receipt) return;
        if (options?.acknowledgedOperationId && options.acknowledgedOperationId !== receipt.operationId) throw new Error("拆层任务记录已变更，请重新核对当前任务");
        let task: GenerationTask | undefined;
        let needsConfirmation = true;
        try {
            task = await findReceiptTask(receipt, scope, signal);
            needsConfirmation = imageLayersTaskNeedsConfirmation(task);
            if (needsConfirmation && task.status === "failed" && task.providerRequestId && !options?.acknowledgedOperationId) {
                const recovery = await queryFailedGenerationProviderTask(task.id, scope, signal);
                task = recovery.task;
                // A fresh terminal provider response supersedes stale failure diagnostics.
                needsConfirmation = ["pending", "processing"].includes(recovery.providerStatus)
                    || !["failed", "cancelled", "canceled", "expired"].includes(recovery.providerStatus) && imageLayersTaskNeedsConfirmation(task);
            }
        } catch {
            assertUserScope(scope); signal.throwIfAborted();
            needsConfirmation = true;
        }
        if (task && !["succeeded", "failed", "cancelled"].includes(task.status)) throw new Error("原拆层任务仍在运行，请继续获取原任务或在任务中心停止任务后重试");
        if (needsConfirmation && !options?.acknowledgedOperationId) throw new ImageLayersTaskUnconfirmedError(receipt.operationId);
        assertUserScope(scope); signal.throwIfAborted();
        await localForageStorageForScope(scope.userScope).removeItem(receiptKey(source));
    });
}

export async function clearDeliveredImageLayersReceipt(source: string, scope: CapturedUserScope, taskId?: string) {
    if (!taskId) return false;
    return withImageLayersLock(source, scope, async () => {
        const receipt = await readImageLayersReceipt(source, scope);
        if (!receipt || receipt.taskId !== taskId) return false;
        assertUserScope(scope);
        await localForageStorageForScope(scope.userScope).removeItem(receiptKey(source));
        assertUserScope(scope);
        return true;
    });
}

export type LayerResultImage = {
    storageKey?: string;
    mimeType?: string;
    imageIndex?: number;
    z_index?: number;
    name?: string;
    description?: string;
    size?: string;
    output_format?: string;
    bounding_box?: { absolute?: number[] };
};

export async function imageLayersDocumentFromResult(
    images: readonly LayerResultImage[],
    read: (key: string) => Promise<Blob | null>,
    signal: AbortSignal,
): Promise<ImageLayersDocument> {
    if (images.length < 2 || images.length > IMAGE_LAYERS_LIMITS.maxLayers) throw new Error("模型未返回 2～17 个独立图层，请在任务中心核对结果");
    const loaded: Array<{ layer: LayerResultImage; blob: Blob; mimeType: "image/png" | "image/jpeg"; dimensions: { width: number; height: number }; index: number }> = [];
    const keys = new Set<string>();
    let total = 0;
    for (const [index, image] of images.entries()) {
        signal.throwIfAborted();
        if (!resourceIdFromStorageKey(image.storageKey) || keys.has(image.storageKey!)) throw new Error("模型图层尚未保存为独立本地资源，请继续获取原任务");
        keys.add(image.storageKey!);
        const blob = await read(image.storageKey!);
        signal.throwIfAborted();
        if (!blob || !blob.size) throw new Error(`图层 ${index + 1} 读取失败，可继续获取原任务，无需重新拆层`);
        total += blob.size;
        if (total > IMAGE_LAYERS_LIMITS.maxInputBytes) throw new Error("模型图层超过本地 64 MiB 输入限制");
        const mimeType = (blob.type || image.mimeType || "").toLowerCase();
        if (mimeType !== "image/png" && mimeType !== "image/jpeg") throw new Error(`图层 ${index + 1} 不是受支持的 PNG/JPEG 图片`);
        if (blob.type && image.mimeType && blob.type.toLowerCase() !== image.mimeType.toLowerCase()) throw new Error(`图层 ${index + 1} 的格式元数据不一致`);
        const header = new Uint8Array(await blob.slice(0, mimeType === "image/png" ? 33 : IMAGE_LAYERS_LIMITS.maxHeaderBytes).arrayBuffer());
        const dimensions = await readImageBlobDimensions(blob, mimeType);
        if (mimeType === "image/png" && header.length >= 26 && ![4, 6].includes(header[25]) && image.imageIndex !== 0 && image.z_index !== 0) throw new Error(`图层 ${index + 1} 不是带透明通道的 PNG，无法可靠导出`);
        loaded.push({ layer: image, blob, mimeType, dimensions, index });
    }
    const metadataPresent = loaded.some(({ layer }) => layer.imageIndex != null || layer.z_index != null || layer.bounding_box?.absolute != null);
    const base = metadataPresent
        ? loaded.find(item => item.layer.imageIndex === 0) || loaded.find(item => item.layer.z_index === 0) || loaded[0]
        : loaded[0];
    if (base.mimeType === "image/jpeg" && base !== loaded[0] && base.layer.imageIndex !== 0) throw new Error("JPEG 底图必须是模型返回的首张图");
    const width = base.dimensions.width, height = base.dimensions.height;
    const indexed = loaded.map((item, index) => {
        const isBase = item === base;
        const bounds = !isBase ? item.layer.bounding_box?.absolute : undefined;
        let left = 0, top = 0, renderWidth = width, renderHeight = height;
        if (bounds) {
            if (bounds.length !== 4 || !bounds.every(Number.isFinite)) throw new Error(`图层 ${index + 1} 的边界框无效`);
            [left, top] = bounds.slice(0, 2).map(Math.round);
            const right = Math.round(bounds[2]), bottom = Math.round(bounds[3]);
            renderWidth = right - left; renderHeight = bottom - top;
            if (renderWidth < 1 || renderHeight < 1 || left < 0 || top < 0 || right > width || bottom > height) throw new Error(`图层 ${index + 1} 的边界框超出底图范围`);
        } else if (!isBase && metadataPresent) {
            throw new Error(`图层 ${index + 1} 缺少模型边界框，无法准确还原位置`);
        }
        const name = item.layer.name?.trim() || (metadataPresent && isBase ? "底图" : `图层 ${index + 1}`);
        const layer: ImageLayer = {
            id: `layer-${item.layer.imageIndex ?? item.index + 1}`,
            name: name.slice(0, 128),
            image: item.blob.slice(0, item.blob.size, item.mimeType),
            mimeType: item.mimeType,
            storageKey: item.layer.storageKey,
            imageWidth: item.dimensions.width,
            imageHeight: item.dimensions.height,
            renderWidth,
            renderHeight,
            isBase: metadataPresent && isBase,
            zIndex: item.layer.z_index,
            description: item.layer.description?.slice(0, 2000),
            modelSize: item.layer.size?.slice(0, 64),
            outputFormat: item.layer.output_format?.slice(0, 32),
            left,
            top,
            visible: true,
            opacity: 1,
        };
        return { layer, originalIndex: item.index };
    }).sort((a, b) => (a.layer.zIndex ?? a.originalIndex) - (b.layer.zIndex ?? b.originalIndex) || a.originalIndex - b.originalIndex);
    const document: ImageLayersDocument = { version: 1, width, height, layers: indexed.map(item => item.layer) };
    validateImageLayersDocument(document);
    return document;
}

const pending = new Set<string>();

export async function runImageLayersModel(options: ImageLayersModelOptions): Promise<ImageLayersDocument> {
    return withImageLayersLock(options.sourceResourceId, options.expectedScope, () => runModel(options));
}

async function withImageLayersLock<T>(source: string, scope: CapturedUserScope, action: () => Promise<T>): Promise<T> {
    assertUserScope(scope);
    const key = `${scope.userScope}:${source}`;
    if (pending.has(key)) throw new Error("这张图片已有拆层操作正在获取结果");
    pending.add(key);
    try {
        if (typeof navigator !== "undefined" && navigator.locks) return await navigator.locks.request(key, { ifAvailable: true }, async lock => {
            if (!lock) throw new Error("另一个窗口正在处理这张图片，请稍后继续获取");
            return action();
        });
        return await action();
    } finally { pending.delete(key); }
}

async function runModel(options: ImageLayersModelOptions): Promise<ImageLayersDocument> {
    const { expectedScope: scope, signal } = options;
    assertUserScope(scope); signal.throwIfAborted();
    let receipt = await readImageLayersReceipt(options.sourceResourceId, scope);
    if (options.resume && !receipt) throw new Error("原任务记录已变更，请关闭后重新打开；不会自动提交新的拆层任务");
    let task: GenerationTask;
    if (receipt) {
        options.onReceipt?.(receipt);
        task = await findReceiptTask(receipt, scope, signal);
    } else {
        const config = imageLayersModelConfig(options.config, options.model);
        const source = await getResource(options.sourceResourceId, { expectedScope: scope, signal });
        assertUserScope(scope); signal.throwIfAborted();
        if (source.status !== "ready" || source.kind !== "image") throw new Error("原图尚未就绪，请等待保存完成");
        const admissionReceipt: ImageLayersReceipt = { version: 1, sourceResourceId: source.id, model: options.model, operationId: createClientId(), projectId: options.projectId };
        receipt = admissionReceipt;
        let submissionStarted = false;
        let referencePreparationRejected = false;
        try {
            task = await submitBackendGenerationTask({
                mode: "image", prompt: options.prompt?.trim() || "", config, projectId: options.projectId, signal, expectedScope: scope, clientOperationId: receipt.operationId,
                referenceImages: [{ id: source.id, name: "拆层原图", type: source.mimeType, dataUrl: "", storageKey: resourceStorageKey(source.id), width: source.width, height: source.height, bytes: source.size }],
                metadata: { source: "image-layer-decomposition", sourceResourceId: source.id, providerOptions: config.seedreamMode === "layers" ? {} : { [resolveModelRequestConfig(config, config.model).interfaceType || ""]: { num_layers: Math.min(16, Math.max(2, Math.round(options.layerCount || 4))) } } },
                resolveReferenceLinks: options.resolveReferenceLinks && (async (references, referenceSignal) => {
                    // This callback runs only after admission guarantees no task was created.
                    referencePreparationRejected = true;
                    const links = await options.resolveReferenceLinks!(references, referenceSignal);
                    referenceSignal?.throwIfAborted();
                    assertUserScope(scope);
                    if (links && references.every(item => isReferenceHTTPSLink(links[item.key] || ""))) referencePreparationRejected = false;
                    return links;
                }),
            }, {
                createId: createClientId, findTask: findGenerationTaskByOperation, waitTask: waitForGenerationTask,
                createTask: async (input, requestConfig) => {
                    await saveReceipt(admissionReceipt, scope);
                    options.onReceipt?.(admissionReceipt);
                    assertUserScope(scope); signal.throwIfAborted();
                    submissionStarted = true;
                    return createGenerationTask(input, requestConfig);
                },
            });
        } catch (error) {
            // Admission can ask for a public URL before creating any task.
            if (!submissionStarted || referencePreparationRejected || error instanceof ApiError && error.status && error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status)) {
                assertUserScope(scope);
                await localForageStorageForScope(scope.userScope).removeItem(receiptKey(source.id));
            }
            throw error;
        }
    }
    assertUserScope(scope);
    receipt = { ...receipt, taskId: task.id };
    await saveReceipt(receipt, scope);
    options.onReceipt?.(receipt); options.onTask?.(task);
    const recoveryDeadline = Date.now() + 120_000;
    while (options.resume && task.status === "failed") {
        assertUserScope(scope); signal.throwIfAborted();
        const recovery = await queryFailedGenerationProviderTask(task.id, scope, signal);
        assertUserScope(scope); signal.throwIfAborted();
        task = recovery.task;
        options.onTask?.(task);
        if (task.status === "succeeded") break;
        if (!["pending", "processing"].includes(recovery.providerStatus)) throw new Error("原拆层任务未返回可用图层，请在任务中心核对；不会重新提交生成");
        if (Date.now() >= recoveryDeadline) throw new Error("原拆层任务仍在上游处理，可稍后继续获取，无需重新拆层");
        await waitForLayerPoll(signal, 2000);
    }
    let completed = task.status === "succeeded" ? task : await waitForGenerationTask(task.id, { signal, expectedScope: scope, initialTask: task, onTaskUpdate: options.onTask });
    let deliveryRecovered = false;
    const deadline = Date.now() + 120_000;
    while (completed.resultState && completed.resultState !== "READY" && completed.resultState !== "NOT_AVAILABLE") {
        assertUserScope(scope); signal.throwIfAborted();
        if (completed.resultState === "FAILED_PERMANENT") throw new Error("图层资源保存失败，请在任务中心核对原任务；拆层回执已保留");
        if (completed.resultState === "FAILED_RETRYABLE" && !deliveryRecovered) {
            deliveryRecovered = true;
            completed = await recoverGenerationTaskDelivery(completed.id, { expectedScope: scope, signal });
            options.onTask?.(completed);
            if (completed.resultState === "READY") break;
        }
        if (Date.now() >= deadline) throw new Error("图层仍在保存，可稍后继续获取原任务，无需重新拆层");
        await waitForLayerPoll(signal, 1000);
        completed = await queryGenerationTask(task.id, { signal, expectedScope: scope });
        options.onTask?.(completed);
        if (completed.status !== "succeeded") throw new Error(completed.error || "原任务状态已变更，请在任务中心核对");
    }
    assertUserScope(scope); signal.throwIfAborted();
    const result = completed.resultJson ? parseBackendGenerationResult(completed) : undefined;
    const metadataByIndex = new Map((result?.imageLayers || []).map(layer => [layer.imageIndex, layer]));
    const images = completed.outputs?.length
        ? [...completed.outputs].sort((a, b) => a.outputIndex - b.outputIndex).map((output, index) => {
            if (output.outputIndex !== index || output.mediaType !== "image" || !output.resourceId) throw new Error("模型图层尚未全部保存为独立本地资源，请继续获取原任务");
            return { ...metadataByIndex.get(index), storageKey: resourceStorageKey(output.resourceId), mimeType: result?.images?.[index]?.mimeType };
        })
        : (result?.images || []).map((image, index) => ({ ...image, ...metadataByIndex.get(index) }));
    const document = await imageLayersDocumentFromResult(images, key => getResourceBlob(key, { signal, expectedScope: scope }), signal);
    return { ...document, taskId: completed.id, model: receipt.model };
}

function waitForLayerPoll(signal: AbortSignal, intervalMs: number) {
    return new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, intervalMs);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
    });
}
