export interface CreationReplyPrompt {
    label: string;
    text: string;
}

// Only named prompt blocks are extracted; ambiguous prose stays intact.
export function creationReplyPrompts(reply: string): CreationReplyPrompt[] {
    const lines = reply.replace(/\r\n?/g, "\n").split("\n");
    const prompts: CreationReplyPrompt[] = [];
    let label = "";
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index].trim();
        if (!line) continue;
        const heading = line.replace(/^#{1,6}\s+/, "").replace(/^\*\*(.*?)\*\*[:：]?$/, "$1").replace(/[:：]$/, "").trim();
        if (!/^(>|`|~)/.test(line) && heading.length <= 60 && /提示词|prompt|主版本|英文版|中文版|english\s*(版|version)|中文版本|英文版本/i.test(heading) && !/反向|negative/i.test(heading)) {
            label = heading;
            continue;
        }
        const fence = line.match(/^(`{3,}|~{3,})[^`~]*$/);
        if (/^>\s?/.test(line) || fence) {
            const block: string[] = [];
            if (fence) {
                const marker = fence[1][0], length = fence[1].length;
                let closed = false;
                while (++index < lines.length) {
                    const next = lines[index].trim();
                    if (next.length >= length && [...next].every(char => char === marker)) { closed = true; break; }
                    block.push(lines[index]);
                }
                if (!closed) return [{ label: "完整回复", text: reply.trim() }];
            } else {
                do {
                    block.push(lines[index].replace(/^\s*>\s?/, ""));
                    index++;
                } while (index < lines.length && /^\s*>/.test(lines[index]));
                index--;
            }
            const text = block.join("\n").trim();
            if (label && text && !prompts.some(prompt => prompt.text === text)) prompts.push({ label, text });
            label = "";
        } else label = "";
    }
    return prompts.length ? prompts : [{ label: "完整回复", text: reply.trim() }];
}
