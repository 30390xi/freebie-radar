import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";

const repoRoot = resolve(import.meta.dirname, "..");
const harnessPath = "/tests/fixtures/mobile-overlays-harness.html";

let harnessUrl = "";
let browser: import("playwright").Browser | null = null;
let viteServer: import("vite").ViteDevServer | null = null;
let viteCacheDir = "";

async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return await new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

async function launchBrowser(): Promise<import("playwright").Browser> {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch({ channel: "chrome", headless: true });
  } catch {
    return await chromium.launch({ headless: true });
  }
}

function preferenceSnapshot() {
  const categories = [
    "ai", "cloud", "vps", "domain", "opensource", "software", "dev", "design", "security",
    "hardware", "media", "game", "carpool", "trade", "finance", "stock", "tech", "news",
    "goods", "bankcard", "lottery", "offline", "invite", "edu", "pan", "course", "other",
  ];
  return {
    active: false,
    bayesianActive: false,
    reason: "cold_start",
    exposureCount: 0,
    minExposures: 30,
    totalActivity: 0,
    minActivity: 3,
    bounds: { autoMin: 0.5, autoMax: 2, manualMin: 0.7, manualMax: 1.3, combinedMin: 0.35, combinedMax: 2.6 },
    categories: categories.map((category) => ({ category, auto: 1, manual: null, effective: 1 })),
    manualOverrides: {},
    sourceClusterGates: [],
  };
}

function parseAlpha(color: string): number {
  const rgb = color.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = (rgb[1] ?? "").split(",").map((part) => part.trim());
    return parts.length >= 4 ? Number(parts[3] ?? 1) : 1;
  }
  const slash = color.match(/\/\s*([\d.]+)\s*\)$/);
  return slash ? Number(slash[1] ?? 0) : 0;
}

describe("移动端浮层回归（真实浏览器）", () => {
  before(async () => {
    const port = await freePort();
    const { createServer } = await import("vite");
    const react = (await import("@vitejs/plugin-react")).default;
    const tailwindcss = (await import("@tailwindcss/vite")).default;
    viteCacheDir = join(repoRoot, "node_modules", `.vite-harness-mobile-${process.pid}`);
    viteServer = await createServer({
      configFile: false,
      root: repoRoot,
      cacheDir: viteCacheDir,
      plugins: [react(), tailwindcss()],
      logLevel: "silent",
      server: {
        port,
        strictPort: true,
        host: "127.0.0.1",
        watch: null,
        fs: { allow: [repoRoot, resolve(repoRoot, "..")] },
      },
    });
    await viteServer.listen();
    harnessUrl = `http://127.0.0.1:${port}${harnessPath}`;
    browser = await launchBrowser();
  });

  after(async () => {
    if (browser) await browser.close();
    if (viteServer) await viteServer.close();
    if (viteCacheDir) rmSync(viteCacheDir, { recursive: true, force: true });
  });

  test("源码守卫：样式包含菜单项覆盖规则与 prefs-dialog 规则", () => {
    const css = readFileSync(join(repoRoot, "src/web/src/styles.css"), "utf8");
    assert.ok(css.includes(".workspace-rail .mobile-toolbar .feed-more-menu button"), "高特异性菜单项覆盖规则存在");
    assert.ok(css.includes("width: max-content; min-width: 172px"), "菜单基础宽度规则存在（border-box 内宽 162，菜单项 >=160）");
    assert.ok(css.includes(".site-dialog.prefs-dialog { background: var(--color-surface)"), "偏好弹窗专用不透明背景规则存在");
    assert.ok(css.includes("position: sticky"), "偏好弹窗标题吸顶规则存在");
    const host = readFileSync(join(repoRoot, "src/web/src/components/ModalHost.tsx"), "utf8");
    assert.ok(host.includes('className="prefs-dialog w-full max-w-[600px]'), "偏好弹窗挂载点带 prefs-dialog 类");
    assert.ok(!host.includes('max-w-[600px] overflow-hidden'), "偏好弹窗不再用 Tailwind overflow-hidden 控滚动");
  });

  test("测试 A：顶栏更多菜单项恢复整行单行宽度（320/390 × classic/liquid-glass）", async () => {
    assert.ok(browser, "浏览器未启动");
    const cases = [
      [320, 740, "classic"],
      [320, 740, "liquid-glass"],
      [390, 844, "classic"],
      [390, 844, "liquid-glass"],
    ] as const;
    let guardrailChecked = false;
    for (const [width, height, palette] of cases) {
      const page: import("playwright").Page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
      await page.setViewportSize({ width, height });
      try {
        await page.goto(`${harnessUrl}?mode=more&palette=${palette}`, { waitUntil: "networkidle" });
        await page.click('summary[aria-label="更多工具"]');
        await page.locator(".feed-more-menu").waitFor({ state: "visible", timeout: 10_000 });
        type MenuMetrics = { menu: { left: number; right: number; width: number; background: string }; items: { text: string; width: number; height: number; scrollWidth: number; clientWidth: number }[]; innerWidth: number; paintedOnTop: boolean };
        const measure = async (): Promise<MenuMetrics> => page.evaluate(() => {
          const menu = document.querySelector(".feed-more-menu") as HTMLElement;
          const mr = menu.getBoundingClientRect();
          const items = [...menu.querySelectorAll("button, a")].map((el) => {
            const r = el.getBoundingClientRect();
            return {
              text: (el.textContent ?? "").trim(),
              width: r.width,
              height: r.height,
              scrollWidth: el.scrollWidth,
              clientWidth: el.clientWidth,
            };
          });
          const firstItem = menu.querySelector("button, a");
          const fr = firstItem?.getBoundingClientRect();
          const topEl = fr ? document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2) : null;
          const paintedOnTop = Boolean(topEl && firstItem && (topEl === firstItem || firstItem.contains(topEl)));
          return { menu: { left: mr.left, right: mr.right, width: mr.width, background: getComputedStyle(menu).backgroundColor }, items, innerWidth: window.innerWidth, paintedOnTop };
        });
        const metrics = await measure();
        assert.equal(metrics.items.length, 4, `${width}/${palette} 菜单应有 4 项`);
        assert.ok(metrics.menu.left >= 0 && metrics.menu.right <= metrics.innerWidth + 0.5, `${width}/${palette} 菜单不得超出屏幕：${JSON.stringify(metrics.menu)}`);
        assert.ok(metrics.paintedOnTop, `${width}/${palette} 菜单必须绘制在后续内容之上`);
        assert.equal(parseAlpha(metrics.menu.background), 1, `${width}/${palette} 菜单背景必须完全不透明，实际 ${metrics.menu.background}`);
        for (const item of metrics.items) {
          assert.ok(item.width >= 160, `${width}/${palette}「${item.text}」宽度应 >=160，实际 ${item.width}`);
          assert.ok(item.height >= 40 && item.height <= 52, `${width}/${palette}「${item.text}」应为单行高度 40–52，实际 ${item.height}`);
          assert.ok(item.scrollWidth <= item.clientWidth + 1, `${width}/${palette}「${item.text}」文字不得溢出`);
        }

        if (!guardrailChecked) {
          // 自检：注入旧坏规则（顶栏 44px 误伤菜单项）后，上面的宽度断言会失败变红。
          await page.addStyleTag({
            content: ".workspace-rail .mobile-toolbar button, .workspace-rail .mobile-toolbar a { width: 44px !important; height: 44px !important; min-width: 44px !important; }",
          });
          const broken = await measure();
          assert.ok(broken.items.some((item) => item.width < 160), "注入旧坏规则后应检测到菜单项被压成 44px（护栏自检）");
          await page.evaluate(() => {
            const tags = [...document.querySelectorAll("style")];
            tags[tags.length - 1]?.remove();
          });
          const restored = await measure();
          assert.ok(restored.items.every((item) => item.width >= 160), "移除坏规则后恢复整行宽度");
          guardrailChecked = true;
        }
      } finally {
        await page.close();
      }
    }
  });

  test("测试 B：偏好弹窗不透明、不顶穿屏幕、内部滚动且关闭按钮吸顶（390/320 × classic/liquid-glass）", async () => {
    assert.ok(browser, "浏览器未启动");
    const cases = [
      [390, 844, "classic"],
      [390, 844, "liquid-glass"],
      [320, 740, "classic"],
      [320, 740, "liquid-glass"],
    ] as const;
    for (const [width, height, palette] of cases) {
      const page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
      await page.setViewportSize({ width, height });
      try {
        await page.route("**/api/me/preferences", async (route) => {
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(preferenceSnapshot()) });
        });
        await page.goto(`${harnessUrl}?mode=prefs&palette=${palette}`, { waitUntil: "networkidle" });
        const dialog = page.locator(".site-dialog.prefs-dialog");
        await dialog.waitFor({ state: "visible", timeout: 15_000 });
        await page.waitForFunction(() => document.querySelectorAll(".site-dialog.prefs-dialog input[type=range]").length >= 20, null, { timeout: 15_000 });

        const top = await page.evaluate(() => {
          const dlg = document.querySelector(".site-dialog.prefs-dialog") as HTMLElement;
          const section = dlg.querySelector(":scope > section") as HTMLElement;
          const close = dlg.querySelector('button[aria-label="关闭"]') as HTMLElement;
          const save = [...dlg.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("保存微调")) as HTMLElement;
          const firstSlider = dlg.querySelector("input[type=range]") as HTMLElement;
          const dr = dlg.getBoundingClientRect();
          const cr = close.getBoundingClientRect();
          const sr = save.getBoundingClientRect();
          const fr = firstSlider.getBoundingClientRect();
          return {
            dialogBg: getComputedStyle(dlg).backgroundColor,
            sectionBg: getComputedStyle(section).backgroundColor,
            dialogRect: { top: dr.top, bottom: dr.bottom, left: dr.left, right: dr.right, width: dr.width, height: dr.height },
            innerHeight: window.innerHeight,
            innerWidth: window.innerWidth,
            sectionScroll: { scrollHeight: section.scrollHeight, clientHeight: section.clientHeight },
            closeRect: { width: cr.width, height: cr.height },
            saveRect: { top: sr.top, bottom: sr.bottom, height: sr.height, left: sr.left, right: sr.right },
            firstSliderTop: fr.top,
          };
        });
        const alpha = parseAlpha(top.dialogBg);
        const sectionAlpha = parseAlpha(top.sectionBg);
        assert.ok(alpha >= 0.98, `${width}/${palette} 弹窗背景必须不透明，实际 ${top.dialogBg} (alpha ${alpha})`);
        assert.ok(sectionAlpha >= 0.98, `${width}/${palette} section 背景必须不透明，实际 ${top.sectionBg}`);
        assert.ok(top.saveRect.height >= 40, `${width}/${palette} 保存按钮高度应 >=40，实际 ${top.saveRect.height}`);
        assert.ok(top.saveRect.bottom <= top.dialogRect.bottom - 8, `${width}/${palette} 初始状态保存按钮不得被底边裁切：bottom ${top.saveRect.bottom} vs dialog bottom ${top.dialogRect.bottom}`);
        assert.ok(top.saveRect.top >= top.dialogRect.top + 80, `${width}/${palette} 保存按钮应在标题栏下方：top ${top.saveRect.top} vs dialog top ${top.dialogRect.top}`);
        assert.ok(top.dialogRect.top >= 10, `${width}/${palette} 弹窗顶部不得顶穿：${top.dialogRect.top}`);
        assert.ok(top.dialogRect.bottom <= top.innerHeight - 10, `${width}/${palette} 弹窗底部应在屏内：${top.dialogRect.bottom} / ${top.innerHeight}`);
        assert.ok(top.dialogRect.left >= 0 && top.dialogRect.right <= top.innerWidth, `${width}/${palette} 弹窗不得横向溢出`);
        assert.ok(top.sectionScroll.scrollHeight > top.sectionScroll.clientHeight, `${width}/${palette} 内容应在 section 内部滚动`);
        assert.ok(top.closeRect.width >= 44 && top.closeRect.height >= 44, `${width}/${palette} 关闭按钮热区应 >=44×44，实际 ${top.closeRect.width}×${top.closeRect.height}`);

        const bottom = await page.evaluate(() => {
          const dlg = document.querySelector(".site-dialog.prefs-dialog") as HTMLElement;
          const section = dlg.querySelector(":scope > section") as HTMLElement;
          section.scrollTop = section.scrollHeight;
          for (const el of [...section.querySelectorAll("*")]) {
            if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
          }
          const header = section.querySelector(":scope > div:first-child") as HTMLElement;
          const close = dlg.querySelector('button[aria-label="关闭"]') as HTMLElement;
          const save = [...dlg.querySelectorAll("button")].find((b) => (b.textContent ?? "").includes("保存微调")) as HTMLElement;
          const firstSlider = dlg.querySelector("input[type=range]") as HTMLElement;
          const dr = dlg.getBoundingClientRect();
          const hr = header.getBoundingClientRect();
          const cr = close.getBoundingClientRect();
          const sr = save.getBoundingClientRect();
          const fr = firstSlider.getBoundingClientRect();
          return {
            scrollTop: section.scrollTop,
            dialogTop: dr.top,
            dialogBottom: dr.bottom,
            headerTop: hr.top,
            headerBottom: hr.bottom,
            closeTop: cr.top,
            closeBottom: cr.bottom,
            closeLeft: cr.left,
            closeRight: cr.right,
            dialogLeft: dr.left,
            dialogRight: dr.right,
            closeVisible: close.offsetParent !== null && getComputedStyle(close).visibility !== "hidden",
            saveRect: { top: sr.top, bottom: sr.bottom, height: sr.height, left: sr.left, right: sr.right },
            saveVisible: save.offsetParent !== null && getComputedStyle(save).visibility !== "hidden",
            firstSliderTop: fr.top,
          };
        });
        assert.ok(bottom.scrollTop > 0, `${width}/${palette} 应实际滚动到底部`);
        assert.ok(bottom.closeVisible, `${width}/${palette} 滚动后关闭按钮仍可见`);
        assert.ok(bottom.closeTop >= bottom.dialogTop - 1 && bottom.closeBottom <= bottom.dialogBottom + 1, `${width}/${palette} 滚动后关闭按钮仍在弹窗可视区内`);
        assert.ok(bottom.closeLeft >= bottom.dialogLeft - 1 && bottom.closeRight <= bottom.dialogRight + 1, `${width}/${palette} 滚动后关闭按钮横向在弹窗内`);
        assert.ok(bottom.headerTop >= bottom.dialogTop - 2 && bottom.headerTop <= bottom.dialogTop + 4, `${width}/${palette} 滚动后标题栏应吸在弹窗顶部：${bottom.headerTop} vs ${bottom.dialogTop}`);
        assert.ok(bottom.saveVisible, `${width}/${palette} 滚动后保存按钮仍可见`);
        assert.ok(bottom.saveRect.height >= 40, `${width}/${palette} 滚动后保存按钮高度完整：${bottom.saveRect.height}`);
        assert.ok(bottom.saveRect.bottom <= bottom.dialogBottom - 8, `${width}/${palette} 滚动后保存按钮不得被底边裁切：bottom ${bottom.saveRect.bottom} vs dialog bottom ${bottom.dialogBottom}`);
        assert.ok(bottom.saveRect.top >= bottom.dialogTop + 80, `${width}/${palette} 滚动后保存按钮仍应在标题栏下方`);
        assert.ok(top.firstSliderTop - bottom.firstSliderTop >= 200, `${width}/${palette} 滚动应明显上移（>=200px），实际 ${top.firstSliderTop - bottom.firstSliderTop}`);
      } finally {
        await page.close();
      }
    }
  });

  test("测试 C：PreferencesPanel 重置自动学习需二次确认，成功后联动 radar:exposures-reset（真实浏览器）", async () => {
    assert.ok(browser, "浏览器未启动");
    const page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      const w = window as unknown as { __exposuresResetCount: number };
      w.__exposuresResetCount = 0;
      window.addEventListener("radar:exposures-reset", () => {
        w.__exposuresResetCount += 1;
      });
    });
    const patches: unknown[] = [];
    try {
      await page.route("**/api/me/preferences", async (route) => {
        const req = route.request();
        if (req.method() === "PATCH") {
          patches.push(req.postDataJSON());
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              ...preferenceSnapshot(),
              exposureCount: 0,
              bayesianActive: false,
              active: false,
              reason: "cold_start",
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...preferenceSnapshot(),
            exposureCount: 40,
            bayesianActive: true,
            active: true,
            reason: "bayesian",
          }),
        });
      });
      await page.goto(`${harnessUrl}?mode=prefs`, { waitUntil: "networkidle" });
      const resetBtn = page.getByRole("button", { name: "重置自动学习" });
      await resetBtn.waitFor({ state: "visible", timeout: 15_000 });
      await resetBtn.click();
      const confirmBtn = page.getByRole("button", { name: "再次点击确认重置" });
      await confirmBtn.waitFor({ state: "visible", timeout: 5_000 });
      assert.deepEqual(patches, [], "仅第一次点击不得发 PATCH");
      assert.equal(await page.evaluate(() => (window as unknown as { __exposuresResetCount: number }).__exposuresResetCount), 0);

      await confirmBtn.click();
      await page.waitForFunction(
        () => (window as unknown as { __exposuresResetCount: number }).__exposuresResetCount === 1,
        null,
        { timeout: 10_000 },
      );
      assert.deepEqual(patches, [{ resetAuto: true }]);
      await page.getByText("已重置自动学习记录，手动微调已保留").waitFor({ timeout: 5_000 });
    } finally {
      await page.close();
    }
  });
});
