import { useEffect, useState } from "react";

export function AssistantPromptHints({ hints }: { hints: readonly string[] }) {
    const [text, setText] = useState(hints[0]);

    useEffect(() => {
        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let timer: number | undefined;
        let index = 0;

        const nextHint = () => {
            index = (index + 1) % hints.length;
            const characters = Array.from(hints[index]);
            let length = 1;
            const type = () => {
                setText(characters.slice(0, length).join(""));
                length += 1;
                timer = window.setTimeout(length <= characters.length ? type : nextHint, length <= characters.length ? 45 : 3600);
            };
            type();
        };
        const restart = () => {
            window.clearTimeout(timer);
            index = 0;
            setText(hints[0]);
            if (!motion.matches && hints.length > 1) timer = window.setTimeout(nextHint, 3600);
        };

        restart();
        motion.addEventListener("change", restart);
        return () => {
            window.clearTimeout(timer);
            motion.removeEventListener("change", restart);
        };
    }, [hints]);

    return <span data-assistant-prompt-hint>{text}</span>;
}
