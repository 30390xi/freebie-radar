import assert from "node:assert/strict";
import test from "node:test";
import { CATEGORY_KEYS } from "../src/shared/taxonomy.ts";
import { CATEGORY_ICONS, FALLBACK_CATEGORY_ICON, categoryIconName } from "../src/web/src/lib/categoryIcons.ts";

/**
 * 类别符号映射的**覆盖性**测试：清单不手抄，直接拿后端的 CATEGORY_KEYS 比对。
 * 以后 taxonomy 里加了分类却忘了配图标（或缺一条），这里会红，
 * 否则那条分类会静默落到兜底标签上，26 个符号里有几个「长得一样」没人发现。
 */

const icons = CATEGORY_ICONS as Record<string, string>;

test("CATEGORY_KEYS 的每一条都有专属图标（不等于兜底）", () => {
  const problems: string[] = [];
  for (const key of CATEGORY_KEYS) {
    const icon = icons[key];
    if (!icon) {
      problems.push(`${key}: 没有图标`);
      continue;
    }
    // other 就是兜底分类，允许它与兜底符号相同；其余分类必须有自己的符号。
    if (key !== "other" && icon === FALLBACK_CATEGORY_ICON) {
      problems.push(`${key}: 落到兜底 ${FALLBACK_CATEGORY_ICON}`);
    }
  }
  assert.deepEqual(problems, [], "以下分类没有专属图标：" + problems.join("；"));
});

test("映射里没有 taxonomy 之外的 key（改名/删分类后不留死条目）", () => {
  const known = new Set<string>(CATEGORY_KEYS);
  const extra = Object.keys(icons).filter((key) => !known.has(key));
  assert.deepEqual(extra, [], "CATEGORY_ICONS 里有 taxonomy 不认识的 key：" + extra.join(", "));
  assert.equal(Object.keys(icons).length, CATEGORY_KEYS.length);
});

test("图标名都是非空字符串（组件层按名字查 lucide 表）", () => {
  for (const key of CATEGORY_KEYS) {
    assert.equal(typeof icons[key], "string", `${key} 的图标不是字符串`);
    assert.ok(icons[key]!.trim().length > 0, `${key} 的图标是空串`);
  }
});

test("网盘 / 网课 / 教育这一组不能撞成同一个符号", () => {
  const group = [icons.pan, icons.course, icons.edu];
  assert.equal(new Set(group).size, 3, `pan/course/edu 撞车：${group.join(" / ")}`);
  for (const icon of group) assert.notEqual(icon, FALLBACK_CATEGORY_ICON);
});

test("category 为空 / 未收录时按 kind 兜底，最后才是兜底标签，且不抛", () => {
  assert.equal(categoryIconName("game"), icons.game);
  assert.equal(categoryIconName("  pan  "), icons.pan, "前后空格要能吃掉");
  assert.equal(categoryIconName("brand-new-category"), FALLBACK_CATEGORY_ICON);
  assert.equal(categoryIconName("brand-new-category", "opensource"), "Code");
  assert.equal(categoryIconName(null, "freebie"), "Gift");
  assert.equal(categoryIconName(null, "news"), "Newspaper");
  assert.equal(categoryIconName(""), FALLBACK_CATEGORY_ICON);
  assert.equal(categoryIconName(null), FALLBACK_CATEGORY_ICON);
  assert.equal(categoryIconName(undefined, "unknown-kind"), FALLBACK_CATEGORY_ICON);
});
