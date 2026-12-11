/**
 * 访客本地偏好的**视图层口径**（公开站未登录）。
 *
 * 为什么要单独一个文件：游客的「不想看 / 收藏 / 已读 / 快屏蔽」只写 localStorage，
 * 服务端根本不知道，所以 `GET /api/items` 返回的那一页里必然还躺着被隐藏的条目、
 * 被屏蔽词命中的条目。过滤器与计数口径都必须是纯函数，才能被 tests/web-guest-filter.ts
 * 直接拉过来断言（组件里现算的表达式测不到）。
 *
 * 三条口径：
 *  1. `filterLocalGuestState`：把已取回的一页按本地隐藏 id / 屏蔽词过滤；
 *  2. `guestVisibleTotal`：游客态「共 N 条」要和上面过滤后的行数同源，
 *     否则会出现「点完关闭，行没了、数字没动」；
 *  3. `closedCount`：「已关闭 N」取**服务端能解析出来的**条数，不是本地数组长度，
 *     否则失效 id（已下线 / 已删除 / 被站点可见范围挡掉）会让计数永远大于列表。
 */

export type GuestLocalState = {
  hidden: readonly number[];
  blocked: readonly string[];
};

export type GuestFilterable = {
  id: number;
  title: string;
  summary: string | null;
};

/** 本地屏蔽词是否命中（关键词，大小写不敏感） */
export function guestBlocksText(title: string, summary: string | null, patterns: readonly string[]): boolean {
  if (!patterns.length) return false;
  const hay = (title + " " + (summary ?? "")).toLowerCase();
  return patterns.some((pattern) => pattern && hay.includes(pattern.toLowerCase()));
}

/** 本地隐藏 id 与屏蔽词作用在**已取回的一页**上；其余条目原样保留（顺序不变）。 */
export function filterLocalGuestState<T extends GuestFilterable>(items: readonly T[], guest: GuestLocalState): T[] {
  const hidden = new Set(guest.hidden);
  const patterns = guest.blocked;
  return items.filter((item) => !hidden.has(item.id) && !guestBlocksText(item.title, item.summary, patterns));
}

/**
 * `?ids=` 单次能带的 id 上限：与服务端 `routes.ts` 里 `?ids=` 分支的 `slice(0, 100)` 同口径。
 * 超过这个数的本地记录**根本没被问过**，任何「解析不出来 ⇒ 失效」的判断都不许用在它们身上。
 */
export const GUEST_IDS_MAX = 100;

/**
 * `?ids=` 参数：服务端只取前 GUEST_IDS_MAX(100) 个，这里必须同口径，
 * 否则「计数」「已关闭视图」「清理失效记录」用的不是同一批 id。
 */
export function guestIdsParam(ids: readonly number[], max = GUEST_IDS_MAX): string {
  return ids.slice(0, max).join(",") || "0";
}

/**
 * 游客态「共 N 条」：服务端 total 里还包含本机已隐藏/已屏蔽的条目，
 * 扣掉本页被本地过滤掉的行数即可；单页（total 与已取回行数相等）时结果就等于过滤后的行数。
 */
export function guestVisibleTotal({ total, loaded, visible }: { total: number; loaded: number; visible: number }): number {
  const filteredOut = Math.max(0, loaded - visible);
  return Math.max(visible, Math.max(0, total - filteredOut));
}

/**
 * 「已关闭 N」：N 必须是**能解析出来的**条数。
 * `resolvedTotal` 是 `GET /api/items?preset=hidden&ids=…` 的 `total`
 * （服务端只返回 status='active'、未删除、且通过游客可见性过滤的行）。
 * 还没拿到响应时用本机记录数占位，拿到之后一律以服务端为准。
 */
export function closedCount({
  localIds,
  resolvedTotal,
}: {
  localIds: readonly number[];
  resolvedTotal: number | null | undefined;
}): number {
  if (localIds.length === 0) return 0;
  if (resolvedTotal === null || resolvedTotal === undefined) return localIds.length;
  const resolvable = Math.max(0, Math.floor(resolvedTotal));
  // 服务端不可能返回比本地 id 更多的行（查询本身就是 id IN (...)），这里只是防御性收敛。
  return Math.min(resolvable, localIds.length);
}

/**
 * 问过的那批 id 里**解析不出来**的那些（清理失效记录只动它们，收藏 / 已读一概不碰）。
 *
 * ⚠️ `askedIds` 必须是**真正发给服务端问过的**那批 id（`local.slice(0, GUEST_IDS_MAX)`），
 * 不要传全量本地记录：服务端只认前 100 个，第 101 条起根本没被问过，
 * 传全量会把它们全判成「失效」—— 本机 150 条全有效时，点一次清理会删掉 50 条有效记录。
 * 常规调用请用 `staleHiddenIds({ local, resolved })`，切片已经封装在里面。
 */
export function unresolvedHiddenIds(askedIds: readonly number[], resolvedIds: readonly number[]): number[] {
  const resolved = new Set(resolvedIds);
  return askedIds.filter((id) => !resolved.has(id));
}

/**
 * 清理失效记录用的失效 id：**先**把本地记录截到真正问过的那一段，**再**判失效。
 *
 * 切片与判定放一起，是为了让调用方不可能忘了截（PR #49 复验阻塞项：把全量记录传给
 * unresolvedHiddenIds，第 101 条起被误判失效，点一次清理删掉有效记录）。
 */
export function staleHiddenIds({
  local,
  resolved,
}: {
  local: readonly number[];
  resolved: readonly number[];
}): number[] {
  return unresolvedHiddenIds(local.slice(0, GUEST_IDS_MAX), resolved);
}
