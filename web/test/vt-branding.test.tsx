import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BrandLogo } from "@/components/brand/brand-logo";
import { DEFAULT_PUBLIC_APPEARANCE, appearanceLogoURL, brandStudioLabel, normalizePublicAppearance } from "@/stores/use-appearance-store";

describe("vetra branding", () => {
    test("defaults and normalized appearance share the Vetra identity", () => {
        const appearance = normalizePublicAppearance();
        expect(appearance.brandName).toBe("Vetra");
        expect(appearance.brandSlug).toBe("vetra");
        expect(appearance.seoTitle).toBe("Vetra");
        expect(appearance.footerCopyright).toContain("Vetra");
        expect(appearance.authVideoUrl).toBe("");
        expect(appearance.authVideoPosterUrl).toBe("");
        expect(appearanceLogoURL(appearance, "light")).toBe("/logo.svg");
        expect(appearanceLogoURL(appearance, "dark")).toBe("/logo.svg");
        expect(brandStudioLabel(appearance)).toBe("VETRA");
    });

    test("SVG mark inverts only in the light theme", () => {
        const light = renderToStaticMarkup(<BrandLogo theme="light" alt="vetra" fallback={<span>VT</span>} />);
        const dark = renderToStaticMarkup(<BrandLogo theme="dark" alt="vetra" fallback={<span>VT</span>} />);
        expect(light).toContain('src="/logo.svg"');
        expect(light).toContain("invert(1)");
        expect(dark).not.toContain("invert(1)");
    });

    test("configured customer logos and names are preserved", () => {
        const appearance = normalizePublicAppearance({ brandName: "工作室", brandSlug: "studio", logoConfigured: true, logoUrl: "/custom.svg" });
        expect(appearance.brandName).toBe("工作室");
        expect(appearanceLogoURL(appearance, "dark")).toBe("/custom.svg");
        expect(DEFAULT_PUBLIC_APPEARANCE.brandName).toBe("Vetra");
    });
});
