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

test("i18n：中文分支原样返回中文并替换占位符", async () => {
  const i18n = (await tsImport("../src/web/src/lib/i18n.ts?b8=zh", import.meta.url)) as typeof import("../src/web/src/lib/i18n.ts");
  assert.equal(i18n.getLang(), "zh");
  assert.equal(i18n.t("真福利精选"), "真福利精选");
  assert.equal(i18n.t("上限 {n} 条/小时", { n: 24 }), "上限 24 条/小时");
  assert.equal(i18n.t("值={x} 未给={missing}", { x: 0 }), "值=0 未给={missing}");
});

test("clock：visibilitychange 回到前台立即刷新，退订归零后移除监听", async () => {
  const docListeners = new Set<() => void>();
  const doc = {
    visibilityState: "hidden",
    addEventListener: (ev: string, cb: () => void) => { if (ev === "visibilitychange") docListeners.add(cb); },
    removeEventListener: (ev: string, cb: () => void) => { if (ev === "visibilitychange") docListeners.delete(cb); },
  };
  const restore = stubGlobals({ document: doc });
  const origNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  let unsub: (() => void) | null = null;
  try {
    const clock = (await tsImport("../src/web/src/lib/clock.ts?b8=vis", import.meta.url)) as typeof import("../src/web/src/lib/clock.ts");
    fakeNow += 1_000;
    unsub = clock.subscribeClock(() => {});
    assert.equal(clock.getNowSnapshot(), fakeNow);
    assert.equal(docListeners.size, 1);

    // 后台停留 90s 定时器未触发；切回可见时应立刻补一次
    fakeNow += 90_000;
    doc.visibilityState = "visible";
    for (const cb of docListeners) cb();
    assert.equal(clock.getNowSnapshot(), fakeNow);

    // 不可见时不刷新
    fakeNow += 30_000;
    doc.visibilityState = "hidden";
    for (const cb of docListeners) cb();
    assert.equal(clock.getNowSnapshot(), fakeNow - 30_000);

    unsub();
    unsub = null;
    assert.equal(docListeners.size, 0);
  } finally {
    if (unsub) unsub();
    Date.now = origNow;
    restore();
  }
});

test("theme：change 回调只在 system 模式响应系统主题变化", async () => {
  const mediaListeners: Array<() => void> = [];
  const store = new Map<string, string>([["radar_theme", "system"]]);
  let matches = false;
  const root = { dataset: {} as Record<string, string>, style: { colorScheme: "" } };
  const restore = stubGlobals({
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    document: { documentElement: root, querySelector: () => null },
    window: {
      matchMedia: () => ({
        get matches() { return matches; },
        addEventListener: (ev: string, cb: () => void) => { if (ev === "change") mediaListeners.push(cb); },
      }),
    },
  });
  try {
    const theme = (await tsImport("../src/web/src/lib/theme.ts?b8=change", import.meta.url)) as typeof import("../src/web/src/lib/theme.ts");
    theme.initTheme();
    assert.equal(mediaListeners.length, 1);
    assert.equal(theme.getCurrentTheme(), "light");

    let notified = 0;
    const unsub = theme.subscribeTheme(() => { notified += 1; });
    try {
      matches = true;
      for (const cb of mediaListeners) cb();
      assert.equal(theme.getCurrentTheme(), "dark");
      assert.equal(root.dataset.theme, "dark");
      assert.equal(notified, 1);

      // 手动 light 模式：系统变化不再覆盖
      store.set("radar_theme", "light");
      matches = false;
      theme.initTheme();
      assert.equal(theme.getCurrentTheme(), "light");
      matches = true;
      for (const cb of mediaListeners) cb();
      assert.equal(theme.getCurrentTheme(), "light");
      assert.equal(root.dataset.theme, "light");
      assert.equal(notified, 1);
    } finally {
      unsub();
    }
  } finally {
    restore();
  }
});

test("UserPushPanel：parseNumericSetting 不将 null/空串/布尔误转 0", async () => {
  const mod = (await tsImport("../src/web/src/components/UserPushPanel.tsx?b8=num", import.meta.url)) as typeof import("../src/web/src/components/UserPushPanel.tsx");
  assert.equal(mod.parseNumericSetting(null, 60), 60);
  assert.equal(mod.parseNumericSetting(undefined, 60), 60);
  assert.equal(mod.parseNumericSetting("", 60), 60);
  assert.equal(mod.parseNumericSetting("   ", 60), 60);
  assert.equal(mod.parseNumericSetting(false, 60), 60);
  assert.equal(mod.parseNumericSetting(0, 60), 0);
  assert.equal(mod.parseNumericSetting("45", 60), 45);
  assert.equal(mod.parseNumericSetting(Number.NaN, 60), 60);
});

test("UserPushPanel：onBlur 空值/非法输入不保存，有效值才提交", async () => {
  const mod = (await tsImport("../src/web/src/components/UserPushPanel.tsx?b8=onblur", import.meta.url)) as typeof import("../src/web/src/components/UserPushPanel.tsx");
  assert.equal(mod.numericSettingOnBlur(""), null);
  assert.equal(mod.numericSettingOnBlur("   "), null);
  assert.equal(mod.numericSettingOnBlur("abc"), null);
  assert.equal(mod.numericSettingOnBlur("NaN"), null);
  assert.equal(mod.numericSettingOnBlur("Infinity"), null);
  assert.equal(mod.numericSettingOnBlur("0"), 0);
  assert.equal(mod.numericSettingOnBlur("45"), 45);
  assert.equal(mod.numericSettingOnBlur(" 12 "), 12);

  // 三个数值输入（instantScore/batchScore/maxPerHour）的 onBlur 必须走 numericSettingOnBlur，
  // 退回 Number(e.target.value) 会把清空的输入存成 0。
  const src = readFileSync(resolve(import.meta.dirname, "../src/web/src/components/UserPushPanel.tsx"), "utf8");
  const numericBlurs = src.split("\n").filter((line) => /onBlur=.*\b(instantScore|batchScore|maxPerHour)\b/.test(line));
  assert.equal(numericBlurs.length, 3);
  for (const line of numericBlurs) {
    assert.match(line, /numericSettingOnBlur\(e\.target\.value\)/);
    assert.doesNotMatch(line, /Number\(e\.target\.value\)/);
  }
});

test("UserPushPanel：readErrorBody 在非 JSON 错误响应下回落 null，不抛异常", async () => {
  const mod = (await tsImport("../src/web/src/components/UserPushPanel.tsx?b8=errbody", import.meta.url)) as typeof import("../src/web/src/components/UserPushPanel.tsx");
  const nonJson = { json: async () => { throw new SyntaxError("Unexpected token <"); } } as unknown as Response;
  assert.equal(await mod.readErrorBody(nonJson), null);
  const json = { json: async () => ({ error: "配置加载失败" }) } as unknown as Response;
  assert.equal(await mod.readErrorBody(json), "配置加载失败");
});
