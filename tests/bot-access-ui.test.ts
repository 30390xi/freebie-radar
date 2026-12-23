import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";


const {
  botTokensPath,
  buildMusePrompt,
  buildFirstPullCommand,
  buildBotAccessPrompt,
} = await import("../src/web/src/lib/botAccess.ts");
const { WEBHOOK_CHANNEL_TYPES } = await import("../src/shared/webhook-templates.ts");

const BASE = "https://radar.example.com";
const repoRoot = resolve(import.meta.dirname, "..");

test("双视图凭据分流：个人只走 /api/me/bot-tokens，管理只走 /api/admin/bot-tokens 并支持 ?userId=", () => {
  assert.equal(botTokensPath("personal"), "/api/me/bot-tokens");
  assert.equal(botTokensPath("personal", 7), "/api/me/bot-tokens", "个人通道忽略 userId，始终按登录会话");
  assert.equal(botTokensPath("admin"), "/api/admin/bot-tokens");
  assert.equal(botTokensPath("admin", 7), "/api/admin/bot-tokens?userId=7");
  assert.equal(botTokensPath("admin", 0), "/api/admin/bot-tokens");
  assert.equal(botTokensPath("admin", -1), "/api/admin/bot-tokens");
  assert.equal(botTokensPath("admin", Number.NaN), "/api/admin/bot-tokens");
});

test("Muse 零部署提示词：带站点 origin、两个变量与渠道模板，不含管理区概念", () => {
  const prompt = buildMusePrompt(BASE, "feishu");
  const feishu = WEBHOOK_CHANNEL_TYPES.find((item) => item.key === "feishu")!;
  assert.ok(prompt.includes(`RADAR_URL=${BASE}`), "必须带当前站点 origin");
  assert.ok(prompt.includes("RADAR_BOT_TOKEN="), "必须提醒贴入一次性 Token");
  assert.ok(prompt.includes("frbot_"), "必须说明 Token 前缀");
  assert.ok(prompt.includes(feishu.template), "必须带所选渠道的预置模板");
  assert.ok(prompt.includes("飞书"));
  assert.ok(!/ADMIN_TOKEN|管理员|管理区|\/api\/admin/.test(prompt), "个人提示词不得出现管理区概念");
  assert.notEqual(buildMusePrompt(BASE, "feishu"), buildMusePrompt(BASE, "generic"));
  assert.equal(buildMusePrompt(`${BASE}//`, "unknown" as "generic"), buildMusePrompt(BASE, "generic"));
});

test("先拉 3 条试试：命令带 limit=3 与 Bearer，生成后可直接带明文", () => {
  const cmd = buildFirstPullCommand(BASE);
  assert.ok(cmd.includes(`${BASE}/api/bot/items?limit=3`));
  assert.ok(cmd.includes("Authorization: Bearer <BOT_TOKEN>"));
  assert.ok(buildFirstPullCommand(`${BASE}/`, "frbot_abc").includes("Authorization: Bearer frbot_abc"));
});

test("管理区提示词仍走 /api/admin/bot-tokens（不被个人提示词替换）", () => {
  const adminPrompt = buildBotAccessPrompt(BASE, "generic");
  assert.ok(adminPrompt.includes(`POST ${BASE}/api/admin/bot-tokens`));
  assert.ok(adminPrompt.includes("ADMIN_TOKEN"));
});

test("源码卫生：BotAccessPanel 与 botAccess 无 window.prompt/confirm、无重复三元文案、端点不硬编码", () => {
  const panel = readFileSync(join(repoRoot, "src/web/src/components/BotAccessPanel.tsx"), "utf8");
  const lib = readFileSync(join(repoRoot, "src/web/src/lib/botAccess.ts"), "utf8");
  assert.ok(!/window\.prompt|window\.confirm/.test(panel), "BotAccessPanel 不得使用原生 prompt/confirm");
  assert.ok(!/window\.prompt|window\.confirm/.test(lib), "botAccess 不得使用原生 prompt/confirm");
  assert.ok(panel.includes('botTokensPath("personal")'));
  assert.ok(panel.includes('botTokensPath("admin")'));
  assert.ok(!panel.includes('"/api/me/bot-tokens"'), "端点路径必须由 botTokensPath 统一给出");
  assert.ok(!panel.includes('"/api/admin/bot-tokens"'), "端点路径必须由 botTokensPath 统一给出");
  assert.ok(!panel.includes('fresh.action === "create" ?'), "重复三元文案已统一为单一文案");
  assert.ok(panel.includes('mode === "admin"'), "默认个人视图、显式 admin 模式分流");
  assert.ok(panel.includes("<Dialog"), "确认/选择必须复用站内 Dialog");
});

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

type CapturedRequest = { method: string; path: string; auth: string | null; body: string | null };

async function preparePage(page: import("playwright").Page, adminToken: string): Promise<void> {
  await page.addInitScript((token) => {
    const w = window as unknown as { __copied: string[]; __nativeDialogs: string[] };
    w.__copied = [];
    w.__nativeDialogs = [];
    window.prompt = ((...args: unknown[]) => {
      w.__nativeDialogs.push("prompt:" + String(args[0] ?? ""));
      return null;
    }) as typeof window.prompt;
    window.confirm = ((...args: unknown[]) => {
      w.__nativeDialogs.push("confirm:" + String(args[0] ?? ""));
      return false;
    }) as typeof window.confirm;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          w.__copied.push(text);
        },
      },
    });
    if (token) sessionStorage.setItem("radar-admin-token", token);
  }, adminToken);
}

function tokenView(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    name: "我的 Muse Bot",
    tokenMask: "frbot_***abcd",
    userId: 7,
    createdAt: "2026-12-22T12:00:00.000Z",
    revokedAt: null,
    revoked: false,
    lastUsedAt: null,
    ...overrides,
  };
}

describe("Bot 接入面板（真实浏览器）", () => {
  before(async () => {
    const port = await freePort();
    const { createServer } = await import("vite");
    const react = (await import("@vitejs/plugin-react")).default;
    const tailwindcss = (await import("@tailwindcss/vite")).default;
    viteCacheDir = join(repoRoot, "node_modules", `.vite-harness-${process.pid}`);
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
    harnessUrl = `http://127.0.0.1:${port}/tests/fixtures/bot-access-harness.html`;
    browser = await launchBrowser();
  });

  after(async () => {
    if (browser) await browser.close();
    if (viteServer) await viteServer.close();
    if (viteCacheDir) (await import("node:fs")).rmSync(viteCacheDir, { recursive: true, force: true });
  });

  test("个人视图：生成 Token → 一次性明文 + 一键提示词（含 origin）+ 先拉 3 条，不带管理凭据", async () => {
    assert.ok(browser, "浏览器未启动");
    const page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
    await page.setViewportSize({ width: 1280, height: 900 });
    const requests: CapturedRequest[] = [];
    try {
      await preparePage(page, "adm_should_not_leak");
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        requests.push({ method: req.method(), path: u.pathname + u.search, auth: req.headers()["authorization"] ?? null, body: req.postData() });
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (u.pathname === "/api/me/bot-tokens" && req.method() === "GET") return json({ tokens: [] });
        if (u.pathname === "/api/me/bot-tokens" && req.method() === "POST") return json({ token: "frbot_test_token_123", view: tokenView({ id: 9, userId: 1 }) }, 201);
        return json({ error: "not found" }, 404);
      });
      await page.goto(`${harnessUrl}?mode=personal`);
      await page.getByText("零部署接入 Muse").waitFor({ timeout: 30_000 });
      const initialText = await page.locator("#bot-root").innerText();
      assert.ok(!initialText.includes("ADMIN_TOKEN"), "个人视图不得出现管理凭据");
      assert.ok(!initialText.includes("/api/admin"), "个人视图不得出现管理端点");
      assert.ok(!initialText.includes("管理审计"), "个人视图不得出现管理区概念");

      await page.getByRole("button", { name: "生成 Token" }).click();
      await page.locator("code", { hasText: "frbot_test_token_123" }).first().waitFor({ timeout: 5_000 });
      assert.ok(requests.some((r) => r.method === "POST" && r.path === "/api/me/bot-tokens"), "生成必须走个人自助端点");
      assert.ok(requests.every((r) => !r.path.startsWith("/api/admin")), "个人视图不得访问管理端点");
      assert.ok(requests.every((r) => r.auth === null), "个人视图请求不得携带 ADMIN_TOKEN");

      const origin = new URL(harnessUrl).origin;
      await page.getByRole("button", { name: "一键复制给 Muse 的接入提示词" }).first().click();
      await page.waitForFunction(() => (window as unknown as { __copied: string[] }).__copied.length > 0, null, { timeout: 5_000 });
      const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
      const prompt = copied.find((text) => text.includes("RADAR_URL="));
      assert.ok(prompt, `剪贴板应拿到接入提示词，实际 ${JSON.stringify(copied)}`);
      assert.ok(prompt!.includes(`RADAR_URL=${origin}`), "提示词必须带当前站点 origin");
      assert.ok(prompt!.includes("RADAR_BOT_TOKEN="), "提示词必须提醒贴入一次性 Token");
      assert.ok(prompt!.includes("frbot_"));
      assert.ok(prompt!.includes("{{source}}"), "提示词必须带渠道模板");
      assert.ok(!/ADMIN_TOKEN|管理员|管理区|\/api\/admin/.test(prompt!), "个人提示词不得出现管理区概念");

      const preText = await page.locator("pre").innerText();
      assert.ok(preText.includes(`${origin}/api/bot/items?limit=3`), "先拉 3 条命令必须带 limit=3 与 origin");
      assert.ok(preText.includes("Authorization: Bearer frbot_test_token_123"), "生成后命令应带上明文 Token");

      const dialogs = await page.evaluate(() => (window as unknown as { __nativeDialogs: string[] }).__nativeDialogs);
      assert.deepEqual(dialogs, [], "个人视图不得触发原生 prompt/confirm");
    } finally {
      await page.close();
    }
  });

  test("个人视图：撤销走站内 Dialog 确认，不调用 window.confirm", async () => {
    assert.ok(browser, "浏览器未启动");
    const page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
    await page.setViewportSize({ width: 1280, height: 900 });
    const requests: CapturedRequest[] = [];
    try {
      await preparePage(page, "adm_should_not_leak");
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        requests.push({ method: req.method(), path: u.pathname + u.search, auth: req.headers()["authorization"] ?? null, body: req.postData() });
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (u.pathname === "/api/me/bot-tokens" && req.method() === "GET") return json({ tokens: [tokenView({ id: 5, userId: 1 })] });
        if (u.pathname === "/api/me/bot-tokens/5/revoke" && req.method() === "POST") return json({ ok: true });
        return json({ error: "not found" }, 404);
      });
      await page.goto(`${harnessUrl}?mode=personal`);
      await page.getByText("我的 Muse Bot").waitFor({ timeout: 30_000 });
      await page.getByRole("button", { name: "撤销", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "撤销 Token" });
      await dialog.waitFor({ timeout: 5_000 });
      assert.ok(!requests.some((r) => r.path.endsWith("/revoke")), "确认前不得发起撤销请求");
      await dialog.getByRole("button", { name: "确认撤销" }).click();
      await page.waitForFunction(() => true, null, { timeout: 1_000 });
      const deadline = Date.now() + 5_000;
      while (!requests.some((r) => r.path === "/api/me/bot-tokens/5/revoke") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(requests.some((r) => r.method === "POST" && r.path === "/api/me/bot-tokens/5/revoke"), "确认后应调用个人撤销端点");
      const dialogs = await page.evaluate(() => (window as unknown as { __nativeDialogs: string[] }).__nativeDialogs);
      assert.deepEqual(dialogs, [], "不得调用原生 confirm");
    } finally {
      await page.close();
    }
  });

  test("管理视图：?userId= 筛选、搜索改绑、站内确认撤销，请求携带 ADMIN_TOKEN", async () => {
    assert.ok(browser, "浏览器未启动");
    const page = await browser.newPage({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
    await page.setViewportSize({ width: 1280, height: 900 });
    const requests: CapturedRequest[] = [];
    try {
      await preparePage(page, "adm_test_token");
      await page.route("**/api/**", async (route) => {
        const req = route.request();
        const u = new URL(req.url());
        requests.push({ method: req.method(), path: u.pathname + u.search, auth: req.headers()["authorization"] ?? null, body: req.postData() });
        const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (u.pathname === "/api/admin/bot-tokens" && req.method() === "GET") {
          const uid = u.searchParams.get("userId");
          return json({ tokens: [tokenView({ userId: uid ? Number(uid) : 7 })] });
        }
        if (u.pathname === "/api/admin/bot-tokens/5" && req.method() === "PATCH") return json({ view: tokenView({ userId: 9 }) });
        if (u.pathname === "/api/admin/bot-tokens/5/revoke" && req.method() === "POST") return json({ ok: true });
        if (u.pathname === "/api/admin/users" && req.method() === "GET") {
          return json({ users: [{ id: 9, username: "museuser", name: "Muse User" }], total: 1 });
        }
        return json({ error: "not found" }, 404);
      });
      await page.goto(`${harnessUrl}?mode=admin&public=1`);
      await page.getByText("Bot 凭证管理").waitFor({ timeout: 30_000 });
      assert.ok(requests.some((r) => r.method === "GET" && r.path === "/api/admin/bot-tokens" && r.auth === "Bearer adm_test_token"), "管理视图必须带 ADMIN_TOKEN");

      await page.getByPlaceholder("按用户 ID 筛选").fill("7");
      await page.getByRole("button", { name: "筛选", exact: true }).click();
      await page.getByText("当前只看用户 #7").waitFor({ timeout: 5_000 });
      const deadline = Date.now() + 5_000;
      while (!requests.some((r) => r.path === "/api/admin/bot-tokens?userId=7") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(requests.some((r) => r.path === "/api/admin/bot-tokens?userId=7"), "筛选必须带 ?userId=7");

      await page.getByRole("button", { name: "改绑/解绑" }).click();
      const picker = page.getByRole("dialog", { name: "改绑/解绑" });
      await picker.waitFor({ timeout: 5_000 });
      await picker.getByText("#9 Muse User").waitFor({ timeout: 5_000 });
      await picker.getByRole("button", { name: /#9 Muse User/ }).click();
      await picker.getByRole("button", { name: "确认", exact: true }).click();
      const patchDeadline = Date.now() + 5_000;
      while (!requests.some((r) => r.method === "PATCH" && r.path === "/api/admin/bot-tokens/5") && Date.now() < patchDeadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const patch = requests.find((r) => r.method === "PATCH" && r.path === "/api/admin/bot-tokens/5");
      assert.ok(patch, "改绑应 PATCH /api/admin/bot-tokens/5");
      assert.equal(patch!.auth, "Bearer adm_test_token");
      assert.deepEqual(JSON.parse(patch!.body ?? "null"), { userId: 9 });

      await page.getByRole("button", { name: "撤销", exact: true }).click();
      const confirm = page.getByRole("dialog", { name: "撤销 Token" });
      await confirm.waitFor({ timeout: 5_000 });
      await confirm.getByRole("button", { name: "确认撤销" }).click();
      const revokeDeadline = Date.now() + 5_000;
      while (!requests.some((r) => r.path === "/api/admin/bot-tokens/5/revoke") && Date.now() < revokeDeadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(requests.some((r) => r.method === "POST" && r.path === "/api/admin/bot-tokens/5/revoke"), "确认后应调用管理撤销端点");

      const dialogs = await page.evaluate(() => (window as unknown as { __nativeDialogs: string[] }).__nativeDialogs);
      assert.deepEqual(dialogs, [], "管理视图不得触发原生 prompt/confirm");
    } finally {
      await page.close();
    }
  });
});
