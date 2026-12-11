import { afterEach, expect, test } from "bun:test";

import { syncDesktopWindowTheme } from "../src/services/desktop-theme";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
});

test("native window follows light, dark, and returning light themes", () => {
    const calls: string[] = [];
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { runtime: {
            WindowSetDarkTheme: () => calls.push("dark"),
            WindowSetLightTheme: () => calls.push("light"),
        } },
    });

    syncDesktopWindowTheme("light");
    syncDesktopWindowTheme("dark");
    syncDesktopWindowTheme("light");
    expect(calls).toEqual(["light", "dark", "light"]);
});

test("browser and non-window environments need no native runtime", () => {
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    expect(() => syncDesktopWindowTheme("light")).not.toThrow();
    Reflect.deleteProperty(globalThis, "window");
    expect(() => syncDesktopWindowTheme("dark")).not.toThrow();
});
