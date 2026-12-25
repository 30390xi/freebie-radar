import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";

/**
 * 自建站登录入口端到端回归（真实后端 + Vite dev + 真实 Chrome）。
 *
 * 护栏自检（已实测）：把 AppShell.tsx 回退到 71894c2 时，第 1 步卡在「登录」按钮 30s 超时；
 * 把 SiteAdminPanel.tsx 回退到 71894c2 时，第 2 步卡在「用户」页签 10s 超时（旧代码 users 被 isPublicSite 锁死）。
 */

const repoRoot = resolve(import.meta.dirname, "..");
const ADMIN_PASSWORD = "e2e-admin-pass";

let appUrl = "";
let browser: import("playwright").Browser | null = null;
let viteServer: import("vite").ViteDevServer | null = null;
let viteCacheDir = "";
let backend: ChildProcess | null = null;
let backendLogs: string[] = [];
let tempDir = "";
let vitePort = 0;

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const srv = createNetServer();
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

async function waitBackendHealthy(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`后端提前退出（${child.exitCode}）：\n${backendLogs.join("")}`);
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      /* 还没起来，继续轮询 */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`后端 90 秒内未就绪：\n${backendLogs.join("")}`);
}

describe("自建站登录入口与用户管理端到端（真实浏览器）", () => {
  before(async () => {
    const backendPort = await freePort();
    vitePort = await freePort();
    tempDir = mkdtempSync(join(tmpdir(), "radar-selfhost-e2e-"));
    const backendUrl = `http://127.0.0.1:${backendPort}`;

    // 只配管理密码；OAuth 凭据显式清空，确保初始状态就是「未开启登录 + 无 OAuth 死按钮」
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(backendPort),
      HOST: "127.0.0.1",
      DATABASE_PATH: join(tempDir, "audit.db"),
      SITE_MODE: "selfhost",
      ADMIN_TOKEN: ADMIN_PASSWORD,
      ENABLE_SCHEDULER: "false",
      PUSH_CHANNEL: "none",
      AUTH_DEV_MOCK: "0",
      NODE_ENV: "test",
      LINUXDO_CLIENT_ID: "",
      LINUXDO_CLIENT_SECRET: "",
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
    };
    backend = spawn(process.execPath, ["--no-warnings", "--import", "tsx", "src/server/index.ts"], {
      cwd: repoRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    const capture = (chunk: Buffer) => {
      backendLogs.push(chunk.toString("utf8"));
      if (backendLogs.length > 200) backendLogs = backendLogs.slice(-100);
    };
    backend.stdout?.on("data", capture);
    backend.stderr?.on("data", capture);
    await waitBackendHealthy(backendUrl, backend);

    const { createServer } = await import("vite");
    const react = (await import("@vitejs/plugin-react")).default;
    const tailwindcss = (await import("@tailwindcss/vite")).default;
    viteCacheDir = join(repoRoot, "node_modules", `.vite-e2e-selfhost-${process.pid}`);
    viteServer = await createServer({
      configFile: false,
      root: join(repoRoot, "src/web"),
      cacheDir: viteCacheDir,
      plugins: [react(), tailwindcss()],
      logLevel: "silent",
      server: {
        port: vitePort,
        strictPort: true,
        host: "127.0.0.1",
        watch: null,
        fs: { allow: [repoRoot, resolve(repoRoot, "..")] },
        proxy: {
          // 后端写接口校验 Origin 与 Host 同源；代理把 Host/Origin 都改写为后端 origin，浏览器侧仍是同源请求
          "/api": {
            target: backendUrl,
            changeOrigin: true,
            configure: (proxy) => {
              proxy.on("proxyReq", (proxyReq) => {
                proxyReq.setHeader("origin", backendUrl);
                proxyReq.setHeader("referer", backendUrl + "/");
              });
            },
          },
          "/rss": { target: backendUrl, changeOrigin: true },
          "/rss.xml": { target: backendUrl, changeOrigin: true },
        },
      },
    });
    await viteServer.listen();
    appUrl = `http://127.0.0.1:${vitePort}/`;
    browser = await launchBrowser();
  });

  after(async () => {
    if (browser) await browser.close();
    if (viteServer) await viteServer.close();
    if (backend && backend.exitCode === null) {
      backend.kill();
      await new Promise<void>((resolveExit) => {
        const timer = setTimeout(() => resolveExit(), 3000);
        backend!.once("exit", () => {
          clearTimeout(timer);
          resolveExit();
        });
      });
    }
    if (viteCacheDir) rmSync(viteCacheDir, { recursive: true, force: true });
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  });

  test("未开启登录 → 说明卡 → 管理后台 → 开放登录 → 新建本地账号", { timeout: 120000 }, async () => {
    assert.ok(browser, "浏览器未启动");
    const context = await browser.newContext({ locale: "zh-CN", timezoneId: "Asia/Shanghai", viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      await page.goto(appUrl, { waitUntil: "domcontentloaded" });

      // 1. 左上角固定「登录」入口（旧代码 loginEnabled=false 时为 null），点开只看到状态说明卡
      const accountArea = page.locator('[data-tour="account"]:visible');
      const loginButton = accountArea.getByRole("button", { name: "登录" });
      await loginButton.waitFor({ timeout: 30000 });
      await loginButton.click();
      const modal = page.getByRole("dialog", { name: "当前未开启个人账号登录" });
      await modal.waitFor({ timeout: 10000 });
      assert.ok((await modal.innerText()).includes("当前未开启个人账号登录"), "弹窗应显示未开启登录说明卡");
      assert.equal(await modal.locator('input[type="password"]').count(), 0, "未开启登录时不得渲染密码输入框");
      assert.equal(await modal.getByRole("tab", { name: "账号密码" }).count(), 0, "未开启登录时不得渲染登录方式页签");
      assert.equal(await modal.getByText("OAuth 登录").count(), 0, "未开启登录时不得渲染 OAuth 登录");
      assert.equal(await modal.getByRole("button", { name: /跳转 .*授权/ }).count(), 0, "未开启登录时不得渲染 OAuth 死按钮");

      // 2. 主按钮跳管理密码门 → 解锁 → 「权限与访问」里出现「用户」页签（旧代码只有 public 才有）
      await modal.getByRole("button", { name: "我是站长，前往管理后台" }).click();
      const passwordInput = page.locator('input[placeholder="管理密码"]');
      await passwordInput.waitFor({ timeout: 10000 });
      await passwordInput.fill(ADMIN_PASSWORD);
      await page.getByRole("button", { name: "进入管理后台" }).click();

      const adminNav = page.locator('nav[aria-label="管理导航"]');
      const siteEntry = adminNav.getByRole("button", { name: "权限与访问" });
      await siteEntry.waitFor({ timeout: 15000 });
      await siteEntry.click();

      const siteTabs = page.locator('nav[aria-label="站点设置导航"]');
      const usersTab = siteTabs.getByRole("tab", { name: /用户/ });
      await usersTab.waitFor({ timeout: 10000 });
      assert.ok((await usersTab.innerText()).includes("用户"), "自建站「权限与访问」必须出现「用户」页签");
      assert.equal(await siteTabs.getByRole("tab", { name: /邀请码/ }).count(), 0, "自建站不显示公开站专用的「邀请码」页签");

      // 3. 勾选「开放登录入口」并保存 → 出现「管理用户 / 新建账号」直达按钮
      const loginToggle = page.locator("label", { hasText: "开放登录入口" }).locator('input[type="checkbox"]');
      await loginToggle.waitFor({ timeout: 10000 });
      assert.ok(await page.getByText("开启后左上角「登录」可用").isVisible(), "开关下应显示说明文字");
      await loginToggle.check();
      await page.getByRole("button", { name: "保存修改" }).click();
      await page.getByRole("button", { name: /管理用户 \/ 新建账号/ }).waitFor({ timeout: 10000 });
      await page.getByRole("button", { name: "保存修改" }).waitFor({ state: "detached", timeout: 10000 });

      // 4. 直达「用户」页签 → 创建本地账号 boss
      await page.getByRole("button", { name: /管理用户 \/ 新建账号/ }).click();
      await page.getByText("新建本地账号").waitFor({ timeout: 10000 });
      const nameInput = page.locator("label", { hasText: "本地账号用户名" }).locator("input");
      await nameInput.fill("boss");
      const passInput = page.locator("label", { hasText: "初始密码" }).locator("input");
      await passInput.fill("pass123456");
      await page.getByRole("button", { name: "创建本地账号" }).click();
      await page.getByText("@boss").waitFor({ timeout: 15000 });
      assert.ok((await usersTab.innerText()).includes("用户 (1)"), "创建后用户页签计数应变为 1");

      // 6. 手机端 390px 主导航完整显示不裁切，管理后台可从顶栏「更多工具」菜单直达
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('nav[aria-label="页面导航"]:visible').waitFor({ timeout: 10000 });
      const navFit = await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="页面导航"]') as HTMLElement | null;
        if (!nav) return { ok: false, scrollW: -1, clientW: -1 };
        return { ok: nav.scrollWidth <= nav.clientWidth + 1, scrollW: nav.scrollWidth, clientW: nav.clientWidth };
      });
      assert.ok(navFit.ok, `390px 下 3 个主导航按钮应完整显示不裁切：${JSON.stringify(navFit)}`);
      await page.locator('details.feed-more summary[aria-label="更多工具"]').click();
      const adminMenuItem = page.locator('details.feed-more .feed-more-menu button', { hasText: "管理后台" });
      await adminMenuItem.waitFor({ timeout: 5000 });
      assert.ok(((await adminMenuItem.boundingBox())?.height ?? 0) >= 44, "手机端更多菜单里的管理后台入口热区 >=44px");
      await adminMenuItem.click();
      await page.waitForFunction(() => location.hash.startsWith("#admin"), null, { timeout: 10000 });
    } finally {
      await context.close();
    }
  });

  test("全新访客用本地账号登录 → 左上角显示个人中心入口，管理后台入口仍在", { timeout: 120000 }, async () => {
    assert.ok(browser, "浏览器未启动");
    const context = await browser.newContext({ locale: "zh-CN", timezoneId: "Asia/Shanghai", viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      await page.goto(appUrl, { waitUntil: "domcontentloaded" });

      const accountArea = page.locator('[data-tour="account"]:visible');
      const loginButton = accountArea.getByRole("button", { name: "登录" });
      await loginButton.waitFor({ timeout: 30000 });
      await loginButton.click();

      const modal = page.getByRole("dialog", { name: "登录资源雷达" });
      await modal.waitFor({ timeout: 10000 });
      await modal.getByRole("tab", { name: "账号密码" }).click();
      await modal.locator('input[autocomplete="username"]').fill("boss");
      await modal.locator('input[type="password"]').fill("pass123456");
      await modal.getByRole("button", { name: "登录", exact: true }).click();

      await page.getByRole("dialog").waitFor({ state: "detached", timeout: 15000 });
      await page.waitForFunction(() => {
        const nodes = [...document.querySelectorAll<HTMLElement>('[data-tour="account"]')];
        return nodes.some((node) => node.offsetParent !== null && (node.textContent ?? "").includes("boss"));
      }, null, { timeout: 15000 });
      const visibleAccount = page.locator('[data-tour="account"]:visible');
      assert.ok((await visibleAccount.innerText()).includes("boss"), "登录后左上角应显示账号名 boss");

      const adminEntry = page.locator('[data-tab="admin"]:visible').first();
      await adminEntry.waitFor({ timeout: 5000 });
      assert.ok((await adminEntry.innerText()).includes("管理后台"), "左下角固定「管理后台」入口应保持可见");
      assert.equal(await page.locator('section[aria-label="站长提示"]').count(), 0, "已登录个人账号后不应再向普通用户展示站长首次使用提示");

      await visibleAccount.getByRole("button", { name: "打开个人中心" }).click();
      await page.waitForFunction(() => window.location.hash.startsWith("#me"), null, { timeout: 10000 });
      assert.ok((await visibleAccount.innerText()).includes("boss"), "进入个人中心后账号入口仍显示 boss");
      await adminEntry.waitFor({ timeout: 5000 });
    } finally {
      await context.close();
    }
  });
});
