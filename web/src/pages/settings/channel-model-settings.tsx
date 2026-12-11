import { useEffect, useState } from "react";
import { Alert, App, Button, Popconfirm, Segmented } from "antd";
import { ReferenceMediaTransportFields } from "./reference-media-transport-fields";
import { ChevronRight, FlaskConical } from "lucide-react";
import { ModelLogo } from "@/components/model-logo";
import { inferModelLogoIcon } from "@/lib/model-logo-inference";

import { ModelEditorModal } from "@/components/model-editor-modal";
import { ModelProtocolBrowser } from "@/components/model-protocol-browser";
import { testChannelModelConnection } from "@/lib/model-connection-test";
import { seedancePortraitLabel } from "@/lib/seedance-portrait";
import { ModelCapabilityEditor } from "@/components/model-capability-editor";
import { defaultModelCapabilityConfig, imageLayerDecompositionEnabled } from "@/lib/model-capabilities";
import { defaultProtocolForCapability, defaultProtocolForModel, inferProtocolCapabilityFromModel, modelProtocolCapability, modelProtocolDefinition, type ModelProtocol, type ModelProtocolDefinition, type ProtocolCapability } from "@/lib/model-protocols";
import { fetchPluginProviderCatalog } from "@/services/api/plugin-catalog";
import { modelOptionName, type ModelChannel } from "@/stores/use-config-store";
import { currentModelConnectionReceipt, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { getErrorMessage } from "@/lib/errors";
import { MEDIA_KIND_LABELS, type MediaKind } from "@/constants/labels";

type ModelProfile = NonNullable<ModelChannel["modelProfiles"]>[number];

export function ChannelModelSettings({ channel, onChange, draft = false }: { channel: ModelChannel; onChange: (profiles: ModelProfile[]) => void; draft?: boolean }) {
    const { message } = App.useApp();
    const [testingModel, setTestingModel] = useState("");
    const [editorTab, setEditorTab] = useState("protocol");
    const [protocolLoading, setProtocolLoading] = useState(true);
    const [protocolError, setProtocolError] = useState("");
    const [activeModel, setActiveModel] = useState<string | null>(null);
    const [availableProtocols, setAvailableProtocols] = useState<ModelProtocolDefinition[]>([]);
    const { receipts, record } = useModelConnectionTests();
    const testResult = activeModel ? currentModelConnectionReceipt(receipts, channel, activeModel) : undefined;

    useEffect(() => {
        let active = true;
        void fetchPluginProviderCatalog("user.custom-channel").then((items) => { if (active) setAvailableProtocols(items); })
            .catch((error) => { if (active) setProtocolError(getErrorMessage(error, "协议目录读取失败")); })
            .finally(() => { if (active) setProtocolLoading(false); });
        return () => { active = false; };
    }, []);

    if (!channel.models.length) return (
        <p className="channel-model-empty">暂无模型，请编辑渠道，在模型管理中获取列表或手动添加。</p>
    );

    const updateProfile = (model: string, patch: Partial<ModelProfile>) => {
        const defaultProtocol = inferProtocolCapabilityFromModel(model) === "video" ? channel.interfaceType : defaultProtocolForModel(model, availableProtocols);
        const defaultCap = modelProtocolCapability(defaultProtocol, availableProtocols) || inferProtocolCapabilityFromModel(model);
        const current = channel.modelProfiles?.find((item) => item.model === model) || {
            model,
            capability: defaultCap,
            protocol: defaultProtocol,
            capabilityConfig: defaultModelCapabilityConfig(defaultProtocol, model),
        };
        const nextProfile = { ...current, ...patch, model };
        if ("protocol" in patch) nextProfile.authType = modelProtocolDefinition(nextProfile.protocol, availableProtocols)?.authType;
        const next = [...(channel.modelProfiles || []).filter((item) => item.model !== model), nextProfile];
        onChange(next);
    };

    const testModel = async (model: string, capability: ModelProfile["capability"], protocol: ModelProtocol) => {
        setTestingModel(model);
        try {
            const detail = await testChannelModelConnection(channel, model, capability, protocol);
            record(channel, model, { success: true, detail });
            message.success("模型测试通过");
        } catch (error) {
            const detail = getErrorMessage(error, "模型测试失败");
            record(channel, model, { success: false, detail });
            message.error("模型测试失败，请查看测试结果");
        } finally {
            setTestingModel("");
        }
    };

    const activeModelProfile = activeModel ? channel.modelProfiles?.find((item) => item.model === activeModel) : undefined;
    const inferredProtocol = activeModel ? (inferProtocolCapabilityFromModel(activeModel) === "video" ? channel.interfaceType || "" : defaultProtocolForModel(activeModel, availableProtocols)) : "";
    const activeProtocol = activeModelProfile ? activeModelProfile.protocol || channel.interfaceType || "" : inferredProtocol;
    const activeCapability = activeModelProfile?.capability || modelProtocolCapability(activeProtocol, availableProtocols) || (activeModel ? inferProtocolCapabilityFromModel(activeModel) : "text");
    const layerDecomposition = activeCapability === "image" && imageLayerDecompositionEnabled(activeModelProfile?.capabilityConfig, activeProtocol);
    const models = channel.models.map((rawModel) => {
        const model = modelOptionName(rawModel);
        const profile = channel.modelProfiles?.find((item) => item.model === model);
        const protocol = profile ? profile.protocol || channel.interfaceType || "" : (inferProtocolCapabilityFromModel(model) === "video" ? channel.interfaceType || "" : defaultProtocolForModel(model, availableProtocols));
        const capability = profile?.capability || modelProtocolCapability(protocol, availableProtocols) || inferProtocolCapabilityFromModel(model);
        return { model, capability, displayName: seedancePortraitLabel(model) || profile?.displayName?.trim() || model };
    });
    const groups = (["text", "image", "video", "audio"] as const)
        .map((capability) => ({ capability, models: models.filter((item) => item.capability === capability) }))
        .filter((group) => group.models.length);

    return (
        <div className="channel-model-settings">
            {groups.map(({ capability, models: groupModels }) => (
                <section key={capability} className="channel-model-group" aria-label={`${capabilityLabel(capability)}模型`}>
                    <div className="channel-model-group-heading">
                        <h4>{capabilityLabel(capability)}</h4>
                        <span aria-label={`${groupModels.length} 个模型`}>{groupModels.length}</span>
                    </div>
                    <ul className="channel-model-list" aria-label={`${capabilityLabel(capability)}模型列表`}>
                        {groupModels.map(({ model, displayName }) => (
                            <li key={model}>
                                <button type="button" className="channel-model-row" aria-label={`配置 ${displayName}`} onClick={() => { setEditorTab("protocol"); setActiveModel(model); }}>
                                    <span className="channel-model-logo" aria-hidden><ModelLogo icon={channel.modelProfiles?.find((profile) => profile.model === model)?.icon || inferModelLogoIcon(model)} size={16} /></span>
                                    <span className="channel-model-name" title={displayName === model ? model : `${displayName} (${model})`}>
                                        {displayName}
                                    </span>
                                    <span className="channel-model-action">配置<ChevronRight aria-hidden className="size-3.5" /></span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            ))}
            <ModelEditorModal
                open={Boolean(activeModel)}
                busy={Boolean(testingModel)}
                title="编辑模型使用配置"
                subtitle={activeModel || ""}
                activeKey={editorTab}
                onTabChange={setEditorTab}
                onClose={() => setActiveModel(null)}
                footer={
                    <div className="model-editor-footer">
                        <span className="text-xs text-foreground/50">{draft ? "完成后，点击渠道弹窗底部的保存按钮" : "更改将自动保存到本地工作区"}</span>
                        <div className="model-editor-footer-actions">
                            <Popconfirm title="生成一次测试结果？" description="会向当前服务商提交真实生成任务，费用由服务商收取。结果可在任务中心查看。" okText="开始生成" cancelText="取消" onConfirm={() => { if (activeModel && activeProtocol) void testModel(activeModel, activeCapability, activeProtocol); }}>
                            <Button
                                icon={<FlaskConical className="size-4" />}
                                loading={Boolean(testingModel)}
                                disabled={layerDecomposition || !activeProtocol || protocolLoading || Boolean(protocolError)}
                            >
                                生成测试
                            </Button>
                            </Popconfirm>
                            <Button disabled={Boolean(testingModel)} onClick={() => setActiveModel(null)}>完成</Button>
                        </div>
                    </div>
                }
                items={activeModel ? [
                    {
                        key: "protocol",
                        label: "基本信息",
                        children: <div className="channel-model-protocol-layout" inert={Boolean(testingModel)}>
                            {!testingModel && testResult && <Alert type={testResult.success ? "success" : "error"} title={testResult.detail} showIcon />}
                            <section className="channel-model-capability-field">
                                <div className="text-xs font-medium">模型能力</div>
                                <Segmented<ProtocolCapability>
                                    block
                                    options={[{ label: "文本", value: "text" }, { label: "图片", value: "image" }, { label: "视频", value: "video" }, { label: "音频", value: "audio" }]}
                                    value={activeCapability}
                                    onChange={(nextCapability) => {
                                        const nextProtocol = availableProtocols.find((item) => item.value === activeProtocol && item.capability === nextCapability && item.enabled !== false)?.value || (nextCapability === "video" ? undefined : defaultProtocolForCapability(nextCapability, availableProtocols));
                                        updateProfile(activeModel, {
                                            protocol: nextProtocol,
                                            capability: nextCapability,
                                            capabilityConfig: nextCapability === "text" || nextCapability === "image" || nextCapability === "video" ? defaultModelCapabilityConfig(nextProtocol, activeModel) : undefined,
                                        });
                                    }}
                                />
                            </section>
                            <section className="channel-model-protocol-field">
                                <div className="text-xs font-medium">请求协议</div>
                                <ModelProtocolBrowser
                                    loading={protocolLoading}
                                    error={protocolError}
                                    capability={activeCapability}
                                    value={activeProtocol}
                                    protocols={availableProtocols}
                                    onChange={(nextProtocol) => updateProfile(activeModel, {
                                        protocol: nextProtocol,
                                        capabilityConfig: activeCapability === "text"
                                            ? activeModelProfile?.capabilityConfig || defaultModelCapabilityConfig(nextProtocol, activeModel)
                                            : activeCapability === "image" || activeCapability === "video" ? defaultModelCapabilityConfig(nextProtocol, activeModel) : undefined,
                                    })}
                                />
                            </section>
                        </div>,
                    },
                    {
                        key: "capabilities",
                        label: "能力与参数",
                        children: <div className="space-y-4" inert={Boolean(testingModel)}>
                            {layerDecomposition && <Alert type="info" title="图片拆层需要源图，当前无源图生成测试不适用。配置可保存，专用拆层测试入口尚未接入。" showIcon />}
                            {channel.scope !== "system" && activeCapability !== "text" && activeProtocol !== "full-video" && <ReferenceMediaTransportFields value={activeModelProfile?.referenceMediaTransport} onChange={(referenceMediaTransport) => updateProfile(activeModel, { referenceMediaTransport })} />}
                            {activeCapability === "text" || activeCapability === "image" || activeCapability === "video" ? (
                                <ModelCapabilityEditor
                                    capability={activeCapability}
                                    model={activeModel}
                                    value={activeModelProfile?.capabilityConfig || defaultModelCapabilityConfig(activeProtocol, activeModel)}
                                    protocol={activeProtocol}
                                    onChange={(capabilityConfig) => updateProfile(activeModel, { capabilityConfig })}
                                />
                            ) : <p className="text-xs text-foreground/50">当前模型类型无需额外配置引用与参数。</p>}
                        </div>,
                    },
                ] : []}
            />
        </div>
    );
}

function capabilityLabel(value: ModelProfile["capability"]) {
    return MEDIA_KIND_LABELS[value as MediaKind] ?? "待配置";
}
