import { Button, Input, Select } from "antd";
import { ImagePlus, Plus, Search } from "lucide-react";
import type { ReactNode } from "react";

export function CreationInspirationSurface({ children }: { children: ReactNode }) {
    return <section className="creation-inspirations" aria-labelledby="creation-inspirations-heading" data-canvas-no-zoom data-canvas-wheel-scroll>{children}</section>;
}

export function CreationInspirationToolbar({ mode, modes, categories, category, search, addDisabled, readOnly = false, onMode, onCategory, onSearch, onAdd }: {
    mode: string;
    modes: { value: string; label: string }[];
    categories: string[];
    category: string;
    search: string;
    addDisabled?: boolean;
    readOnly?: boolean;
    onMode: (value: string) => void;
    onCategory: (value: string) => void;
    onSearch: (value: string) => void;
    onAdd: () => void;
}) {
    return <div className="inspiration-toolbar">
        <div className="inspiration-toolbar-left">
            <h2 id="creation-inspirations-heading">灵感作品</h2>
            <Select className="inspiration-mode-filter" aria-label="筛选创作模式" value={mode} options={[{ value: "all", label: "全部模式" }, ...modes]} open={readOnly ? false : undefined} onChange={onMode} />
            <div className="inspiration-categories" role="group" aria-label="作品分类">{categories.map(value => <button type="button" key={value} aria-pressed={category === value} onClick={() => onCategory(value)}>{value}</button>)}</div>
            <Input aria-label="搜索灵感作品" placeholder="搜索作品" prefix={<Search size={15} aria-hidden />} allowClear={!readOnly} readOnly={readOnly} value={search} onChange={event => onSearch(event.target.value)} />
        </div>
        <Button className="inspiration-add" icon={<Plus size={15} />} disabled={addDisabled} onClick={onAdd}>新增</Button>
    </div>;
}

export function CreationInspirationEmpty({ filtered = false }: { filtered?: boolean }) {
    return <div className="inspiration-empty"><ImagePlus size={28} aria-hidden /><h3>{filtered ? "没有找到匹配的作品" : "把选中的效果，留给下一次创作"}</h3><p>{filtered ? "试试其他关键词或分类。" : "添加图片和提示词，建立自己的灵感作品库。"}</p></div>;
}
