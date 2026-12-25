import { all, get, run, tx } from "../db.ts";
import { TitleDeduper } from "./dedup.ts";

/**
 * 存量确定性补聚类（零 LLM Token）：
 * 流式每轮只新增 1-2 条留存，AI 语义聚类容易漏；这里用本 PR 增强后的 TitleDeduper
 * （平台别名 + 期数序号桥接）把近 N 小时漏并的条目按 category 桶补齐 canonical_id。
 */
const EXCLUDED_CATEGORIES = new Set(["pan", "course", "offline", "lottery"]);

type ReconcileRow = {
  id: number;
  title: string;
  summary: string | null;
  kind: string | null;
  category: string | null;
  canonical_id: number | null;
  score: number;
  first_seen_at: string | null;
  published_at: string | null;
};

function resolveRoot(id: number): number {
  let cur = id;
  const seen = new Set<number>([cur]);
  for (let hop = 0; hop < 8; hop += 1) {
    const row = get<{ canonical_id: number | null }>("SELECT canonical_id FROM items WHERE id = ?", cur);
    if (!row || row.canonical_id == null || row.canonical_id === cur) return cur;
    if (seen.has(row.canonical_id)) return cur;
    seen.add(row.canonical_id);
    cur = row.canonical_id;
  }
  return cur;
}

export function reconcileRecentCanonicalClusters(options?: {
  windowHours?: number;
  nowMs?: number;
  limit?: number;
}): { linked: number } {
  const windowHours = options?.windowHours ?? 48;
  const nowMs = options?.nowMs ?? Date.now();
  const limit = options?.limit ?? 3000;
  const cutoff = new Date(nowMs - windowHours * 3_600_000).toISOString();

  const rows = all<ReconcileRow>(
    `SELECT id, title, summary, kind, category, canonical_id, score, first_seen_at, published_at
       FROM items
      WHERE status = 'active' AND deleted_at IS NULL AND ai_keep = 1
        AND COALESCE(first_seen_at, published_at) >= ?
      ORDER BY id DESC
      LIMIT ?`,
    cutoff,
    limit,
  );

  // 网盘资源/网课/实物线下/抽奖绝不参与跨标题期数自动合并（防把「星之海 全DLC 网盘版」并进 Epic 限免簇）
  const buckets = new Map<string, ReconcileRow[]>();
  for (const r of rows) {
    if (r.category && EXCLUDED_CATEGORIES.has(r.category)) continue;
    const key = r.category ?? "other";
    const list = buckets.get(key) ?? [];
    list.push(r);
    buckets.set(key, list);
  }

  let linked = 0;
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const entries = bucket.map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      kind: r.kind,
      publishedAt: r.published_at ?? r.first_seen_at,
      canonicalId: r.canonical_id,
      score: r.score,
    }));
    const deduper = new TitleDeduper(entries, []);
    const groups = new Map<number, typeof entries>();
    for (const e of entries) {
      const root = deduper.rootOf(e);
      const list = groups.get(root) ?? [];
      list.push(e);
      groups.set(root, list);
    }

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      // 设计铁律：绝不改写任何已有的非 NULL canonical_id（宁漏并，绝不拆散/搬走既有簇）。
      // 这里只把尚未入簇（canonical_id IS NULL）的新条目挂到目标根上，已有簇成员一律不动，
      // 因此永远不会把两个既有簇整簇吞并成一个，天然幂等、可重复执行。
      const existingRoots = new Set<number>();
      for (const e of group) {
        if (e.canonicalId != null && e.canonicalId > 0) existingRoots.add(resolveRoot(e.canonicalId));
      }
      let target: number;
      if (existingRoots.size) {
        target = Math.min(...existingRoots);
      } else {
        const best = [...group].sort((a, b) => b.score - a.score || a.id - b.id)[0]!;
        target = best.id;
      }
      tx(() => {
        for (const e of group) {
          const res = run(
            "UPDATE items SET canonical_id = ? WHERE id = ? AND canonical_id IS NULL",
            target,
            e.id,
          );
          linked += Number(res.changes ?? 0);
        }
      });
    }
  }
  return { linked };
}
