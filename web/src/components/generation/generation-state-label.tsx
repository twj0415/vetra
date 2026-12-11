import type { GenerationStateView } from "@/lib/generation-state-view";
import "./generation-state-label.css";

/** 列表和自带界面的节点共用状态标记，布局由调用方保留。 */
export function GenerationStateLabel({ view, title = false }: { view: GenerationStateView; title?: boolean }) {
    return <span className="generation-state-label" data-tone={view.tone} role={view.group === "failed" ? "alert" : "status"} title={view.description || view.title}>
        <i aria-hidden />{title ? view.title : view.badge}
    </span>;
}
