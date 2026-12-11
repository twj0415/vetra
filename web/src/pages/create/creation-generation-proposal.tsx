import { Button } from "antd";
import { Image, Video } from "lucide-react";
import type { CreationGenerationProposal } from "@/services/api/agent-assistant";
import { CreationCopyButton } from "./creation-reply-actions";
import { proposalOptionLabels } from "./creation-proposal-options";

/**
 * 文本模式给出的生成方案。卡片把提示词和建议参数带入输入区并切到对应模式，
 * 真正生成仍由用户点“生成”，费用与参数确认走原来的路径。
 */
export function CreationGenerationProposals({ proposals, disabled, onUse }: { proposals: CreationGenerationProposal[]; disabled?: boolean; onUse: (proposal: CreationGenerationProposal) => void }) {
    if (!proposals.length) return null;
    return <div className="creation-generation-proposals" role="group" aria-label="生成方案">{proposals.map(proposal => {
        const video = proposal.kind === "video";
        const Icon = video ? Video : Image, labels = proposalOptionLabels(proposal.options);
        return <section key={proposal.id} className="creation-generation-proposal" aria-label={`${video ? "视频" : "图片"}方案：${proposal.title}`}>
            <header><Icon size={16} aria-hidden /><strong>{proposal.title}</strong><span>{video ? "视频" : "图片"}</span></header>
            <p>{proposal.prompt}</p>
            {labels.length ? <ul className="creation-generation-proposal-options" aria-label="建议参数，点击去生成后应用到生成设置" title="点击去生成后应用到生成设置，模型不支持的项保留原设置">{labels.map(label => <li key={label}>{label}</li>)}</ul> : null}
            <footer>
                <CreationCopyButton text={proposal.prompt} label="复制提示词" />
                <Button type="primary" size="small" disabled={disabled} onClick={() => onUse(proposal)}>{video ? "去生成视频" : "去生成图片"}</Button>
            </footer>
        </section>;
    })}</div>;
}
