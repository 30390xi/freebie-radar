import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Hono } from "hono";

/**
 * 站长用户列表：500+ 合成用户下的搜索、筛选、分页与总数。
 * 覆盖 GET /api/admin/users 的 q / provider / disabled / limit / offset。
 */

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
delete process.env.LOGIN_REQUIRED;
process.env.ADMIN_TOKEN = "test-admin";
process.env.NODE_ENV = "test";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");

const app = new Hono();
const ADMIN = { authorization: "Bearer test-admin" };

const TOTAL = 520;
type Seed = { id: number; username: string; name: string; provider: "local" | "github" | "linuxdo"; disabled: number };
const seeds: Seed[] = [];

before(() => {
  db.migrate();
  registerApi(app);
  const now = new Date().toISOString();
  for (let i = 1; i <= TOTAL; i += 1) {
    const provider: Seed["provider"] = i % 3 === 0 ? "local" : i % 3 === 1 ? "linuxdo" : "github";
    const linuxdoId = provider === "local" ? null : provider === "github" ? -(10000 + i) : 10000 + i;
    const username = `member-${String(i).padStart(4, "0")}`;
    const name = `用户昵称${i}`;
    const disabled = i % 7 === 0 ? 1 : 0;
    const res = db.run(
      `INSERT INTO users (linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
      linuxdoId,
      username,
      name,
      disabled,
      `rss-${i}`,
      now,
      now,
    );
    seeds.push({ id: Number(res.lastInsertRowid), username, name, provider, disabled });
  }
});
after(() => db.closeDb());

type UsersResponse = {
  users?: {
    id: number;
    linuxdo_id: number | null;
    provider: string;
    username: string;
    name: string | null;
    disabled: number;
  }[];
  total?: number;
  error?: string;
};

async function getUsers(query = ""): Promise<{ status: number; body: UsersResponse }> {
  const res = await app.request("/api/admin/users" + (query ? "?" + query : ""), { headers: ADMIN });
  return { status: res.status, body: (await res.json()) as UsersResponse };
}

function filterSeeds(where: { q?: string; provider?: string; disabled?: number }): Seed[] {
  const q = (where.q ?? "").trim().toLowerCase();
  return seeds
    .filter((s) => {
      if (q && !s.username.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) return false;
      if (where.provider && s.provider !== where.provider) return false;
      if (where.disabled !== undefined && s.disabled !== where.disabled) return false;
      return true;
    })
    .sort((a, b) => b.id - a.id);
}

test("用户列表：默认 limit=50、返回 total 与 provider", async () => {
  const { status, body } = await getUsers();
  assert.equal(status, 200);
  assert.equal(body.total, TOTAL);
  assert.equal(body.users?.length, 50);
  assert.equal(body.users?.[0]?.id, seeds[TOTAL - 1]!.id);
  assert.equal(body.users?.[49]?.id, seeds[TOTAL - 50]!.id);
  for (const u of body.users ?? []) {
    const seed = seeds.find((s) => s.id === u.id)!;
    assert.equal(u.provider, seed.provider);

    if (seed.provider === "local") assert.equal(u.linuxdo_id, null);
    if (seed.provider === "github") assert.ok((u.linuxdo_id ?? 0) < 0);
    if (seed.provider === "linuxdo") assert.ok((u.linuxdo_id ?? 0) > 0);
  }
});

test("用户列表：limit 上限 200、offset 翻页不重不漏", async () => {
  const first = await getUsers("limit=200");
  assert.equal(first.body.total, TOTAL);
  assert.equal(first.body.users?.length, 200);
  assert.equal(first.body.users?.[0]?.id, seeds[TOTAL - 1]!.id);

  const clamped = await getUsers("limit=999");
  assert.equal(clamped.body.users?.length, 200);

  const tail = await getUsers("limit=50&offset=500");
  assert.equal(tail.body.total, TOTAL);
  assert.equal(tail.body.users?.length, 20);
  assert.equal(tail.body.users?.[0]?.id, seeds[19]!.id);
  assert.equal(tail.body.users?.[19]?.id, seeds[0]!.id);

  const mid = await getUsers("limit=200&offset=100");
  assert.equal(mid.body.users?.length, 200);
  assert.equal(mid.body.users?.[0]?.id, seeds[TOTAL - 101]!.id);
  assert.equal(mid.body.users?.[199]?.id, seeds[TOTAL - 300]!.id);

  const beyond = await getUsers("limit=50&offset=520");
  assert.equal(beyond.body.users?.length, 0);
  assert.equal(beyond.body.total, TOTAL);
});

test("用户列表：q 按用户名与昵称模糊搜索，并转义通配符", async () => {
  const expected = filterSeeds({ q: "member-050" });
  const byName = await getUsers("q=" + encodeURIComponent("member-050"));
  assert.equal(byName.body.total, expected.length);
  assert.deepEqual(
    byName.body.users?.map((u) => u.username),
    expected.map((s) => s.username),
  );

  const nickname = await getUsers("q=" + encodeURIComponent("用户昵称519"));
  assert.equal(nickname.body.total, 1);
  assert.equal(nickname.body.users?.[0]?.username, "member-0519");

  const spaced = await getUsers("q=" + encodeURIComponent("  member-0001  "));
  assert.equal(spaced.body.total, 1);
  assert.equal(spaced.body.users?.[0]?.username, "member-0001");

  const wildcard = await getUsers("q=" + encodeURIComponent("%"));
  assert.equal(wildcard.body.total, 0);
  const underscore = await getUsers("q=" + encodeURIComponent("member_0001"));
  assert.equal(underscore.body.total, 0);
});

test("用户列表：provider 筛选 local / github / linuxdo", async () => {
  for (const provider of ["local", "github", "linuxdo"] as const) {
    const expected = filterSeeds({ provider });
    const { status, body } = await getUsers("provider=" + provider + "&limit=200");
    assert.equal(status, 200);
    assert.equal(body.total, expected.length);
    assert.equal(body.users?.length, Math.min(expected.length, 200));
    assert.ok((body.users ?? []).every((u) => u.provider === provider));
    if (provider === "local") assert.ok((body.users ?? []).every((u) => u.linuxdo_id === null));
    if (provider === "github") assert.ok((body.users ?? []).every((u) => (u.linuxdo_id ?? 0) < 0));
    if (provider === "linuxdo") assert.ok((body.users ?? []).every((u) => (u.linuxdo_id ?? 0) > 0));
  }
  const bad = await getUsers("provider=weibo");
  assert.equal(bad.status, 400);
});

test("用户列表：disabled 筛选与 q + provider + disabled 组合", async () => {
  const disabled = await getUsers("disabled=1&limit=200");
  const expectedDisabled = filterSeeds({ disabled: 1 });
  assert.equal(disabled.body.total, expectedDisabled.length);
  assert.ok((disabled.body.users ?? []).every((u) => u.disabled === 1));

  const active = await getUsers("disabled=0&limit=200");
  assert.equal(active.body.total, filterSeeds({ disabled: 0 }).length);
  assert.ok((active.body.users ?? []).every((u) => u.disabled === 0));

  const combo = await getUsers("q=member-05&provider=local&disabled=1&limit=200");
  const expectedCombo = filterSeeds({ q: "member-05", provider: "local", disabled: 1 });
  assert.equal(combo.body.total, expectedCombo.length);
  assert.deepEqual(
    combo.body.users?.map((u) => u.username),
    expectedCombo.map((s) => s.username),
  );
});
