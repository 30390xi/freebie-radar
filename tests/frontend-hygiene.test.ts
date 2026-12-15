import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";

function stubGlobals(overrides: Record<string, unknown>): () => void {
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
    else Object.defineProperty(globalThis, key, { value, configurable: true, writable: true, enumerable: true });
  }
  return () => {
    for (const [key, desc] of prev) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  };
}

test("i18n：t() 与 interpolate() 防御 Object.prototype 键名，不崩溃也不泄漏原生函数", async () => {
  const restore = stubGlobals({
    window: {
      location: { search: "?lang=en", href: "https://radar.test/?lang=en", reload: () => {} },
      localStorage: { getItem: () => null, setItem: () => {} },
      navigator: { language: "en-US" },
    },
  });
  try {
    const i18n = (await tsImport("../src/web/src/lib/i18n.ts?b8=proto", import.meta.url)) as typeof import("../src/web/src/lib/i18n.ts");
    assert.equal(i18n.getLang(), "en");
    assert.doesNotThrow(() => {
      assert.equal(i18n.t("toString"), "toString");
      assert.equal(i18n.t("constructor"), "constructor");
    });
    assert.equal(i18n.t("val={toString} count={n}", { n: 3 }), "val={toString} count=3");
    assert.equal(i18n.t("ctor={constructor}", { n: 1 }), "ctor={constructor}");
  } finally {
    restore();
  }
});

test("clock：订阅者归零后重新订阅立即刷新 now，避免相对时间停滞", async () => {
  const origNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  try {
    const clock = (await tsImport("../src/web/src/lib/clock.ts?b8=resub", import.meta.url)) as typeof import("../src/web/src/lib/clock.ts");
    fakeNow += 120_000;
    const unsub1 = clock.subscribeClock(() => {});
    try { assert.equal(clock.getNowSnapshot(), fakeNow); } finally { unsub1(); }

    fakeNow += 300_000;
    const unsub2 = clock.subscribeClock(() => {});
    try { assert.equal(clock.getNowSnapshot(), fakeNow); } finally { unsub2(); }
  } finally {
    Date.now = origNow;
  }
});

test("theme：initTheme() 重复调用幂等，不累积重复 matchMedia 监听器", async () => {
  const mediaListeners: Array<() => void> = [];
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  const restore = stubGlobals({
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { documentElement: root, querySelector: () => null },
    window: {
      matchMedia: () => ({
        matches: false,
        addEventListener: (ev: string, cb: () => void) => { if (ev === "change") mediaListeners.push(cb); },
      }),
    },
  });
  try {
    const theme = (await tsImport("../src/web/src/lib/theme.ts?b8=idempotent", import.meta.url)) as typeof import("../src/web/src/lib/theme.ts");
    theme.initTheme();
    theme.initTheme();
    theme.initTheme();
    assert.equal(mediaListeners.length, 1);
  } finally {
    restore();
  }
});

test("UserPushPanel：parseNumericSetting 不将 null/空串/布尔误转 0，且 !res.ok 读取 JSON 防非 JSON 响应", async () => {
  const mod = (await tsImport("../src/web/src/components/UserPushPanel.tsx?b8=num", import.meta.url)) as typeof import("../src/web/src/components/UserPushPanel.tsx");
  assert.equal(mod.parseNumericSetting(null, 60), 60);
  assert.equal(mod.parseNumericSetting(undefined, 60), 60);
  assert.equal(mod.parseNumericSetting("", 60), 60);
  assert.equal(mod.parseNumericSetting("   ", 60), 60);
  assert.equal(mod.parseNumericSetting(false, 60), 60);
  assert.equal(mod.parseNumericSetting(0, 60), 0);
  assert.equal(mod.parseNumericSetting("45", 60), 45);
  assert.equal(mod.parseNumericSetting(Number.NaN, 60), 60);

  const src = readFileSync(resolve(import.meta.dirname, "../src/web/src/components/UserPushPanel.tsx"), "utf8");
  const loadBlock = src.slice(src.indexOf('fetch("/api/me/push")'), src.indexOf('fetch("/api/me/push")') + 400);
  assert.match(loadBlock, /res\.json\(\)\.catch\(/);
});
