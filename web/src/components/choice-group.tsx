import { useRef, type KeyboardEvent, type ReactNode } from "react";
import "./choice-group.css";

export type ChoiceOption<V extends string | number = string> = {
    value: V;
    label: ReactNode;
    /** 选项前的图标或示意图，放在固定尺寸的槽位里，保证各项文字落在同一基线。 */
    icon?: ReactNode;
    ariaLabel?: string;
    title?: string;
    disabled?: boolean;
};

/**
 * ChoiceGroup — 多选一的按钮组（radiogroup）。
 * 一条浅底轨道包住全部选项，选中项抬起，让"只能选一个"在视觉上自明。
 * 键盘：方向键在组内移动并选中（多行时上下按列移动），Home/End 跳到首尾，Tab 只停留在选中项。
 */
export function ChoiceGroup<V extends string | number>({ options, value, onChange, ariaLabel, columns, className = "" }: {
    options: ChoiceOption<V>[];
    value: V | undefined;
    onChange: (value: V) => void;
    ariaLabel: string;
    /** 指定列数时按网格排列（每格等宽）；不指定时单行等分。 */
    columns?: number;
    className?: string;
}) {
    const items = useRef<Array<HTMLButtonElement | null>>([]);
    const selected = options.findIndex(option => option.value === value);
    const focusable = selected >= 0 ? selected : options.findIndex(option => !option.disabled);
    const move = (from: number, step: number) => {
        for (let offset = 1; offset <= options.length; offset += 1) {
            const index = (from + step * offset + options.length * Math.abs(step) * 2) % options.length;
            if (!options[index].disabled) return index;
        }
        return -1;
    };
    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const cols = columns || options.length;
        const target = event.key === "ArrowRight" ? move(index, 1) : event.key === "ArrowLeft" ? move(index, -1)
            : event.key === "ArrowDown" ? (columns ? move(index, cols) : move(index, 1)) : event.key === "ArrowUp" ? (columns ? move(index, -cols) : move(index, -1))
            : event.key === "Home" ? options.findIndex(option => !option.disabled) : event.key === "End" ? options.map(option => !option.disabled).lastIndexOf(true) : null;
        if (target === null) return;
        event.preventDefault();
        if (target < 0) return;
        onChange(options[target].value);
        items.current[target]?.focus();
    };
    return <div role="radiogroup" aria-label={ariaLabel} className={`choice-group${columns ? " is-grid" : ""} ${className}`.trim()} style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}>
        {options.map((option, index) => <button key={String(option.value)} ref={element => { items.current[index] = element; }} type="button" role="radio" aria-checked={index === selected} aria-label={option.ariaLabel} title={option.title}
            tabIndex={index === focusable ? 0 : -1} disabled={option.disabled} onClick={() => onChange(option.value)} onKeyDown={event => onKeyDown(event, index)}>
            {option.icon ? <span className="choice-group-icon" aria-hidden>{option.icon}</span> : null}
            <span className="choice-group-label">{option.label}</span>
        </button>)}
    </div>;
}

/** 比例示意：在固定槽位内按宽高比画一个描边矩形。 */
export function RatioShape({ ratio, size = 14 }: { ratio: string; size?: number }) {
    const [w, h] = ratio.split(":").map(Number);
    const width = w && h ? size * Math.min(1, w / h) : size, height = w && h ? size * Math.min(1, h / w) : size;
    return <span className="choice-group-ratio" style={{ width, height }} />;
}
