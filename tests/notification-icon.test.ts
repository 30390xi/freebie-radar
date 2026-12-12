import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { test } from "node:test";

/**
 * `scripts/check-notification-icon.mjs` 自身的验收：现有资源必须过，满版不透明图必须挂。
 *
 * 为什么必须钉住整数像素数：只断言「能跑通、能返回一个百分比」的测试挡不住解码器写错。
 * 实测把 unfilter 改成「直接返回 raw、不解 filter」，三条只比百分比的用例依然全绿 —— 因为
 * 它们只验证了格式，没验证数得对。所以这里从输出里解析出「全透明 X/Y」两个整数，断言
 * 现有资源恰好 383/576、合成图恰好 0/576 与 288/576，并断言尺寸 24×24：行距、通道数、
 * 尺寸任一处算错都会让这些整数变掉，测试就会红。
 */

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = join(ROOT, "scripts", "check-notification-icon.mjs");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 拼一个 chunk：长度 + 类型 + 数据 + CRC（CRC 覆盖类型与数据）。 */
function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "latin1"), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * 合成一张 size×size 的 8 位 RGBA PNG。alphaOf(x) 给出该列像素的 alpha，RGB 固定 255。
 * filter 传 0（None）或 1（Sub）：后者让解码器真的要做减法还原，filter 没解时数值会变。
 */
function solidRgbaPng(size: number, alphaOf: (x: number) => number, filter: 0 | 1 = 0): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // colorType RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter method（每行自己的 filter 类型在 IDAT 里）
  ihdr[12] = 0; // interlace
  const row = Buffer.alloc(1 + size * 4);
  row[0] = filter;
  for (let x = 0; x < size; x += 1) {
    const px = [255, 255, 255, alphaOf(x)];
    for (let i = 0; i < 4; i += 1) {
      const left = filter === 1 && x > 0 ? [255, 255, 255, alphaOf(x - 1)][i]! : 0;
      row[1 + x * 4 + i] = (px[i]! - left) & 0xff;
    }
  }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function runCheck(args: string[]) {
  const result = spawnSync(process.execPath, ["--no-warnings", SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: result.status, error: result.error as NodeJS.ErrnoException | undefined, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

/** 从脚本输出里解析尺寸与整数像素数：`24×24`、`全透明 383/576`、`不透明 33.5%`。 */
function parseReport(output: string) {
  const size = /(\d+)×(\d+)/.exec(output);
  const alpha = /全透明 (\d+)\/(\d+)/.exec(output);
  const percent = /不透明 (\d+(?:\.\d+)?)%/.exec(output);
  assert.ok(size, "输出里没有尺寸 X×Y：" + output);
  assert.ok(alpha, "输出里没有「全透明 X/Y」：" + output);
  assert.ok(percent, "输出里没有不透明百分比：" + output);
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    transparent: Number(alpha[1]),
    total: Number(alpha[2]),
    percent: Number(percent[1]),
  };
}

function assertPercent(actual: number, expected: number, label: string) {
  // 百分比允许 ±0.05 的容差（显示成一位小数），像素数不允许有容差。
  assert.ok(Math.abs(actual - expected) <= 0.05, `${label}：期望不透明 ${expected}%±0.05，实际 ${actual}%`);
}

test("现有通知小图标 ic_stat_radar：全透明恰好 383/576、不透明 33.5%、24×24", (t) => {
  const result = runCheck([]);
  if (result.error?.code === "EPERM") {
    t.skip("当前沙箱禁止带管道的子进程（EPERM），通知图标检查脚本端到端校验跳过");
    return;
  }
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /ic_stat_radar/);
  const report = parseReport(result.output);
  assert.equal(report.width, 24, result.output);
  assert.equal(report.height, 24, result.output);
  assert.equal(report.transparent, 383, "全透明像素数必须精确等于 383：" + result.output);
  assert.equal(report.total, 576, "像素总数必须是 24×24=576：" + result.output);
  assertPercent(report.percent, 33.5, "ic_stat_radar");
});

test("alpha 全不透明的 24×24 图被判失败：全透明 0/576、不透明 100.0%、24×24", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "radar-icon-check-"));
  try {
    const png = join(dir, "opaque-24.png");
    writeFileSync(png, solidRgbaPng(24, () => 255));
    const result = runCheck(["--png", png, "--name", "test_solid"]);
    if (result.error?.code === "EPERM") {
      t.skip("当前沙箱禁止带管道的子进程（EPERM），通知图标检查脚本端到端校验跳过");
      return;
    }
    assert.notEqual(result.status, 0, "满版不透明的图没有被判失败：" + result.output);
    assert.match(result.output, /不透明/, result.output);
    assert.match(result.output, /test_solid/);
    const report = parseReport(result.output);
    assert.equal(report.width, 24, result.output);
    assert.equal(report.height, 24, result.output);
    assert.equal(report.transparent, 0, "全不透明图的全透明像素数必须是 0：" + result.output);
    assert.equal(report.total, 576, "像素总数必须是 24×24=576（翻倍或减半说明行距/通道算错）：" + result.output);
    assertPercent(report.percent, 100, "test_solid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("半透明合成图（Sub filter）通过且像素数精确：全透明 288/576、不透明 50.0%", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "radar-icon-half-"));
  try {
    const png = join(dir, "half-24.png");
    // 左半 alpha=255、右半 alpha=0；每行用 Sub filter，解码器没解 filter 就会数错。
    writeFileSync(png, solidRgbaPng(24, (x) => (x < 12 ? 255 : 0), 1));
    const result = runCheck(["--png", png, "--name", "test_half"]);
    if (result.error?.code === "EPERM") {
      t.skip("当前沙箱禁止带管道的子进程（EPERM），通知图标检查脚本端到端校验跳过");
      return;
    }
    assert.equal(result.status, 0, result.output);
    const report = parseReport(result.output);
    assert.equal(report.width, 24, result.output);
    assert.equal(report.height, 24, result.output);
    assert.equal(report.transparent, 288, "左半不透明、右半全透明 → 全透明必须恰好 288：" + result.output);
    assert.equal(report.total, 576, result.output);
    assertPercent(report.percent, 50, "test_half");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
