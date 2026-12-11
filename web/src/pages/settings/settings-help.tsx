import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Tooltip } from "@/components/ui/base/tooltip/tooltip";

export function SettingsHelp({ label, children }: { label: string; children: string }) {
    const [open, setOpen] = useState(false);
    return <Tooltip title={children} className="settings-help-tooltip" delay={150} open={open} onOpenChange={setOpen}>
        <button type="button" className="settings-help" aria-label={`${label}说明`} onClick={() => setOpen(!open)}>
            <CircleHelp aria-hidden className="size-4" />
        </button>
    </Tooltip>;
}
