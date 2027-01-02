import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * 账号密码登录的密码学与失败限流（issue #30 PR-B）。
 *
 * 不新增依赖：node:crypto 的 scrypt 就是内存硬的口令哈希，参数按 OWASP 的下限取
 * N=2^14 / r=8 / p=1（16 MiB 内存）。再高（2^15 起 32 MiB）在 512 MB 的 VPS 上
 * 几次并发就能把进程顶到上限，而这个站点是单机自托管，登录频率极低。
 *
 * 存储格式 `scrypt$N$r$p$salt$hash`（salt/hash 为 base64url），参数跟着哈希一起存，
 * 以后调参不需要迁移老密码：老哈希仍按自己的参数校验。
 */

const PARAMS = { N: 16_384, r: 8, p: 1, keylen: 64 } as const;
/** scrypt 默认 maxmem 是 32 MiB，N=2^14/r=8 需要 128*N*r ≈ 16 MiB，留余量 */
const MAXMEM = 64 * 1024 * 1024;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const PASSWORD_MAX_FAILURES = 10;
export const PASSWORD_WINDOW_MS = 5 * 60_000;
export const PASSWORD_LOCK_MS = 5 * 60_000;
const INITIAL_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** 生成嚴格定長且必通過 validatePassword 的一次性初始密碼（拒絕截斷變短風險）。 */
export function generateInitialPassword(length = 12): string {
  const len = Math.max(PASSWORD_MIN, Math.min(PASSWORD_MAX, Math.round(length)));
  const bytes = randomBytes(len * 2);
  let out = "";
  for (let i = 0; i < bytes.length && out.length < len; i += 1) {
    // rejection sampling 避開 modulo 偏差（256 % 57 = 28 -> 上界 228）
    const limit = Math.floor(256 / INITIAL_PASSWORD_ALPHABET.length) * INITIAL_PASSWORD_ALPHABET.length;
    if (bytes[i]! < limit) out += INITIAL_PASSWORD_ALPHABET[bytes[i]! % INITIAL_PASSWORD_ALPHABET.length];
  }
  while (out.length < len) {
    const b = randomBytes(1)[0]!;
    out += INITIAL_PASSWORD_ALPHABET[b % INITIAL_PASSWORD_ALPHABET.length];
  }
  return out;
}

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** 8~128 字符；返回 null 表示通过 */
export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length === 0) return "请输入密码";
  if (password.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
  if (password.length > PASSWORD_MAX) return `密码最多 ${PASSWORD_MAX} 位`;
  return null;
}

/** 本地账号用户名：3~32 位 ASCII，避免同形字与前后空格带来的「看起来一样但登录不了」 */
export function validateLocalUsername(username: unknown): string | null {
  if (typeof username !== "string" || !username.trim()) return "请输入用户名";
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username.trim())) return "用户名只能用 3~32 位字母、数字、下划线、点或短横线";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, PARAMS.keylen, { ...PARAMS, maxmem: MAXMEM });
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

type ParsedHash = { N: number; r: number; p: number; salt: Buffer; hash: Buffer };

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return null;
  if (N < 1024 || N > 1_048_576 || r < 1 || r > 32 || p < 1 || p > 16) return null;
  // scrypt itself rejects a non-power-of-two N, and parameters whose memory
  // (about 128 * r * (N + p) bytes) exceeds the maxmem the verifier passes.
  // Both shapes are inside the ranges above, so without these checks a
  // corrupted or imported stored hash makes verifyPassword throw instead of
  // returning false as documented.
  if ((N & (N - 1)) !== 0) return null;
  if (128 * r * (N + p) > MAXMEM) return null;
  try {
    const salt = Buffer.from(parts[4]!, "base64url");
    const hash = Buffer.from(parts[5]!, "base64url");
    // 空 salt / 空哈希会让 keylen=0 的 scrypt 直接返回空 buffer，timingSafeEqual 又会判成相等——
    // 「scrypt$16384$8$1$$」这种坏数据必须当成格式非法，否则它就是一个万能密码
    if (salt.length < 8 || hash.length < 16) return null;
    return { N, r, p, salt, hash };
  } catch {
    return null;
  }
}

/** 恒定时间比较；格式不认识或长度不符都返回 false，不抛错（坏数据不该把登录接口打成 500） */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  let computed: Buffer;
  try {
    computed = await scrypt(password, parsed.salt, parsed.hash.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: MAXMEM,
    });
  } catch {
    // Any other scrypt rejection of stored parameters is still bad data,
    // not a server error: same false as an unrecognised format.
    return false;
  }
  if (computed.length !== parsed.hash.length) return false;
  return timingSafeEqual(computed, parsed.hash);
}

/**
 * 账号不存在时也要走一遍真实的 scrypt：否则「响应快 = 这个用户名没注册」就是免费的
 * 用户名枚举接口。哈希只算一次并缓存（它的内容无所谓，走的是同一条计算路径）。
 */
let dummyHash: Promise<string> | null = null;

export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword(randomBytes(16).toString("base64url"));
  await verifyPassword(password, await dummyHash);
}

/* ------------------------------------------------------------------ *
 * 失败限流：内存计数，同账号或同 IP 5 分钟内 10 次失败即锁 5 分钟
 * ------------------------------------------------------------------ */

type FailureEntry = { failures: number; windowStartedAt: number; lockedUntil: number };

const failures = new Map<string, FailureEntry>();

/** 还需要等多少秒；0 表示没锁 */
export function passwordLockRemaining(keys: readonly string[], now = Date.now()): number {
  let longest = 0;
  for (const key of keys) {
    const entry = failures.get(key);
    if (!entry) continue;
    if (entry.lockedUntil > now) longest = Math.max(longest, Math.ceil((entry.lockedUntil - now) / 1000));
  }
  return longest;
}

const MAX_FAILURE_ENTRIES = 5000;
/** 满表 fail-closed 时告知客户端的等待秒数（本次失败未计入） */
const OVERFLOW_WAIT_SECONDS = Math.ceil(PASSWORD_LOCK_MS / 1000);

/**
 * 为新 key 腾一个槽位：只清过期且未锁定的条目，绝不动活跃条目
 * （尤其 failures>=2 的未锁定条目——淘汰它们等于把临近锁定的账号计数洗掉）。
 * @returns true 可建档；false 表示满表且无过期条目可清，调用方必须 fail closed。
 */
function ensureRoomForNewEntry(now: number): boolean {
  if (failures.size < MAX_FAILURE_ENTRIES) return true;
  for (const [k, entry] of failures) {
    if (entry.lockedUntil <= now && now - entry.windowStartedAt >= PASSWORD_WINDOW_MS) {
      failures.delete(k);
    }
  }
  return failures.size < MAX_FAILURE_ENTRIES;
}

/**
 * 满表预检：必须在密码校验之前调用，真正阻断猜测。
 *
 * 只统计「本次请求需要新建的 key」——已有条目（包括临近锁定的）绝不动。全有或全无：
 * 按本次请求所有要新建的 key 总数算槽位，4999 条 + [account, ip] 双新 key（只差 1 槽）
 * 也必须整次 fail closed，不做半记账。
 * @returns 0 可继续；>0 需要等待的秒数（调用方应直接 429，不再算 scrypt、不建档）。
 */
export function passwordFailureRoom(keys: readonly string[], now = Date.now()): number {
  let needNew = 0;
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = failures.get(key);
    if (!entry || (entry.lockedUntil <= now && now - entry.windowStartedAt >= PASSWORD_WINDOW_MS)) {
      needNew += 1;
    }
  }
  // 已有条目不动；needNew=0 的正常路径不额外全扫表
  if (needNew === 0 || failures.size + needNew <= MAX_FAILURE_ENTRIES) return 0;
  // 满表：先清过期且未锁定的条目（与 ensureRoomForNewEntry 完全同条件）
  for (const [k, entry] of failures) {
    if (entry.lockedUntil <= now && now - entry.windowStartedAt >= PASSWORD_WINDOW_MS) {
      failures.delete(k);
    }
  }
  return failures.size + needNew > MAX_FAILURE_ENTRIES ? OVERFLOW_WAIT_SECONDS : 0;
}

/**
 * 记录一次失败。
 * @returns 0 表示所有 key 都已计入；>0 表示满表 fail-closed、本次失败未计入，
 *         值为客户端应等待的秒数（调用方据此返回 429 + Retry-After，而不是静默丢弃）。
 */
export function registerPasswordFailure(keys: readonly string[], now = Date.now()): number {
  let overflow = 0;
  for (const key of keys) {
    const entry = failures.get(key);
    if (!entry || (entry.lockedUntil <= now && now - entry.windowStartedAt >= PASSWORD_WINDOW_MS)) {
      // 新条目（或过期重建）：先确保有空位；没有就 fail closed，绝不「建档后被同一次 prune 淘汰」
      if (!ensureRoomForNewEntry(now)) {
        overflow = Math.max(overflow, OVERFLOW_WAIT_SECONDS);
        continue;
      }
      failures.set(key, { failures: 1, windowStartedAt: now, lockedUntil: 0 });
      continue;
    }
    entry.failures += 1;
    if (entry.failures >= PASSWORD_MAX_FAILURES) {
      entry.lockedUntil = now + PASSWORD_LOCK_MS;
      entry.failures = 0;
      entry.windowStartedAt = now;
    }
  }
  return overflow;
}

/** 测试用：当前条目数，用于断言硬上限 */
export function passwordFailureEntryCountForTests(): number {
  return failures.size;
}

export function clearPasswordFailures(keys: readonly string[]): void {
  for (const key of keys) failures.delete(key);
}

/** 测试用：清空限流状态 */
export function resetPasswordLimiterForTests(): void {
  failures.clear();
  dummyHash = null;
}
