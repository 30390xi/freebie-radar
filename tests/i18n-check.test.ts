import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { t } from "../src/web/src/lib/i18n.ts";

/**
 * scripts/i18n-check.mjs 的判据测试。
 *
 * 脚本不在 tsconfig 的 include 里，静态 import 会被 tsc 当成「缺类型声明」而报错，
 * 所以用动态 import 拿模块；脚本自己用 `process.argv[1] === fileURLToPath(import.meta.url)`
 * 守卫 main()，被 import 时只导出函数、不跑全量检查。
 */
type Candidates = { mustHit: string[]; bareValues: string[]; exempt: Exempt[] };
type Exempt = { value: string; line: number; hint: string };
type Checker = {
  parseDictKeys: (source: string) => Set<string>;
  loadDictKeys: () => Set<string>;
  collectCandidates: (file: string) => Candidates;
  isCovered: (value: string, keys: Set<string>) => boolean;
  approxMatches: (value: string, keys: Set<string>) => string[];
};

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const check = (await import(new URL("../scripts/i18n-check.mjs", import.meta.url).href)) as unknown as Checker;

test("前缀不算覆盖：长文案 key 不能把短文案照过", () => {
  const keys = check.parseDictKeys('"App 通知（无外部通道）": "App push (no external channel)",');
  assert.equal(check.isCovered("App 通知（无外部通道）", keys), true);
  // 当年 includes 兜底正是把这条放过：缺 "App 通知" 被更长的 key 命中
  assert.equal(check.isCovered("App 通知", keys), false);
});

test("首尾空格不算差异：源码切片与词典 key 两边都 trim", () => {
  const keys = check.parseDictKeys('" 条，判定 ": " items, judged ",');
  assert.equal(check.isCovered(" 条，判定 ", keys), true);
  assert.equal(check.isCovered("条，判定", keys), true);
  assert.equal(check.isCovered("条，判", keys), false);
});

test("占位符名字不同不算覆盖，只作为近似命中报告", () => {
  const keys = check.parseDictKeys('"形态：{list}": "Type: {list}",');
  // 运行时 t() 是 EN[zh] 精确查表，名字不同就回落中文，所以这条必须算缺
  assert.equal(check.isCovered("形态：{v}", keys), false);
  assert.deepEqual(check.approxMatches("形态：{v}", keys), ["形态：{list}"]);
  // 精确命中时不报近似；后缀不同则连近似都不是
  assert.deepEqual(check.approxMatches("形态：{list}", keys), []);
  assert.deepEqual(check.approxMatches("形态：{v} ×", keys), []);
});

test("没标记的裸字面量必须进必须命中", () => {
  const dir = mkdtempSync(join(tmpdir(), "i18n-check-"));
  const file = join(dir, "probe.tsx");
  writeFileSync(file, ['const LABEL = "保存失败";', "export default LABEL;", ""].join("\n"));
  const { mustHit, exempt } = check.collectCandidates(file);
  assert.ok(mustHit.includes("保存失败"), "裸字面量默认必须命中（否则界面文案能藏进数据表）");
  assert.equal(exempt.length, 0);
});

// 豁免必须是「同一行」的硬边界：以后有人把标记往上挪一行，机制就悄悄松了。
// 和前缀不算覆盖是同一类断言 —— 证明边界是硬的，不是靠约定。
test("// i18n-ignore 只在同一行生效，跨行不算", () => {
  const dir = mkdtempSync(join(tmpdir(), "i18n-check-"));
  const sameLine = join(dir, "same.tsx");
  writeFileSync(sameLine, ['const A = "账号已锁定"; // i18n-ignore', ""].join("\n"));
  const a = check.collectCandidates(sameLine);
  assert.equal(a.mustHit.includes("账号已锁定"), false);
  assert.deepEqual(a.exempt.map((e) => e.value), ["账号已锁定"]);

  const block = join(dir, "block.tsx");
  writeFileSync(block, ['const B = "保留策略已保存"; /* i18n-ignore */', ""].join("\n"));
  assert.deepEqual(check.collectCandidates(block).exempt.map((e) => e.value), ["保留策略已保存"]);

  const nextLine = join(dir, "next-line.tsx");
  writeFileSync(nextLine, ["// i18n-ignore", 'const C = "清理完成";', ""].join("\n"));
  const c = check.collectCandidates(nextLine);
  assert.equal(c.exempt.length, 0, "标记在上一行不算豁免");
  assert.ok(c.mustHit.includes("清理完成"), "跨行标记不生效，该字面量仍然算未覆盖");
});

test("词典里的注释掉的词条不算覆盖", () => {
  assert.deepEqual([...check.parseDictKeys('// "密码": "Password",\n"确定": "OK",')], ["确定"]);
  assert.deepEqual([...check.parseDictKeys('/* "密码": "Password", */\n"确定": "OK",')], ["确定"]);
  // stripComments 不能误伤 https:// 这种带空格的词条
  const urlKey = "https://你的公开推送服务/webhook";
  assert.ok(check.parseDictKeys(`"${urlKey}": "https://example.com/webhook",`).has(urlKey));
});

test("端到端：脚本进程 exit 0，并打出必须命中 / 已豁免两行", () => {
  const res = spawnSync(process.execPath, ["--no-warnings", "scripts/i18n-check.mjs", "--quiet"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /必须命中：\d+ 条，未覆盖 0 条/);
  assert.match(res.stdout, /已豁免（\/\/ i18n-ignore）：\d+ 条/);
});

// 包 t() 是零风险的证据：t() 在中文下走 interpolate(zh, params)，直接返回原文
// （src/web/src/lib/i18n.ts:121-122 的 `if (lang === "zh") return interpolate(zh, params);`）。
// 所以「保留策略已保存」包之前渲染的是这句，包之后渲染的还是这句，一个字符都不变。
test("t() 查不到英文时回落中文，中文界面不变", () => {
  assert.equal(t("保存失败"), "保存失败");
  assert.equal(t("保留策略已保存"), "保留策略已保存");
  assert.equal(t("还没进词典的文案"), "还没进词典的文案");
});
