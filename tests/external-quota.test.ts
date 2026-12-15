import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.NODE_ENV = "test";

const {
  takeExternalQuota,
  externalQuotaForTests,
  resetExternalQuotaForTests,
  externalQuotaSweepsForTests,
} = await import("../src/server/routes.ts");

test("externalQuota：满 2000 后对新 key fail closed，不淘汰最旧活跃 key，size 恒 <= 2000", () => {
  resetExternalQuotaForTests();

  // 全部在同一时刻写入、窗口内都算活跃，过期清理不会删任何条目；
  // 这正是访客 key（伪造 x-forwarded-for）可无限增长的场景。
  for (let i = 0; i < 2000; i += 1) {
    assert.equal(takeExternalQuota(`forged-ip-${i}`, 100000, 60_000), 0);
  }
  assert.equal(externalQuotaForTests.size, 2000, "前 2000 个不同 key 都应成功入表");

  // 第 2001 个新 key：满表 fail closed。旧实现会返回 0、删掉最旧条目、把新 key 加进来。
  const wait = takeExternalQuota("forged-ip-2000", 100000, 60_000);
  assert.ok(wait > 0, `满表新 key 应返回等待秒数（fail closed），实际 ${wait}`);
  assert.equal(wait, 60, "60 秒窗口应返回 60");
  assert.ok(
    externalQuotaForTests.size <= 2000,
    `Map size 应受 2000 硬上限约束，实际为 ${externalQuotaForTests.size}`,
  );
  assert.equal(externalQuotaForTests.has("forged-ip-0"), true, "最旧活跃 key 不得被淘汰");
  assert.equal(externalQuotaForTests.has("forged-ip-2000"), false, "被拒的新 key 不得入表");

  resetExternalQuotaForTests();
});

test("externalQuota：churn 新 key 不淘汰活跃 victim、不重置其配额（真实路径）", () => {
  resetExternalQuotaForTests();

  // victim 走真实调用：limit=2，前两次 0，第三次超 limit 返回 >0 且不新增 hit。
  assert.equal(takeExternalQuota("victim", 2, 60_000), 0);
  assert.equal(takeExternalQuota("victim", 2, 60_000), 0);
  assert.ok(takeExternalQuota("victim", 2, 60_000) > 0, "第 3 次应超过 limit");
  assert.equal(externalQuotaForTests.get("victim")!.length, 2, "victim 应留下 2 条 hits");

  // 用真实 takeExternalQuota 把其他 key 填到 size=2000（victim 已占 1 槽）。
  for (let i = 0; i < 1999; i += 1) {
    takeExternalQuota(`filler-${i}`, 100000, 60_000);
  }
  assert.equal(externalQuotaForTests.size, 2000, "应填满 2000 槽");

  // churn 一个新 key：满表 fail closed。旧实现会淘汰最旧的 victim 并把新 key 加进去。
  const churnWait = takeExternalQuota("churn-new", 100000, 60_000);
  assert.ok(churnWait > 0, "满表新 key 应 fail closed，不得返回 0");
  assert.equal(externalQuotaForTests.has("victim"), true, "活跃 victim 不得被淘汰删除");
  assert.equal(externalQuotaForTests.get("victim")!.length, 2, "victim hits 长度仍为 2，未被重置");
  assert.ok(takeExternalQuota("victim", 2, 60_000) > 0, "victim 配额未被重置，仍应超限");
  assert.ok(externalQuotaForTests.size <= 2000);

  resetExternalQuotaForTests();
});

test("externalQuota：满表新 key 的过期清理按窗口节流，不是每请求固定 O(2000) 全扫", () => {
  resetExternalQuotaForTests();

  // 2001 个新 key：第 2001 个触发第一次全扫（条目都还活跃，清不掉），随后 fail closed。
  for (let i = 0; i < 2001; i += 1) takeExternalQuota(`k-${i}`, 100000, 60_000);
  const afterFirst = externalQuotaSweepsForTests();
  assert.equal(afterFirst, 1, "首次满表新 key 应触发一次全扫");

  // 同一窗口内的后续「新 key」请求只做摊还 O(1) 判断，不应再全扫 2000 条。
  for (let i = 0; i < 50; i += 1) {
    assert.ok(takeExternalQuota(`k-new-${2001 + i}`, 100000, 60_000) > 0, "满表新 key 持续 fail closed");
  }
  assert.equal(externalQuotaSweepsForTests(), afterFirst, "同一窗口内不得每请求全扫 O(2000)");
  assert.ok(externalQuotaForTests.size <= 2000, "size 恒 <= 2000");

  resetExternalQuotaForTests();
});

test("externalQuota：windowMs 之后新 key 触发第二次全扫，过期条目清空后成功入表", async () => {
  resetExternalQuotaForTests();
  const windowMs = 200;

  for (let i = 0; i < 2000; i += 1) {
    assert.equal(takeExternalQuota(`w-${i}`, 100000, windowMs), 0);
  }
  // 第 2001 个新 key 触发第一次全扫；条目都在窗口内，清不掉，fail closed。
  assert.ok(takeExternalQuota("w-2000", 100000, windowMs) > 0);
  assert.equal(externalQuotaSweepsForTests(), 1, "首次满表新 key 应触发第一次全扫");
  assert.equal(externalQuotaForTests.size, 2000, "fail closed 不修改任何条目");

  // 等窗口过去，原先 2000 条全部过期。
  await new Promise((resolve) => setTimeout(resolve, windowMs + 60));

  // 再来新 key：节流窗口已过，触发第二次全扫，过期条目被清空，新 key 成功入表。
  assert.equal(takeExternalQuota("after-window", 100000, windowMs), 0);
  assert.equal(externalQuotaSweepsForTests(), 2, "windowMs 之后应允许再次全扫（计数 +1）");
  assert.equal(externalQuotaForTests.size, 1, "过期条目应被清空，只剩新 key");
  assert.equal(externalQuotaForTests.has("after-window"), true);

  resetExternalQuotaForTests();
});

test("externalQuota：满表时已存在的 key 原地更新，不增长 size 也不被 fail closed 误伤", () => {
  resetExternalQuotaForTests();

  for (let i = 0; i < 2000; i += 1) takeExternalQuota(`e-${i}`, 100000, 60_000);
  assert.equal(externalQuotaForTests.size, 2000);

  // 已存在的 key 即使 hits 全过期也原地更新：size 不增长，正常返回 0。
  const key = "e-0";
  externalQuotaForTests.set(key, [Date.now() - 120_000]);
  const before = externalQuotaSweepsForTests();
  assert.equal(takeExternalQuota(key, 100000, 60_000), 0);
  assert.equal(externalQuotaForTests.size, 2000, "已存在 key 原地更新，size 不变");
  assert.equal(externalQuotaForTests.get(key)!.length, 1, "过期 hits 被替换成本次 hit");
  assert.equal(externalQuotaSweepsForTests(), before, "已存在 key 不应触发满表全扫");

  resetExternalQuotaForTests();
});
