import { Button } from "antd";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";

export type CollectionToolbarProps = {
    children: ReactNode;
    trailing?: ReactNode;
    active?: boolean;
    onReset?: () => void;
    label?: string;
};

/** 清除当前筛选。 */
export function CollectionResetButton({ onReset }: { onReset: () => void }) {
    return <Button type="text" icon={<RotateCcw />} onClick={onReset}>重置</Button>;
}

/**
 * 内容库的浏览控件，不复用后台表格的筛选外框。
 * 放进 CollectionPage 的 toolbar 时，trailing（排序、分组等视图按钮）和“重置”由骨架移到右侧动作区，
 * 和页面动作排在一起；单独使用时仍排在控件右侧。
 */
export function CollectionToolbar({ children, trailing, active, onReset, label = "搜索与筛选" }: CollectionToolbarProps) {
    const reset = active && onReset ? <CollectionResetButton onReset={onReset} /> : null;
    return <section className="collection-toolbar" aria-label={label}>
        <div className="collection-toolbar-controls">{children}</div>
        {reset || trailing ? <div className="collection-toolbar-actions">{reset}{trailing}</div> : null}
    </section>;
}
// 用 Symbol.for 做插槽标记：热更新后函数引用会变，标记不会。
CollectionToolbar.slot = Symbol.for("vetra.collection-page.toolbar");
