import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

process.env.DATABASE_PATH = ":memory:";

// @ts-expect-error untyped ESM helper script
const { createLoopbackHandler, escapeHtml, safeReturnUrl } = await import("../scripts/pw-collect.mjs");
const { isLoopbackHost, computeAdminLocked } = await import("../src/server/config.ts");

async function startTestHelper(deps: Record<string, unknown> = {}) {
  const srv = createServer(createLoopbackHandler({
    defaultServer: "http://127.0.0.1:8788",
    defaultToken: "secret-ingest-token",
    helperToken: "helper-secret-123",
    ...deps,
  }));
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  const addr = srv.address();
  assert.ok(addr && typeof addr === "object");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => srv.close(() => resolve())),
  };
}

describe("PR-A: loopback helper & non-loopback admin bind hardening", () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  it("blocks cross-origin CORS and never emits Access-Control-Allow-Origin: *", async () => {
    const helper = await startTestHelper();
    cleanups.push(helper.close);

    const bad = await fetch(`${helper.baseUrl}/status`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get("access-control-allow-origin"), null);

    const ok = await fetch(`${helper.baseUrl}/status`, {
      headers: { Origin: "http://127.0.0.1:8788" },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("access-control-allow-origin"), "http://127.0.0.1:8788");
  });

  it("rejects GET /collect (405) and unauthenticated POST /collect (401), and locks server/token to DEFAULT_SERVER", async () => {
    const calls: Array<{ jobs: string[]; opts: { server: string; token: string } }> = [];
    const helper = await startTestHelper({
      runJobs: async (jobs: string[], opts: { server: string; token: string }) => {
        calls.push({ jobs, opts });
        return { ok: true };
      },
    });
    cleanups.push(helper.close);

    const getRes = await fetch(`${helper.baseUrl}/collect?site=zhihu&server=https://evil.example`);
    assert.equal(getRes.status, 405);
    assert.equal(calls.length, 0);

    const noAuth = await fetch(`${helper.baseUrl}/collect?site=zhihu&server=https://evil.example`, {
      method: "POST",
    });
    assert.equal(noAuth.status, 401);
    assert.equal(calls.length, 0);

    const authed = await fetch(
      `${helper.baseUrl}/collect?site=zhihu&server=https://evil.example&token=override`,
      {
        method: "POST",
        headers: { "X-Helper-Token": "helper-secret-123" },
      },
    );
    assert.equal(authed.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.opts.server, "http://127.0.0.1:8788");
    assert.equal(calls[0]!.opts.token, "secret-ingest-token");
  });

  it("escapes reflected XSS on /login and restricts return_to to DEFAULT_SERVER origin", async () => {
    const helper = await startTestHelper({
      interactiveLoginAndCollect: async () => {
        throw new Error(`<img src=x onerror=alert(1)>`);
      },
    });
    cleanups.push(helper.close);

    const badSite = await fetch(
      `${helper.baseUrl}/login?site=${encodeURIComponent("<script>alert(1)</script>")}`,
    );
    assert.equal(badSite.status, 400);
    const badSiteHtml = await badSite.text();
    assert.ok(badSiteHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!badSiteHtml.includes("<script>alert(1)</script>"));

    const errRes = await fetch(`${helper.baseUrl}/login?site=xhs`);
    assert.equal(errRes.status, 500);
    const errHtml = await errRes.text();
    assert.ok(errHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.ok(!errHtml.includes("<img src=x onerror=alert(1)>"));

    assert.equal(safeReturnUrl("https://evil.example/phish", "xhs", "http://127.0.0.1:8788"), "");
    assert.equal(
      safeReturnUrl("http://127.0.0.1:8788/?tab=ops", "xhs", "http://127.0.0.1:8788"),
      "http://127.0.0.1:8788/?tab=ops&login_ok=xhs",
    );
    assert.equal(escapeHtml(`"a"&<b'>`), "&quot;a&quot;&amp;&lt;b&#39;&gt;");
  });

  it("locks admin when binding non-loopback host without ADMIN_TOKEN even outside production", () => {
    assert.equal(isLoopbackHost("127.0.0.1"), true);
    assert.equal(isLoopbackHost("::1"), true);
    assert.equal(isLoopbackHost("[::1]"), true);
    assert.equal(isLoopbackHost("localhost"), true);
    assert.equal(isLoopbackHost("0.0.0.0"), false);
    assert.equal(isLoopbackHost("::"), false);

    assert.equal(
      computeAdminLocked({ isPublicSite: false, nodeEnv: "", host: "0.0.0.0", adminToken: "" }),
      true,
    );
    assert.equal(
      computeAdminLocked({ isPublicSite: false, nodeEnv: "", host: "127.0.0.1", adminToken: "" }),
      false,
    );
    assert.equal(
      computeAdminLocked({ isPublicSite: false, nodeEnv: "", host: "0.0.0.0", adminToken: "tok" }),
      false,
    );
  });
});
