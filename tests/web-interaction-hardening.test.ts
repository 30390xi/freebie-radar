import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { tsImport } from "tsx/esm/api";

function repoPath(rel: string): string {
  return fileURLToPath(new URL(`../${rel}`, import.meta.url));
}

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

test("中文 IME 防护：5 处自定义 Enter 提交均检查 isComposing 且兼容 Safari keyCode 229", () => {
  const files = [
    "src/web/src/components/AppShell.tsx",
    "src/web/src/components/AuthModal.tsx",
    "src/web/src/components/LoginWall.tsx",
    "src/web/src/components/PushPanel.tsx",
    "src/web/src/components/RulesPanel.tsx",
  ];
  for (const rel of files) {
    const file = repoPath(rel);
    const src = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let enterIfs = 0;
    const visit = (node: ts.Node): void => {
      if (ts.isIfStatement(node)) {
        const cond = node.expression.getText(sf);
        if (/\.key\s*===\s*["']Enter["']/.test(cond)) {
          enterIfs += 1;
          assert.match(cond, /isComposing/, `${rel} 的 Enter 判定缺少 isComposing 防护：${cond}`);
          assert.match(cond, /keyCode\s*!==\s*229/, `${rel} 的 Enter 判定缺少 Safari keyCode !== 229 兜底：${cond}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    assert.ok(enterIfs >= 1, `${rel} 应至少包含 1 处 Enter 判定`);
  }
});

test("QuickBlockModal 复用原生 Dialog，关闭钮带无障碍名称且标签与输入框关联", () => {
  const file = repoPath("src/web/src/components/ItemView.tsx");
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let fn: ts.FunctionDeclaration | null = null;
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === "QuickBlockModal") fn = stmt;
  }
  assert.ok(fn, "ItemView.tsx 中应存在 QuickBlockModal");
  const body = fn.getText(sf);
  assert.match(body, /<Dialog\b/, "QuickBlockModal 应使用原生 Dialog 组件");
  assert.match(body, /aria-label=\{t\("关闭"\)\}/, "QuickBlockModal 关闭按钮应提供 aria-label");
  assert.match(body, /htmlFor=\{/, "QuickBlockModal 屏蔽词 <label> 应通过 htmlFor 关联 <input>");
  assert.match(body, /\bid=\{/, "QuickBlockModal 屏蔽词 <input> 应设置对应 id");
});

test("Dialog.tsx 防御重复 showModal() 并避免弹窗内拖选滑出误关", () => {
  const src = readFileSync(repoPath("src/web/src/components/Dialog.tsx"), "utf8");
  assert.match(src, /if\s*\(\s*!dialog\.open\s*\)\s*dialog\.showModal\(\)/, "showModal() 前应检查 !dialog.open");
  assert.match(src, /onPointerDown=/, "应记录 pointerdown 起点以防止拖出背景误关");
});

test("i18n：隐私模式 localStorage 抛错时仍尊重 URL ?lang=en 与浏览器语言", async () => {
  const throwingStorage = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("QuotaExceededError"); },
  };
  const restoreUrl = stubGlobals({
    window: {
      location: { search: "?lang=en", href: "https://radar.test/?lang=en", reload: () => {} },
      localStorage: throwingStorage,
      navigator: { language: "zh-CN" },
    },
  });
  try {
    const i18nUrl = (await tsImport("../src/web/src/lib/i18n.ts?wi=storage-url", import.meta.url)) as typeof import("../src/web/src/lib/i18n.ts");
    assert.equal(i18nUrl.getLang(), "en", "localStorage.setItem 抛错不得吞掉 ?lang=en");
  } finally {
    restoreUrl();
  }

  const restoreNav = stubGlobals({
    window: {
      location: { search: "", href: "https://radar.test/", reload: () => {} },
      localStorage: throwingStorage,
      navigator: { language: "en-US" },
    },
  });
  try {
    const i18nNav = (await tsImport("../src/web/src/lib/i18n.ts?wi=storage-nav", import.meta.url)) as typeof import("../src/web/src/lib/i18n.ts");
    assert.equal(i18nNav.getLang(), "en", "localStorage.getItem 抛错不得吞掉 navigator.language");
  } finally {
    restoreNav();
  }
});

test("OpsPanel：本机回环助手探测仅对回环地址附带 targetAddressSpace: 'loopback'", async () => {
  const mod = (await tsImport("../src/web/src/components/OpsPanel.tsx?wi=lna", import.meta.url)) as typeof import("../src/web/src/components/OpsPanel.tsx");
  const ac = new AbortController();
  for (const url of ["http://127.0.0.1:18789", "http://localhost:18789", "http://[::1]:18789"]) {
    const init = mod.loopbackStatusFetchInit(url, ac.signal) as RequestInit & { targetAddressSpace?: string };
    assert.equal(init.targetAddressSpace, "loopback", `${url} 应声明 targetAddressSpace: "loopback"`);
  }
  const lan = mod.loopbackStatusFetchInit("http://192.168.1.50:18789", ac.signal) as RequestInit & { targetAddressSpace?: string };
  assert.equal(lan.targetAddressSpace, undefined, "非回环 LAN 地址不应声明 targetAddressSpace: 'loopback'");
});

test("styles.css 滚动条使用语义变量与标准属性，index.html 声明 RSS 自动发现", () => {
  const css = readFileSync(repoPath("src/web/src/styles.css"), "utf8");
  assert.match(css, /scrollbar-color:\s*var\(--color-ink-300\)\s+transparent;/, "应声明标准 scrollbar-color 语义变量");
  assert.doesNotMatch(css, /::-webkit-scrollbar-thumb\s*\{\s*background:\s*#d1d5de;/, "滚动条滑块不应写死浅色 #d1d5de");

  const html = readFileSync(repoPath("src/web/index.html"), "utf8");
  assert.match(html, /<link\s+rel="alternate"\s+type="application\/rss\+xml"[^>]*href="\/rss\.xml"/, "index.html 应声明 RSS 自动发现链接");
});
