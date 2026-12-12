#!/usr/bin/env node
/**
 * i18n 覆盖率检查：找出前端源码里「还没进英文词典」的中文文案。
 *
 * 词条的 key 就是中文原文，所以「有没有被 t() 包」和「词典里有没有这条」可以一起查出来。
 *
 * 判定（AST 分类，不猜）：
 *  - 必须命中：t()/tr() 的字符串参数、JSX 文本节点，以及**其余裸字符串字面量**。未命中 = 漏词，退出码 1。
 *    裸字面量默认也必须命中，因为界面文案经常就是这么写的：`onNotify?.("保存失败")`、
 *    `{ NoReq: "免登录" }` 这类映射表直接渲染到卡片上。默认放过它们，等于给「把文案藏进数据表」留后门。
 *  - 已豁免：只有**该字面量所在行**含 `// i18n-ignore`（同行的块注释 i18n-ignore 也认）才移出判定，
 *    并逐条打印。不写跨行豁免，免得一个标记放过一整段。豁免清单是这份检查唯一的人审入口。
 *
 * 关于 `{{query}}`：它是普通字符串里的双花括号字面量（ExternalProvidersPanel.tsx:463/468 的 t() 参数），
 * 不是模板语法，别当提取假象处理。
 *
 * 为什么两边都要 trim：
 *   源码把长句切成多个 t(" … ") 片段，所以词典 key 带首尾空格（en/ai.ts: [" 待审": " pending"]、
 *   [" · 已处理 ": " · processed "], [" 条，判定 ": " items, judged "]），而候选文本天生会被 trim。
 *   于是 keys.has("条，判定") 永远 false。当年为此加过 `k.includes(c.value)` 兜底，那个兜底把真缺的
 *   也一起放过了：缺 "App 通知" 时被 "App 通知（无外部通道）" 的 includes 照过（假阴性）。
 *   现在改成「两边 trim + 精确相等」，前缀不再算覆盖。别再删掉这里的 trim()。
 *
 * `{}` 归一（占位符名字抹平）只用于「近似命中」报告，**不参与判定**：
 *   运行时 t() 就是 `EN[zh]` 精确查表（src/web/src/lib/i18n.ts:121），查不到回落中文。
 *   所以 "形态：{v}"（源码）与词典里的 "形态：{list}" 是两条不同的 key，归一把它们抹平就是把
 *   「英文界面会显示中文」判成覆盖（假通过）。报告项只说「词典里有同句但占位符名字不同」，
 *   判定照旧要求逐字命中。只归一不 trim 也救不回碎片——碎片在词典里本来就是带空格的合法 key。
 *
 * 词典一侧先去注释再抽 key：注释掉的词条不该算覆盖（有人临时注释一条排查，检查照绿，界面照旧中文）。
 *
 * 用法：
 *   node --no-warnings scripts/i18n-check.mjs             # 全量报告
 *   node --no-warnings scripts/i18n-check.mjs --file=components/OpsPanel.tsx
 *   node --no-warnings scripts/i18n-check.mjs --quiet     # 只打两行汇总
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const SRC = join(ROOT, "src", "web", "src");
const DICT_DIR = join(SRC, "lib", "i18n", "en");

const HAN = /[\u4e00-\u9fa5]/;

/** 只有中文、没有占位符以外的语法含义；太短的多半是单位或标点，单独统计。 */
function looksLikeCopy(s) {
  const text = s.trim();
  if (!HAN.test(text)) return false;
  if (text.length > 400) return false;
  // 纯符号/数字混排（如「，」「·」）不算文案
  if (!/[\u4e00-\u9fa5]{2,}/.test(text)) return false;
  return true;
}

/** 去掉注释，避免注释掉的词条仍被算成已覆盖（`https://` 里的 // 不算注释）。 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
}

/**
 * 从一份词典源码里抠出 key（双引号/单引号 key 与裸标识符 key 两种写法都认），两边 trim。
 * 纯函数：测试直接喂字符串，读文件交给 loadDictKeys()。
 */
export function parseDictKeys(source) {
  const src = stripComments(source);
  const keys = new Set();
  for (const m of src.matchAll(/(?:^|[\s{])(?:"((?:[^"\\]|\\.)+)"|'((?:[^'\\]|\\.)+)')?\s*([^\s:"',(){}]+)?\s*:\s*"/gm)) {
    const key = m[1] ?? m[2] ?? m[3];
    if (key && HAN.test(key)) keys.add(key.replace(/\\"/g, '"').trim());
  }
  return keys;
}

export function loadDictKeys() {
  const keys = new Set();
  for (const file of readdirSync(DICT_DIR).filter((f) => f.endsWith(".ts"))) {
    for (const key of parseDictKeys(readFileSync(join(DICT_DIR, file), "utf8"))) keys.add(key);
  }
  return keys;
}

/** 把 `{...}` 占位符抹成 `{}`，只用于「近似命中」报告，不参与判定。 */
function normalizePlaceholders(value) {
  return String(value).trim().replace(/\{[^}]*\}/g, "{}");
}

/** 覆盖判定：两边 trim 后精确相等，不做前缀/子串/大小写折衷。 */
export function isCovered(value, keys) {
  return keys.has(String(value).trim());
}

/**
 * 近似命中：词典里有同句但占位符名字不同（`形态：{v}` vs `形态：{list}`）。
 * 运行时 t() 是 `EN[zh]` 精确查表（src/web/src/lib/i18n.ts:121），名字不同就查不到、回落中文，
 * 所以这类**算未覆盖**（参与 fail），这里只是把它们单独点名，免得只看到「缺」不知道缺在哪。
 */
export function approxMatches(value, keys) {
  const v = String(value).trim();
  const normalized = normalizePlaceholders(v);
  if (!normalized.includes("{}")) return [];
  return [...keys].filter((k) => k !== v && normalizePlaceholders(k) === normalized);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "i18n") continue;
      walk(p, out);
    } else if (/\.(tsx?|jsx?)$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

function isTranslateCallee(node) {
  if (ts.isIdentifier(node)) return node.text === "t" || node.text === "tr";
  // obj.t("…") 也算（前端没有这种写法，但别让重构后静默漏掉）
  if (ts.isPropertyAccessExpression(node)) return node.name.text === "t" || node.name.text === "tr";
  return false;
}

/** t()/tr() 第一个参数的文案文本；不是静态字符串就返回 null。 */
function translateArgText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  // 带 ${} 的模板拼不出词典 key，原样拿源码文本，让它显式红出来
  if (ts.isTemplateExpression(node)) return node.getText();
  return null;
}

/**
 * 收集一个文件里的中文候选。
 * 返回 { mustHit, exempt }：
 *   mustHit = t()/tr() 参数 + JSX 文本 + 其余裸字面量（默认必须命中）
 *   exempt  = 所在行标了 // i18n-ignore 的裸字面量（逐条打印，供人审）
 */
export function collectCandidates(file) {
  const src = readFileSync(file, "utf8");
  const lines = src.split(/\r?\n/);
  const kind = /\.(tsx|jsx)$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
  const mustHit = [];
  const bareValues = [];
  const exempt = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const push = (into, text) => {
    const value = String(text).trim();
    if (looksLikeCopy(value)) into.push(value);
  };
  /** 豁免条目的上下文提示（`keywords 数组里的「黑五」`），人审时一眼能判断该不该留豁免。 */
  const contextOf = (node) => {
    const parent = node.parent;
    if (parent && ts.isArrayLiteralExpression(parent)) {
      const owner = parent.parent;
      return owner && ts.isPropertyAssignment(owner) ? `${owner.name.getText(sf)} 数组` : "数组";
    }
    if (parent && ts.isPropertyAssignment(parent)) return parent.name.getText(sf);
    if (parent && ts.isVariableDeclaration(parent)) return parent.name.getText(sf);
    return "";
  };
  /** 裸字面量：所在行有 i18n-ignore 才豁免，否则一律算必须命中（不写跨行豁免）。 */
  const bare = (node, text) => {
    const value = String(text).trim();
    if (!looksLikeCopy(value)) return;
    const line = lineOf(node);
    if (/i18n-ignore/.test(lines[line - 1] ?? "")) exempt.push({ value, line, hint: contextOf(node) });
    else {
      bareValues.push({ value, line });
      mustHit.push(value);
    }
  };

  const visit = (node) => {
    if (ts.isCallExpression(node) && isTranslateCallee(node.expression)) {
      const first = node.arguments[0];
      if (first) {
        const text = translateArgText(first);
        if (text !== null) push(mustHit, text);
        // 第一个参数已按 t() 处理，不再当作裸字面量；其余参数照常遍历（里面可能还有 t()）
        for (const arg of node.arguments.slice(1)) visit(arg);
        return;
      }
    }
    if (ts.isJsxText(node)) {
      push(mustHit, node.text);
      return;
    }
    // 模板字符串：文字片段同样是文案候选；内插表达式继续遍历，里面裹着的 t() 照常算
    if (ts.isTemplateExpression(node)) {
      bare(node, node.head.text);
      for (const span of node.templateSpans) {
        bare(node, span.literal.text);
        visit(span.expression);
      }
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      bare(node, node.text);
      return;
    }
    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sf, visit);
  return { mustHit, bareValues, exempt };
}

function main() {
  const args = new Map(
    process.argv.slice(2).map((a) => {
      const [k, ...rest] = a.replace(/^--/, "").split("=");
      return [k, rest.join("=")];
    }),
  );
  const only = args.get("file");
  const quiet = args.has("quiet");

  const keys = loadDictKeys();
  const files = walk(SRC).filter((f) => (only ? relative(SRC, f).split(sep).join("/").includes(only) : true));

  let total = 0;
  let covered = 0;
  const missingByFile = new Map();
  const exempt = [];
  const bareCoveredByFile = new Map();
  const approx = [];

  for (const file of files) {
    const seen = new Set();
    const { mustHit, bareValues, exempt: exempted } = collectCandidates(file);
    for (const item of exempted) exempt.push({ ...item, file });
    // 裸写但词典里已有：检查按 key 判定，会判「覆盖」，可运行时没包 t() 就是中文。
    // 这条单独报出来，别让「写了词条却没调用」继续隐形。
    const bareSeen = new Set();
    for (const { value, line } of bareValues) {
      if (bareSeen.has(value) || !isCovered(value, keys)) continue;
      bareSeen.add(value);
      if (!bareCoveredByFile.has(file)) bareCoveredByFile.set(file, []);
      bareCoveredByFile.get(file).push({ value, line });
    }
    for (const value of mustHit) {
      if (seen.has(value)) continue;
      seen.add(value);
      total += 1;
      if (isCovered(value, keys)) {
        covered += 1;
      } else {
        if (!missingByFile.has(file)) missingByFile.set(file, []);
        missingByFile.get(file).push(value);
        const near = approxMatches(value, keys);
        if (near.length) approx.push({ value, near });
      }
    }
  }

  const missingTotal = total - covered;
  const pct = total === 0 ? 100 : Math.round((covered / total) * 1000) / 10;

  if (!quiet) {
    for (const [file, list] of [...missingByFile].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`\n${relative(ROOT, file).split(sep).join("/")}  —— 待翻译 ${list.length} 条`);
      for (const value of list) console.log(`  · ${value}`);
    }
  }

  console.log(`\n必须命中：${total} 条，未覆盖 ${missingTotal} 条（覆盖率 ${pct}%）`);
  // 豁免清单每次运行都打：它是这份检查唯一的人审入口，只在失败时打等于没有
  console.log(`已豁免（// i18n-ignore）：${exempt.length} 条`);
  if (!quiet) {
    for (const item of exempt.slice(0, 20)) {
      const where = `${relative(SRC, item.file).split(sep).join("/")}:${item.line}`;
      // 多行示例压成一行显示，免得审计清单被一段 JSON 撑开
      const flat = item.value.replace(/\s+/g, " ");
      const shown = flat.length > 80 ? flat.slice(0, 80) + "…" : flat;
      console.log(`  · ${where}  ${item.hint ? item.hint + "里的" : ""}「${shown}」`);
    }
    if (exempt.length > 20) console.log(`  …（共 ${exempt.length} 条，只列前 20 条）`);
  }
  // 「裸写但词典里有」是提示位，不进 fail，也不给白名单——白名单等于第二个豁免清单，
  // 豁免只留 // i18n-ignore 一个口子。目前稳定是 13 条（13 个不同值），全部来自
  // inheritedFilterLabels / feedPolicyLabels（src/web/src/lib/feedQuery.ts）：
  // 这两个函数按契约返回**中文标签**，由消费方 t() 翻译（App.tsx:1764/1813/1833 的三处 option 文案、
  // ChannelsPanel.tsx:44 的 policyLine）。所以这 13 条预期长期存在，不要为它们加 t()（会变成 t(t(x))
  // 双重翻译，且函数会返回语言相关字符串，将来谁写 labels.kind === "真福利" 在英文下会静默失效）。
  const bareCovered = [...bareCoveredByFile].flatMap(([file, list]) => list.map((item) => ({ file, ...item })));
  console.log(`裸写但词典里有（预期：消费方 t() 的标签函数）：${bareCovered.length} 条`);
  if (!quiet) {
    for (const { file, value, line } of bareCovered.slice(0, 60)) console.log(`  · ${relative(SRC, file).split(sep).join("/")}:${line}  「${value}」`);
    if (bareCovered.length > 60) console.log(`  …（共 ${bareCovered.length} 条，只列前 60 条）`);
  }
  // 近似命中：只是解释「为什么明明写了同句还报缺」，本身仍算未覆盖（运行时精确查表）
  console.log(`近似命中（占位符名不同，运行时会回落中文）：${approx.length} 条`);
  if (!quiet) {
    for (const { value, near } of approx.slice(0, 10)) console.log(`  · ${value}   （词典里有 ${near.join(" / ")}）`);
  }
  process.exitCode = missingTotal === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
