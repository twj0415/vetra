import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MessageSquare, Image, Video } from "lucide-react";

export type CreationMode = "text" | "image" | "video";
const modes = [{ value: "text", label: "文本", icon: MessageSquare }, { value: "image", label: "图片", icon: Image }, { value: "video", label: "视频", icon: Video }] as const;

/**
 * 贴在输入框左上角的模式标签：选中标签与输入面板同底色、无缝衔接，切换时选中底色横向滑动。
 * 悬停预览：鼠标指到哪个标签，选中底就先滑到哪个、看起来和选中一样，但模式和下面的面板不变；
 * 点击才真正切换，没点击就移出标签条，选中底退回当前模式。
 * 语义上是一组 tab（控制同一个输入面板），aria-selected 始终只标当前模式；左右方向键直接切换，Tab 只停在当前模式上。
 * onActivate 只在点击（含 Enter / Space）选中标签后触发，用来把焦点交给下面的输入框；方向键切换不触发，焦点留在标签条里继续导航。
 * 传了 onActivate 时，鼠标按下不让标签抢焦点：输入框本来有焦点就一直保持，面板的 :focus-within 描边 / 阴影不会先灭后亮闪一下。
 */
export function CreationModeTabs({ value, onChange, onActivate, disabled, readOnly = false }: { value: CreationMode; onChange: (mode: CreationMode) => void; onActivate?: () => void; disabled?: boolean; readOnly?: boolean }) {
    const tabs = useRef<Array<HTMLButtonElement | null>>([]);
    const strip = useRef<HTMLDivElement>(null);
    const [boxes, setBoxes] = useState<Array<{ left: number; width: number }>>([]);
    const [preview, setPreview] = useState<number | null>(null);
    const intent = useRef<number | undefined>(undefined);
    // 模式真的变过之后，面板里随模式变化的内容才播放淡入；初次挂载（含 StrictMode 重复执行）不触发。
    const [moved, setMoved] = useState(false);
    const index = modes.findIndex(item => item.value === value);
    const previousIndex = useRef(index);
    useLayoutEffect(() => {
        if (previousIndex.current === index) return;
        previousIndex.current = index;
        setMoved(true);
    }, [index]);
    useLayoutEffect(() => {
        const measure = () => setBoxes(tabs.current.map(tab => ({ left: tab?.offsetLeft ?? 0, width: tab?.offsetWidth ?? 0 })));
        measure();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
        if (strip.current) observer?.observe(strip.current);
        return () => observer?.disconnect();
    }, []);
    useEffect(() => { if (disabled) { window.clearTimeout(intent.current); setPreview(null); } }, [disabled]);
    useEffect(() => () => window.clearTimeout(intent.current), []);
    const point = (itemIndex: number, pointerType: string) => {
        if (disabled || readOnly || pointerType === "touch") return;
        window.clearTimeout(intent.current);
        // 已在预览中（在标签之间移动）立即跟随；从标签条外移入时稍等一下，鼠标只是路过时选中底不跟着跑。
        if (preview !== null) { setPreview(itemIndex); return; }
        intent.current = window.setTimeout(() => setPreview(itemIndex), 60);
    };
    const leave = () => { window.clearTimeout(intent.current); setPreview(null); };
    const choose = (next: number) => { if (disabled || readOnly) return; window.clearTimeout(intent.current); setPreview(null); onChange(modes[next].value); tabs.current[next]?.focus(); };
    // active：选中底和"选中样式"所在的标签，悬停预览时跟着鼠标；value / aria-selected 仍是当前模式。
    const active = disabled || preview === null ? index : preview;
    const thumb = boxes[active];
    return <div ref={strip} className="creation-mode-tabs" role="tablist" aria-label="创作模式" data-mode={value} data-active-mode={modes[active]?.value} data-moved={moved || undefined} onPointerLeave={leave}>
        {thumb ? <span className="creation-mode-tabs-thumb" aria-hidden style={{ transform: `translateX(${thumb.left}px)`, width: thumb.width }} /> : null}
        {modes.map((item, itemIndex) => <button key={item.value} ref={element => { tabs.current[itemIndex] = element; }} type="button" role="tab" data-mode={item.value} data-active={itemIndex === active || undefined} aria-selected={item.value === value} tabIndex={item.value === value ? 0 : -1} disabled={disabled}
            onPointerEnter={event => point(itemIndex, event.pointerType)} onMouseDown={event => { if (onActivate) event.preventDefault(); }} onClick={() => { if (readOnly) return; window.clearTimeout(intent.current); setPreview(itemIndex); onChange(item.value); onActivate?.(); }} onKeyDown={event => {
                const next = event.key === "ArrowRight" ? (itemIndex + 1) % modes.length : event.key === "ArrowLeft" ? (itemIndex + modes.length - 1) % modes.length : event.key === "Home" ? 0 : event.key === "End" ? modes.length - 1 : -1;
                if (next < 0) return;
                event.preventDefault(); choose(next);
            }}><item.icon size={15} aria-hidden /><span>{item.label}</span></button>)}
    </div>;
}
