import assert from "node:assert/strict";
import { test } from "node:test";

const { TitleDeduper } = await import("../src/server/enrich/dedup.ts");

const now = new Date().toISOString();
const e = (id: number, title: string) => ({
  id,
  title,
  category: "game",
  kind: "freebie",
  publishedAt: now,
});

test("多序号标题不当桥节点：第8款与第9款不被「第8款回顾与第9款预告」串成一组", () => {
  const entries = [
    e(1, "Epic 第8款回顾与第9款预告"),
    e(2, "Epic 第8款免费领取《游戏A》"),
    e(3, "Epic 第9款免费领取《星之海》"),
  ];
  const deduper = new TitleDeduper(entries, []);
  assert.notEqual(
    deduper.rootOf(entries[1]!),
    deduper.rootOf(entries[2]!),
    "第8款《游戏A》与第9款《星之海》不得被多序号新闻串成糖葫芦",
  );

  const target = [e(1, "E宝第9款开箱：年度佳作《星之海》0元领"), e(2, "epic连送游戏第九款")];
  const d2 = new TitleDeduper(target, []);
  assert.equal(d2.rootOf(target[0]!), d2.rootOf(target[1]!), "E宝第9款 与 第九款 仍应合并");
});

test("跨作品《》不同不桥接期数，子串关系仍桥接", () => {
  const conflict = [e(1, "Epic 第1款免费领取《游戏Alpha》"), e(2, "Epic 第1款免费送《游戏Beta》")];
  const d1 = new TitleDeduper(conflict, []);
  assert.notEqual(
    d1.rootOf(conflict[0]!),
    d1.rootOf(conflict[1]!),
    "同序号但《》作品名不同，不得桥接",
  );

  const substring = [e(1, "《星之海》Epic 第9款"), e(2, "Epic 第9款《星之海：日落版》免费领")];
  const d2 = new TitleDeduper(substring, []);
  assert.equal(
    d2.rootOf(substring[0]!),
    d2.rootOf(substring[1]!),
    "《星之海》与《星之海：日落版》互为子串应视为同一作品",
  );

  const period = [e(1, "Epic 周报第1期：《游戏A》"), e(2, "Epic 第1款：《游戏B》")];
  const d3 = new TitleDeduper(period, []);
  assert.notEqual(d3.rootOf(period[0]!), d3.rootOf(period[1]!), "第 N 期是栏目名，不再与第 N 款桥接");
});
