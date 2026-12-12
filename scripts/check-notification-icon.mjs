#!/usr/bin/env node
/**
 * 通知小图标的 alpha 检查：`setSmallIcon` 指向的那张图，mdpi 档不透明像素占比必须 < 60%。
 *
 * 为什么需要这条检查：通知栏对 smallIcon 只取 alpha 当剪影，颜色全部丢弃。一张满版底板
 * 的图（比如直接指向启动图标）在通知里就是一个实心方块 —— 它不报错、不影响构建、
 * flutter test 也全绿，只有真机弹一条通知才看得出来。这里把它变成一条能失败的 CI 步骤。
 *
 * 做法（只用 node 内置模块，不引依赖）：
 *   1. 解析 PNG：IHDR 取尺寸/colorType/bitDepth，IDAT 拼接后 inflate，按规范解 filter；
 *   2. 没传参时扫 PushService.kt 的 `setSmallIcon(R.drawable.X)` 拿到资源名；
 *   3. 统计 `res/drawable-mdpi/X.png` 的 alpha，不透明占比 ≥ 60% 就失败。
 *
 * 用法：
 *   node --no-warnings scripts/check-notification-icon.mjs
 *   node --no-warnings scripts/check-notification-icon.mjs --png <图片路径> --name <资源名>
 *
 * 不读环境变量、不联网、可重复运行；退出码 0 = 通过，1 = 不通过或无法检查。
 */
import { inflateSync } from "node:zlib";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath 而不是 URL.pathname：检出路径含空格时 pathname 会给出 %20，路径就失效了
// （Windows 用户目录带空格很常见），fileURLToPath 才还原成真实路径。
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RES_DIR = join(ROOT, "app", "android", "app", "src", "main", "res");
const KOTLIN_DIR = join(ROOT, "app", "android", "app", "src", "main", "kotlin");

// 阈值 60% 的来源：docs/android-assets.md 里那条判据
// （启动图标实测 80.5% / 78.3%，拿它当上限等于不设门槛；通知剪影只剩笔画，本例 33.5%。
//  60% 给足余量，又能把「底板 + 字形」这类整块图挡在外面。）
const OPAQUE_LIMIT = 60;

function die(message) {
  console.error(message);
  process.exit(1);
}

/** 按 PNG 规范解 5 种 filter（0–4），返回去掉 filter 字节后的原始像素行。 */
function unfilter(raw, width, height, channels) {
  const rowBytes = width * channels;
  const stride = rowBytes + 1;
  if (raw.length < stride * height) die(`PNG 数据不足：期望至少 ${stride * height} 字节，实际 ${raw.length} 字节`);
  const out = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const type = raw[y * stride];
    const src = y * stride + 1;
    const dst = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const a = x >= channels ? out[dst + x - channels] : 0;
      const b = y > 0 ? out[dst - rowBytes + x] : 0;
      const c = x >= channels && y > 0 ? out[dst - rowBytes + x - channels] : 0;
      const v = raw[src + x];
      let value;
      if (type === 0) value = v;
      else if (type === 1) value = v + a;
      else if (type === 2) value = v + b;
      else if (type === 3) value = v + ((a + b) >> 1);
      else if (type === 4) value = v + paeth(a, b, c);
      else die(`PNG 第 ${y} 行的 filter 类型是 ${type}，只支持 0–4`);
      out[dst + x] = value & 0xff;
    }
  }
  return out;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 解析 PNG 并返回 { width, height, transparent, total }。只支持带 alpha 的 8 位 PNG。 */
function readAlpha(path) {
  const buf = readFileSync(path);
  if (buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") die(`不是 PNG 文件：${path}`);
  let header = null;
  const idat = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const length = buf.readUInt32BE(off);
    const type = buf.toString("latin1", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + length);
    if (type === "IHDR") {
      header = {
        width: buf.readUInt32BE(off + 8),
        height: buf.readUInt32BE(off + 12),
        bitDepth: buf[off + 16],
        colorType: buf[off + 17],
        interlace: buf[off + 20],
      };
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + length;
  }
  if (!header) die(`PNG 缺 IHDR：${path}`);
  // colorType 6 = RGBA，4 = 灰度 + alpha。其余（3 调色板、2 RGB、0 灰度）没有 alpha 通道可用。
  const channels = header.colorType === 6 ? 4 : header.colorType === 4 ? 2 : 0;
  if (!channels || header.bitDepth !== 8) {
    die(`本脚本只支持带 alpha 的 PNG（colorType 4 / 6，8 位色深）：${path} 实际是 colorType ${header.colorType} / bitDepth ${header.bitDepth}`);
  }
  if (header.interlace !== 0) die(`不支持隔行扫描（interlace=1）的 PNG：${path}`);
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = unfilter(raw, header.width, header.height, channels);
  const alphaOffset = channels - 1;
  let transparent = 0;
  for (let i = alphaOffset; i < pixels.length; i += channels) {
    if (pixels[i] === 0) transparent += 1;
  }
  return { width: header.width, height: header.height, transparent, total: header.width * header.height };
}

/** 在 kotlin 源码树里找 PushService.kt。 */
function findPushService(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return "";
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      const hit = findPushService(full);
      if (hit) return hit;
    } else if (entry === "PushService.kt") {
      return full;
    }
  }
  return "";
}

/** 抓 `setSmallIcon(R.drawable.X)` 里的资源名。`android.R.drawable.*` 这种系统图标不会命中。 */
function readSmallIconName() {
  const file = findPushService(KOTLIN_DIR);
  if (!file) die(`找不到 PushService.kt（在 ${KOTLIN_DIR} 下），无法确定通知小图标用的是哪个资源`);
  const source = readFileSync(file, "utf8");
  const match = /setSmallIcon\(R\.drawable\.([a-z0-9_]+)\)/.exec(source);
  if (!match) die(`${file} 里没有 setSmallIcon(R.drawable.<name>)，无法确定通知小图标用的是哪个资源`);
  return match[1];
}

const argv = process.argv.slice(2);
let pngArg = "";
let nameArg = "";
for (let i = 0; i < argv.length; i += 1) {
  const raw = argv[i];
  const eq = raw.indexOf("=");
  const key = eq > 0 ? raw.slice(0, eq) : raw;
  const inline = eq > 0 ? raw.slice(eq + 1) : undefined;
  if (key === "--png") pngArg = inline ?? argv[(i += 1)] ?? "";
  else if (key === "--name") nameArg = inline ?? argv[(i += 1)] ?? "";
  else die(`未知参数：${raw}。用法：--png <图片路径> --name <资源名>`);
}

const pngPath = pngArg ? resolve(pngArg) : "";
const iconName = nameArg || (pngPath ? basename(pngPath, ".png") : readSmallIconName());
const target = pngPath || join(RES_DIR, "drawable-mdpi", iconName + ".png");

let stats;
try {
  stats = readAlpha(target);
} catch (error) {
  die(`读不到 ${target}：${error instanceof Error ? error.message : String(error)}`);
}

const opaquePct = ((stats.total - stats.transparent) / stats.total) * 100;
const measured = `${iconName}: ${stats.width}×${stats.height}，不透明 ${opaquePct.toFixed(1)}%（全透明 ${stats.transparent}/${stats.total}）`;

if (opaquePct >= OPAQUE_LIMIT) {
  console.error(`${measured} ≥ 阈值 ${OPAQUE_LIMIT}% ✗`);
  console.error("通知小图标只取 alpha，不透明占比过高会在通知栏变成实心方块；给 setSmallIcon 换一张只有笔画不透明的 ic_stat_* 图。");
  console.error("判据与阈值来源见 docs/android-assets.md「三条规则」第 2 条。");
  process.exit(1);
}

console.log(`${iconName}: 不透明 ${opaquePct.toFixed(1)}% < ${OPAQUE_LIMIT}% ✓（${stats.width}×${stats.height}，全透明 ${stats.transparent}/${stats.total}）`);
