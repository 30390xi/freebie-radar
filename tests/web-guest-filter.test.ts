import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  GUEST_IDS_MAX,
  closedCount,
  filterLocalGuestState,
  guestBlocksText,
  guestIdsParam,
  guestVisibleTotal,
  staleHiddenIds,
  unresolvedHiddenIds,
} from "../src/web/src/lib/guestFilter.ts";

/**
 * 游客本地偏好的视图层口径（v1.9.0 冒烟 item 70 第 1、2 条）。
 * 这些都是纯函数，组件里现算的表达式测不到，所以在 lib 里收口、在这里钉死。
 */

type Row = { id: number; title: string; summary: string | null };

const rows: Row[] = [
  { id: 1, title: "Epic 喜加一：某游戏免费", summary: null },
  { id: 2, title: "阿里云盘 5T 容量领取", summary: "限时转存" },
  { id: 3, title: "Zcode 臭鸡蛋领取", summary: "更新到最新版本" },
];

test("filterLocalGuestState：隐藏 id 命中被过滤，其余原样保留且顺序不变", () => {
  const kept = filterLocalGuestState(rows, { hidden: [2], blocked: [] });
  assert.deepEqual(kept.map((row) => row.id), [1, 3]);
});

test("filterLocalGuestState：屏蔽词命中标题/摘要都算，大小写不敏感", () => {
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [], blocked: ["zcode"] }).map((r) => r.id), [1, 2]);
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [], blocked: ["转存"] }).map((r) => r.id), [1, 3]);
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [], blocked: ["ZCODE"] }).map((r) => r.id), [1, 2]);
});

test("filterLocalGuestState：隐藏 id 与屏蔽词同时生效，空状态不过滤", () => {
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [1], blocked: ["zcode"] }).map((r) => r.id), [2]);
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [], blocked: [] }).map((r) => r.id), [1, 2, 3]);
  // 空串屏蔽词不能把整页吃掉（split(/\s/) 之类的历史坑）
  assert.deepEqual(filterLocalGuestState(rows, { hidden: [], blocked: [""] }).map((r) => r.id), [1, 2, 3]);
});

test("guestBlocksText：空屏蔽词表恒为 false，summary 为 null 不抛", () => {
  assert.equal(guestBlocksText("标题", null, []), false);
  assert.equal(guestBlocksText("标题", null, ["标题"]), true);
  assert.equal(guestBlocksText("标题", null, ["不存在"]), false);
});

test("closedCount：有失效 id 时取可解析数，而不是本地数组长度", () => {
  // localStorage.hidden=[211410, 999999999] → 侧栏曾经写 2，列表只有 1
  assert.equal(closedCount({ localIds: [211410, 999999999], resolvedTotal: 1 }), 1);
  assert.equal(closedCount({ localIds: [1, 2, 3], resolvedTotal: 3 }), 3);
});

test("closedCount：全部失效时为 0，本地没有记录时恒为 0", () => {
  assert.equal(closedCount({ localIds: [999999998, 999999999], resolvedTotal: 0 }), 0);
  assert.equal(closedCount({ localIds: [], resolvedTotal: 0 }), 0);
  // 还没拿到服务端响应时先用本机记录数占位，不会闪成 0
  assert.equal(closedCount({ localIds: [1, 2], resolvedTotal: null }), 2);
  assert.equal(closedCount({ localIds: [1, 2], resolvedTotal: undefined }), 2);
});

test("closedCount：服务端给的数不会超过本地记录数（防御性收敛）", () => {
  assert.equal(closedCount({ localIds: [1, 2], resolvedTotal: 99 }), 2);
  assert.equal(closedCount({ localIds: [1, 2], resolvedTotal: -1 }), 0);
});

test("guestVisibleTotal：游客态「共 N 条」扣掉本地过滤掉的行数", () => {
  // 432 条里本页 100 行，本机隐藏 1 条 → 431（行没了、数字也要动）
  assert.equal(guestVisibleTotal({ total: 432, loaded: 100, visible: 99 }), 431);
  // 单页时结果就等于过滤后的行数
  assert.equal(guestVisibleTotal({ total: 20, loaded: 20, visible: 18 }), 18);
  // 没有过滤时与接口 total 一致
  assert.equal(guestVisibleTotal({ total: 432, loaded: 100, visible: 100 }), 432);
  // 数字不允许小于实际展示的行数
  assert.equal(guestVisibleTotal({ total: 0, loaded: 0, visible: 0 }), 0);
  assert.equal(guestVisibleTotal({ total: 3, loaded: 3, visible: 3 }), 3);
});

test("guestIdsParam：与服务端同样的 100 上限，空数组给 0", () => {
  assert.equal(guestIdsParam([]), "0");
  assert.equal(guestIdsParam([4, 5]), "4,5");
  const many = Array.from({ length: 105 }, (_, index) => index + 1);
  assert.equal(guestIdsParam(many).split(",").length, 100);
  assert.equal(guestIdsParam(many).split(",")[0], "1");
});

test("unresolvedHiddenIds：只返回解析不出来的 id（清理失效记录不许误删收藏/已读）", () => {
  assert.deepEqual(unresolvedHiddenIds([1, 2, 3], [1, 3]), [2]);
  assert.deepEqual(unresolvedHiddenIds([1, 2], []), [1, 2]);
  assert.deepEqual(unresolvedHiddenIds([1, 2], [1, 2]), []);
});

/* ------------------------------------------------------------------ *
 * 「清理失效记录」的截断口径（PR #49 复验阻塞项）
 *
 * 服务端只认前 GUEST_IDS_MAX(=100) 个 id，`?ids=` 的第 101 条起根本没被问过。
 * 把**全量**本地记录拿去判失效，会把没问过的有效记录判成「失效」并删掉：
 * 本机 150 条全有效 → 只问 100 → 误判 50 条 → 点一次清理删 50 条有效记录。
 * 下面三条钉住「只有被问过的那一段才允许判失效」。
 * ------------------------------------------------------------------ */

test("本机 150 条、问过的 100 条全部解析成功 → 一条都不许判失效", () => {
  const local = Array.from({ length: 150 }, (_, index) => 1000 + index);
  const asked = local.slice(0, GUEST_IDS_MAX);
  assert.equal(asked.length, 100);
  const resolved = [...asked];
  assert.deepEqual(staleHiddenIds({ local, resolved }), [], "第 101 条起没被问过，不能当成失效");
});

test("真失效仍然能清：3 条本地、其中 1 条已下线 → 只返回那一条", () => {
  const local = [11, 12, 13];
  const resolved = [11, 13];
  assert.deepEqual(staleHiddenIds({ local, resolved }), [12]);
});

test("边界：本地正好 100 条、全部解析成功 → 空数组", () => {
  const local = Array.from({ length: GUEST_IDS_MAX }, (_, index) => 2000 + index);
  assert.deepEqual(staleHiddenIds({ local, resolved: [...local] }), []);
});

test("超出上限的那一段永不判失效（即使它真的解析不出来）", () => {
  const local = Array.from({ length: 150 }, (_, index) => 3000 + index);
  // 只问过前 100 条，其中 3 条已下线；后 50 条没问过 —— 无论真假都不许出现在结果里
  const resolved = local.slice(0, GUEST_IDS_MAX).filter((id) => id % 10 !== 0);
  const stale = staleHiddenIds({ local, resolved });
  assert.deepEqual(stale, local.slice(0, GUEST_IDS_MAX).filter((id) => id % 10 === 0));
  for (const id of stale) assert.ok(id < local[GUEST_IDS_MAX]!, `第 101 条起不许判失效：${id}`);
});

test("App 的「清理失效记录」必须走切片后的判定，且只认「已关闭」列表那次请求", () => {
  // 接线护栏：pruneClosed 若改回 `unresolvedHiddenIds(guest.hidden, …)`，这里会红。
  const app = readFileSync(fileURLToPath(new URL("../src/web/src/hooks/useFeedController.ts", import.meta.url)), "utf8");
  const start = app.indexOf("const pruneClosed = useCallback(");
  assert.ok(start > 0, "App.tsx 里找不到 pruneClosed —— 接线测试已失效，请同步更新本测试");
  const body = app.slice(start, app.indexOf("\n  }, [", start));
  assert.match(body, /staleHiddenIds\(\{/, "pruneClosed 必须用 staleHiddenIds（内部按 GUEST_IDS_MAX 切片），不能直接把全量 guest.hidden 拿去判失效");
  assert.doesNotMatch(body, /unresolvedHiddenIds\(\s*guest\.hidden/, "pruneClosed 不能把全量 guest.hidden 传给 unresolvedHiddenIds（第 101 条起会误判）");
  assert.match(body, /preset !== "hidden"/, "pruneClosed 必须以 preset === \"hidden\" 为门禁：探针请求只有 0–1 条，不能拿它判失效");
});
