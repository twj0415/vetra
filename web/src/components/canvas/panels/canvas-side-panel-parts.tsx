import { Tooltip } from "antd";
import { Search, X } from "lucide-react";
import type { ReactNode } from "react";

/** 面板顶栏：标题、计数或副标题、右侧操作和关闭。 */
export function CanvasSidePanelHeader({ title, count, meta, actions, onClose }: { title: string; count?: number; meta?: ReactNode; actions?: ReactNode; onClose: () => void }) {
    return (
        <header className="canvas-side-panel-header">
            <h2 className="canvas-side-panel-title" id="canvas-side-panel-title">
                <span className="canvas-side-panel-title-text">{title}</span>
                {typeof count === "number" ? <span className="canvas-side-panel-count">{count.toLocaleString("zh-CN")}</span> : null}
                {meta ? <span className="canvas-side-panel-meta">{meta}</span> : null}
            </h2>
            {actions}
            <Tooltip title={`关闭${title}`}>
                <button type="button" className="canvas-side-icon-button" aria-label={`关闭${title}面板`} onClick={onClose}>
                    <X />
                </button>
            </Tooltip>
        </header>
    );
}

/** 面板内搜索：有内容时按 Esc 先清空，再按 Esc 才关闭面板。 */
export function CanvasSidePanelSearch({ value, placeholder, label, onChange, onEnter }: { value: string; placeholder: string; label: string; onChange: (value: string) => void; onEnter?: () => void }) {
    return (
        <label className="canvas-side-search">
            <Search aria-hidden />
            <input
                type="search"
                value={value}
                placeholder={placeholder}
                aria-label={label}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    // 输入法选词时的回车和 Esc 只作用于候选词。
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Enter" && onEnter) {
                        event.preventDefault();
                        onEnter();
                        return;
                    }
                    if (event.key !== "Escape" || !value) return;
                    event.preventDefault();
                    event.stopPropagation();
                    onChange("");
                }}
            />
        </label>
    );
}

export type CanvasSideChipOption<T extends string> = { value: T; label: string; count?: number; tone?: "attention" };

/** 类型或状态筛选，持久切换用 aria-pressed。 */
export function CanvasSidePanelChips<T extends string>({ options, value, label, onChange }: { options: CanvasSideChipOption<T>[]; value: T; label: string; onChange: (value: T) => void }) {
    return (
        <div className="canvas-side-chips" role="group" aria-label={label}>
            {options.map((option) => (
                <button key={option.value} type="button" className="canvas-side-chip" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
                    {option.tone === "attention" && option.count ? <i className="canvas-side-dot" aria-hidden /> : null}
                    {option.label}
                    {typeof option.count === "number" ? <b>{option.count.toLocaleString("zh-CN")}</b> : null}
                </button>
            ))}
        </div>
    );
}

export function CanvasSidePanelEmpty({ icon, title, description, action }: { icon: ReactNode; title: string; description?: string; action?: ReactNode }) {
    return (
        <div className="canvas-side-empty" role="status">
            <span className="canvas-side-empty-icon" aria-hidden>{icon}</span>
            <h3>{title}</h3>
            {description ? <p>{description}</p> : null}
            {action}
        </div>
    );
}

/** 图标按钮：提示文字走 Tooltip，不用原生 title。 */
export function CanvasSideIconButton({ label, icon, disabled, onClick }: { label: string; icon: ReactNode; disabled?: boolean; onClick: () => void }) {
    return (
        <Tooltip title={label}>
            <button type="button" className="canvas-side-icon-button" aria-label={label} disabled={disabled} onClick={(event) => { event.stopPropagation(); onClick(); }}>
                {icon}
            </button>
        </Tooltip>
    );
}
