import type { CameraProfile, LensProfile } from "@/lib/canvas/camera-prompt-library";

export function CameraBodyIllustration({ profile, className }: { profile: CameraProfile; className?: string }) {
    const body = profile.bodyColor;
    const accent = profile.accentColor;
    switch (profile.id) {
        case "panavision_dxl2":
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="18" y="8" width="30" height="32" rx="3" fill={body} stroke={accent} strokeWidth="1.2" />
                    <rect x="10" y="12" width="12" height="24" rx="2" fill="#1b1b1b" stroke={accent} />
                    <rect x="48" y="14" width="16" height="20" rx="2" fill="#222" stroke={accent} />
                    <circle cx="56" cy="24" r="6" fill="#0a0a0a" stroke={accent} />
                    <rect x="26" y="3" width="14" height="6" rx="1" fill={body} />
                    <rect x="20" y="42" width="26" height="4" rx="1" fill={accent} opacity="0.6" />
                </svg>
            );
        case "arri_alexa_mini_lf":
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="14" y="12" width="38" height="28" rx="4" fill={body} stroke={accent} />
                    <circle cx="52" cy="26" r="10" fill="#111" stroke={accent} strokeWidth="1.2" />
                    <circle cx="52" cy="26" r="6" fill="#2b2b2b" stroke="#666" />
                    <rect x="20" y="6" width="18" height="8" rx="1.5" fill={body} />
                    <rect x="18" y="18" width="8" height="6" rx="1" fill={accent} opacity="0.3" />
                </svg>
            );
        case "red_komodo_6k":
        case "red_v_raptor_8k": {
            const isRaptor = profile.id === "red_v_raptor_8k";
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="18" y="14" width={isRaptor ? "32" : "28"} height="26" rx="2" fill={body} stroke={accent} />
                    <circle cx={isRaptor ? "50" : "46"} cy="27" r="9" fill="#050505" stroke={accent} />
                    <circle cx={isRaptor ? "50" : "46"} cy="27" r="5" fill="#1a1a1a" stroke="#666" />
                    <rect x="20" y="8" width="8" height="7" rx="1" fill={accent} opacity="0.85" />
                    <text x="22" y="36" fontSize="6" fill="#fff" fontWeight="bold">RED</text>
                </svg>
            );
        }
        case "sony_venice_2":
        case "sony_fx6":
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="14" y="14" width="36" height="26" rx="3" fill={body} stroke={accent} />
                    <circle cx="52" cy="27" r="9" fill="#050505" stroke={accent} />
                    <rect x="16" y="18" width="6" height="6" rx="1" fill={accent} opacity="0.5" />
                    <rect x="22" y="8" width="16" height="8" rx="1.5" fill={body} />
                    <text x="22" y="36" fontSize="5.5" fill="#ccc">SONY</text>
                </svg>
            );
        case "blackmagic_ursa_12k":
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="16" y="12" width="32" height="28" rx="2" fill={body} stroke={accent} />
                    <circle cx="50" cy="26" r="10" fill="#050505" stroke={accent} />
                    <circle cx="50" cy="26" r="6" fill="#1a1a1a" stroke="#666" />
                    <rect x="24" y="5" width="12" height="8" rx="1" fill={body} />
                    <text x="18" y="35" fontSize="5" fill={accent} fontWeight="bold">URSA</text>
                </svg>
            );
        case "canon_c500_mk2":
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="16" y="12" width="34" height="28" rx="3" fill={body} stroke={accent} />
                    <circle cx="50" cy="26" r="9" fill="#050505" stroke={accent} />
                    <rect x="18" y="16" width="10" height="5" rx="1" fill={accent} opacity="0.7" />
                    <text x="20" y="36" fontSize="5.5" fill="#eee">Canon</text>
                </svg>
            );
        default:
            return (
                <svg viewBox="0 0 72 52" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <rect x="16" y="14" width="36" height="26" rx="3" fill={body} stroke={accent} />
                    <circle cx="52" cy="27" r="9" fill="#0a0a0a" stroke={accent} />
                </svg>
            );
    }
}

export function LensBodyIllustration({ profile, className }: { profile: LensProfile; className?: string }) {
    const body = profile.lensColor;
    const ring = profile.ringColor;
    const rings = profile.id.startsWith("anamorphic") ? 4 : 3;
    return (
        <svg viewBox="0 0 72 44" className={className} xmlns="http://www.w3.org/2000/svg" aria-hidden>
            <rect x="6" y="14" width="56" height="18" rx="3" fill={body} stroke="#444" />
            {Array.from({ length: rings }).map((_, index) => (
                <rect key={index} x={12 + index * 12} y="14" width="4" height="18" fill={ring} opacity="0.6" />
            ))}
            <circle cx="58" cy="23" r="7" fill="#050505" stroke={ring} strokeWidth="1.5" />
            <circle cx="58" cy="23" r="3.5" fill="#222" stroke="#888" />
            {profile.id.startsWith("anamorphic") && (
                <ellipse cx="58" cy="23" rx="7" ry="3" fill="none" stroke={ring} strokeWidth="0.8" opacity="0.7" />
            )}
        </svg>
    );
}
