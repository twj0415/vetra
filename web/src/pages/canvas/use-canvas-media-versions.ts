import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";

import { findAvailableGenerationGroupPosition } from "@/lib/canvas/canvas-generation-layout";
import { adoptMediaVersion, createNodeFromMediaVersion, MEDIA_VERSION_BLOCK_REASON, mediaVersionBlock, removeMediaVersion } from "@/lib/canvas/canvas-media-versions";
import { captureUserScope, userScopeMatches } from "@/lib/user-scope-guard";
import { resolveMediaUrl } from "@/services/file-storage";
import { resolveImageUrl } from "@/services/image-storage";
import { CanvasNodeType, type CanvasMediaVersionMedia, type CanvasNodeData } from "@/types/canvas";
import { getErrorMessage } from "@/lib/errors";

type UseCanvasMediaVersionsOptions = {
    readOnly: boolean;
    nodesRef: { current: CanvasNodeData[] };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setSelectedNodeIds: Dispatch<SetStateAction<Set<string>>>;
    setSelectedConnectionId: Dispatch<SetStateAction<string | null>>;
};

const VERSION_MEDIA_MISSING = "这个版本的文件读不到了，可能已被清理";

/**
 * 历史里只存 storageKey 时没有可直接显示的地址，切换或取出前先解析出来；
 * 节点的 content 一直是可渲染地址，其余读取路径不需要知道版本历史的存在。
 */
async function resolveVersionMedia(type: CanvasNodeData["type"], media: CanvasMediaVersionMedia): Promise<Partial<CanvasMediaVersionMedia>> {
    const resolved: Partial<CanvasMediaVersionMedia> = {};
    if (media.storageKey && !media.content) {
        const content = type === CanvasNodeType.Image ? await resolveImageUrl(media.storageKey, "") : await resolveMediaUrl(media.storageKey, "");
        if (!content) throw new Error(VERSION_MEDIA_MISSING);
        resolved.content = content;
    }
    const preview = media.videoPreview;
    if (preview?.storageKey && !preview.content) {
        const content = await resolveImageUrl(preview.storageKey, "").catch(() => "");
        // 封面读不到不影响播放，去掉封面后节点会重新截取。
        resolved.videoPreview = content ? { ...preview, content } : undefined;
    }
    return resolved;
}

/** 媒体版本历史：打开面板、切换、删除和另存为节点。所有写操作都经过锁定与生成中检查。 */
export function useCanvasMediaVersions({ readOnly, nodesRef, setNodes, setSelectedNodeIds, setSelectedConnectionId }: UseCanvasMediaVersionsOptions) {
    const { message } = App.useApp();
    const [mediaVersionNodeId, setMediaVersionNodeId] = useState<string | null>(null);

    const editableVersionNode = useCallback((nodeId: string) => {
        if (readOnly) {
            message.warning("当前画布为只读状态");
            return null;
        }
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if (!node) return null;
        const block = mediaVersionBlock(node);
        if (block) {
            message.warning(MEDIA_VERSION_BLOCK_REASON[block]);
            return null;
        }
        return node;
    }, [message, nodesRef, readOnly]);

    const adoptVersion = useCallback(async (nodeId: string, versionId: string) => {
        const node = editableVersionNode(nodeId);
        const version = node?.metadata?.mediaVersions?.find((item) => item.id === versionId);
        if (!node || !version) return false;
        const scope = captureUserScope();
        try {
            const resolved = await resolveVersionMedia(node.type, version.media);
            if (!userScopeMatches(scope)) return false;
            // 解析期间节点可能被删除、锁定或开始生成，以最新状态为准。
            const latest = nodesRef.current.find((item) => item.id === nodeId);
            if (!latest || mediaVersionBlock(latest)) return false;
            const adopted = adoptMediaVersion(latest, versionId, resolved);
            if (!adopted) throw new Error(VERSION_MEDIA_MISSING);
            nodesRef.current = nodesRef.current.map((item) => (item.id === nodeId ? adopted : item));
            setNodes((current) => current.map((item) => (item.id === nodeId ? adopted : item)));
            message.success(`已切换到 V${version.number}`);
            return true;
        } catch (error) {
            message.error(getErrorMessage(error, VERSION_MEDIA_MISSING));
            return false;
        }
    }, [editableVersionNode, message, nodesRef, setNodes]);

    const deleteVersion = useCallback((nodeId: string, versionId: string) => {
        const node = editableVersionNode(nodeId);
        if (!node) return false;
        const next = removeMediaVersion(node, versionId);
        if (!next) {
            message.warning("当前显示的版本不能删除");
            return false;
        }
        // 只移除历史记录；文件是否回收交给引用检查，撤销后版本可以恢复。
        nodesRef.current = nodesRef.current.map((item) => (item.id === nodeId ? next : item));
        setNodes((current) => current.map((item) => (item.id === nodeId ? next : item)));
        return true;
    }, [editableVersionNode, message, nodesRef, setNodes]);

    const extractVersion = useCallback(async (nodeId: string, versionId: string) => {
        if (readOnly) {
            message.warning("当前画布为只读状态");
            return false;
        }
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const version = node?.metadata?.mediaVersions?.find((item) => item.id === versionId);
        if (!node || !version) return false;
        const scope = captureUserScope();
        try {
            const resolved = await resolveVersionMedia(node.type, version.media);
            if (!userScopeMatches(scope)) return false;
            const latest = nodesRef.current.find((item) => item.id === nodeId);
            const extracted = latest ? createNodeFromMediaVersion(latest, versionId, resolved) : null;
            if (!extracted) throw new Error(VERSION_MEDIA_MISSING);
            const placed = { ...extracted, position: findAvailableGenerationGroupPosition(nodesRef.current, extracted.position, { width: extracted.width, height: extracted.height }) };
            nodesRef.current = [...nodesRef.current, placed];
            setNodes((current) => [...current, placed]);
            setSelectedNodeIds(new Set([placed.id]));
            setSelectedConnectionId(null);
            message.success(`已把 V${version.number} 另存为新节点`);
            return true;
        } catch (error) {
            message.error(getErrorMessage(error, VERSION_MEDIA_MISSING));
            return false;
        }
    }, [message, nodesRef, readOnly, setNodes, setSelectedConnectionId, setSelectedNodeIds]);

    return { mediaVersionNodeId, setMediaVersionNodeId, adoptVersion, deleteVersion, extractVersion };
}
