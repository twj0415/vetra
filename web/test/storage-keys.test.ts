import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { BROWSER_LOCK_PREFIXES, STORAGE_KEY_PREFIXES, STORAGE_KEYS } from "@/constants/storage-keys";

describe("本地存储 key 注册表", () => {
    test("所有 key、前缀与锁名互不重复，也不互为前缀", () => {
        const values = [...Object.values(STORAGE_KEYS), ...Object.values(STORAGE_KEY_PREFIXES), ...Object.values(BROWSER_LOCK_PREFIXES)];
        expect(new Set(values).size).toBe(values.length);
        for (const prefix of Object.values(STORAGE_KEY_PREFIXES)) {
            expect(Object.values(STORAGE_KEYS).filter((key) => key.startsWith(prefix))).toEqual([]);
        }
    });

    test("index.html 首帧脚本读取的 key 与注册表一致", () => {
        const html = readFileSync(resolve(import.meta.dir, "../index.html"), "utf8");
        expect(html).toContain(`localStorage.getItem("${STORAGE_KEYS.themeStore}")`);
        expect(html).toContain(`const key = "${STORAGE_KEYS.splashTaglineIndex}";`);
    });
});
