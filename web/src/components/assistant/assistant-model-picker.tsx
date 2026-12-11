import { creativeCopy } from "@/constants/creative-copy";
import { ChannelModelSelect } from "@/components/channel-model-select";
import { assistantModelOptions, normalizeAssistantModel } from "@/lib/assistant-model";
import { assistantPickerOptions } from "@/lib/model-picker-options";
import { useConfigStore } from "@/stores/use-config-store";

export function AssistantModelPicker({ busy, popupClassName }: { busy: boolean; popupClassName?: string }) {
    const config = useConfigStore((state) => state.config);
    const selected = config.assistantModel ? normalizeAssistantModel(config, config.assistantModel) || undefined : "";
    const models = assistantModelOptions(config);
    const options = assistantPickerOptions(config);
    return (
        <ChannelModelSelect
            className="canvas-assistant-model"
            aria-label={`${creativeCopy.assistantName}模型`}
            size="small"
            variant="borderless"
            value={selected}
            placeholder={config.assistantModel && !selected ? "已选模型不可用，请重新选择" : models.length ? "请选择模型" : "暂无可用模型"}
            groups={options}
            popupClassName={popupClassName}
            disabled={busy || models.length === 0}
            placement="topLeft"
            onChange={(value) => {
                if (!busy && (value === "" || assistantModelOptions(useConfigStore.getState().config).includes(value))) {
                    useConfigStore.getState().updateConfig("assistantModel", value);
                }
            }}
        />
    );
}
