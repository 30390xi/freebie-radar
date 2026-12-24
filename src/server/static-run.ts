import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHttp } from "./http.ts";
import {
  dedupeByTitle,
  enforceFreebieEvidence,
  enrichItem,
  FREEBIE_ONLY_SOURCES,
  type Category,
  type ContentKind,
  type EnrichedItem,
} from "./enrich/index.ts";
import { isNoiseTitle } from "./enrich/noise.ts";
import { requestAiText } from "./enrich/ai-client.ts";
import { CLASSIFICATION_PROMPT } from "./enrich/evidence.ts";
import { buildRssXml, type RssItem } from "./rss.ts";
import {
  CATEGORY_DESC,
  CATEGORY_KEYS,
  isCategory,
  isContentKind,
  isObtainMode,
  type ObtainMode,
} from "../shared/taxonomy.ts";
import { normalizeAiProtocol, type AiProtocol } from "../shared/ai-protocol.ts";
import type { SourceHints } from "../shared/source-classification.ts";
import type { Collector, RawItem, SourceSeed } from "./collectors/types.ts";
import { epicCollector } from "./collectors/epic.ts";
import { steamCollector } from "./collectors/steam.ts";
import { gamerpowerCollector } from "./collectors/gamerpower.ts";
import { openrouterCollector } from "./collectors/openrouter.ts";
import { rssCollector } from "./collectors/rss.ts";
import { itadCollector } from "./collectors/itad.ts";
import { v2exCollector } from "./collectors/v2ex.ts";
import { gogCollector } from "./collectors/gog.ts";
import { cheapsharkCollector } from "./collectors/cheapshark.ts";
import { githubCollector } from "./collectors/github.ts";
import { bskyCollector } from "./collectors/bsky.ts";
import { linuxdoCollector } from "./collectors/linuxdo.ts";
import { telegramCollector } from "./collectors/telegram.ts";
import { cctvCollector } from "./collectors/cctv.ts";
import { mockCollector } from "./collectors/mock.ts";

/**
 * Lightweight static runner for VPS-less deployments (e.g. GitHub Actions forks).
 * Intentionally avoids importing db.ts / collectors/index.ts so running this script
 * never creates SQLite files, runs migrations, or starts servers/timers.
 */

const STATIC_COLLECTORS: ReadonlyMap<string, Collector> = new Map(
  [
    mockCollector,
    epicCollector,
    steamCollector,
    gamerpowerCollector,
    openrouterCollector,
    rssCollector,
    itadCollector,
    v2exCollector,
    gogCollector,
    cheapsharkCollector,
    githubCollector,
    bskyCollector,
    linuxdoCollector,
    telegramCollector,
    cctvCollector,
  ].map((c) => [c.kind, c]),
);

/** Curated public, cookie-free sources suitable for stateless static runs. */
export const DEFAULT_STATIC_SOURCES: readonly SourceSeed[] = [
  { id: "epic-free", name: "Epic Games · 本周喜加一", kind: "epic", config: { includeUpcoming: false } },
  { id: "steam-free", name: "Steam · 限时免费", kind: "steam", config: { count: 50 } },
  { id: "gamerpower", name: "GamerPower · 免费游戏聚合", kind: "gamerpower", config: { query: "type=game", limit: 40 } },
  { id: "gamerpower-loot", name: "GamerPower · 免费礼包与 Key", kind: "gamerpower", config: { query: "type=loot", limit: 30 } },
  { id: "openrouter-free", name: "OpenRouter · 新免费大模型", kind: "openrouter", config: { maxAgeDays: 14 } },
  {
    id: "rss-llm-intel",
    name: "LLM 情报 · 额度变更流",
    kind: "rss",
    config: {
      kindHint: "info",
      categoryHint: "ai",
      feeds: [
        {
          id: "llm-intel",
          url: "https://free-llm-intel.aishort.top/feeds/llm-intel-changes.xml",
          limit: 30,
          categoryHint: "ai",
          uniqueByExternalId: true,
        },
      ],
    },
  },
  {
    id: "rss-isthereanydeal",
    name: "IsThereAnyDeal · 喜加一",
    kind: "itad",
    config: { mode: "giveaways", limit: 30, fallbackRssUrl: "https://isthereanydeal.com/feeds/US/giveaways.rss" },
  },
  {
    id: "rss-itch-free",
    name: "itch.io · 100% 限免游戏",
    kind: "rss",
    config: { feeds: [{ id: "itch-free", url: "https://itch.io/games/on-sale.xml", limit: 25, only100Off: true }] },
  },
  {
    id: "rss-indiegamebundles",
    name: "IndieGameBundles · 免费游戏",
    kind: "rss",
    config: { feeds: [{ id: "indiegamebundles", url: "https://www.indiegamebundles.com/category/free/feed/", limit: 25 }] },
  },
  { id: "v2ex-free", name: "V2EX · 免费赠送", kind: "v2ex", config: { node: "free" } },
  { id: "v2ex-deals", name: "V2EX · 优惠信息", kind: "v2ex", config: { node: "deals" } },
];

export type StaticState = {
  version: 1;
  updatedAt: string;
  /** Map from stable item id (sha256 prefix of urlKey) to ISO timestamp. */
  seen: Record<string, string>;
};

export type StaticFeedItem = {
  id: string;
  numericId: number;
  sourceId: string;
  url: string;
  title: string;
  summary: string;
  category: Category;
  kind: ContentKind;
  obtain: ObtainMode;
  isFree: boolean;
  price: number | null;
  codes: string[];
  tags: string[];
  score: number;
  scoreReason: string;
  author: string | null;
  imageUrl: string | null;
  publishedAt: string | null;
  expiresAt: string | null;
  firstSeenAt: string;
  ai: { keep: boolean; reason: string; quality?: number } | null;
};

export type StaticFeed = {
  version: 1;
  mode: "static";
  generatedAt: string;
  title: string;
  siteUrl: string;
  description: string;
  aiEnabled: boolean;
  sourceCount: number;
  failedSources: Array<{ id: string; error: string }>;
  filteredNoise: number;
  skippedDuplicate: number;
  count: number;
  items: StaticFeedItem[];
};

export type StaticFixtureSource = {
  id: string;
  hints?: SourceHints;
  items: RawItem[];
};

export type StaticFixtureFile =
  | RawItem[]
  | { sourceId?: string; hints?: SourceHints; items: RawItem[] }
  | { sources: StaticFixtureSource[] };

export type StaticRunOptions = {
  outDir: string;
  statePath?: string;
  fixturePath?: string;
  sourceIds?: string[];
  limit?: number;
  maxState?: number;
  siteUrl?: string;
  title?: string;
  description?: string;
  dryRun?: boolean;
  disableAi?: boolean;
  now?: Date;
  aiEnv?: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    protocol?: string;
  };
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
};

export type StaticRunResult = {
  feed: StaticFeed;
  rssXml: string;
  state: StaticState;
  outDir: string;
  statePath: string;
  wroteFiles: boolean;
};

const DEFAULT_OUT_DIR = "./dist-static";
const DEFAULT_LIMIT = 50;
const DEFAULT_MAX_STATE = 2000;
const DEFAULT_SITE_URL = "https://example.invalid/static-radar";
const DEFAULT_TITLE = "freebie-radar (static)";
const DEFAULT_DESCRIPTION = "Lightweight static feed generated by freebie-radar";

function stableId(urlKey: string): string {
  return createHash("sha256").update(urlKey).digest("hex").slice(0, 16);
}

function stableNumericId(id: string): number {
  const n = createHash("sha256").update(id).digest().readUInt32BE(0) & 0x7fffffff;
  return n === 0 ? 1 : n;
}

function hintsFromConfig(cfg: Record<string, unknown> | undefined): SourceHints {
  if (!cfg) return {};
  return {
    kindHint: typeof cfg.kindHint === "string" ? cfg.kindHint : null,
    categoryHint: typeof cfg.categoryHint === "string" ? cfg.categoryHint : null,
    fixedCategory: typeof cfg.fixedCategory === "string" ? cfg.fixedCategory : undefined,
    guardEnabled: typeof cfg.guardEnabled === "boolean" ? cfg.guardEnabled : undefined,
  };
}

function loadState(statePath: string, log: (msg: string) => void): StaticState {
  if (!existsSync(statePath)) {
    return { version: 1, updatedAt: new Date(0).toISOString(), seen: {} };
  }
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf8")) as Partial<StaticState>;
    const seen: Record<string, string> = {};
    if (raw.seen && typeof raw.seen === "object" && !Array.isArray(raw.seen)) {
      for (const [k, v] of Object.entries(raw.seen)) {
        if (typeof v === "string" && v) seen[k] = v;
      }
    }
    return {
      version: 1,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString(),
      seen,
    };
  } catch (err) {
    log(`[static-run] state file ignored (${err instanceof Error ? err.message : String(err)})`);
    return { version: 1, updatedAt: new Date(0).toISOString(), seen: {} };
  }
}

function pruneState(seen: Record<string, string>, maxState: number): Record<string, string> {
  const entries = Object.entries(seen);
  if (entries.length <= maxState) return seen;
  entries.sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]));
  const kept: Record<string, string> = {};
  for (const [k, v] of entries.slice(0, maxState)) kept[k] = v;
  return kept;
}

function loadFixtureSources(fixturePath: string): StaticFixtureSource[] {
  const parsed = JSON.parse(readFileSync(fixturePath, "utf8")) as StaticFixtureFile;
  if (Array.isArray(parsed)) {
    return [{ id: "fixture", items: parsed }];
  }
  if ("sources" in parsed && Array.isArray(parsed.sources)) {
    return parsed.sources.map((src) => ({
      id: src.id || "fixture",
      hints: src.hints,
      items: Array.isArray(src.items) ? src.items : [],
    }));
  }
  if ("items" in parsed && Array.isArray(parsed.items)) {
    return [{ id: parsed.sourceId || "fixture", hints: parsed.hints, items: parsed.items }];
  }
  throw new Error(`Invalid fixture format in ${fixturePath}`);
}

function extractJsonArray(content: string): unknown[] | null {
  const cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, "");
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] !== "[") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < cleaned.length; j += 1) {
      const ch = cleaned[j]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "[") depth += 1;
      else if (ch === "]") {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed: unknown = JSON.parse(cleaned.slice(i, j + 1));
            if (Array.isArray(parsed)) return parsed;
          } catch {
            /* keep scanning */
          }
          i = j;
          break;
        }
      }
    }
  }
  return null;
}

type OptionalAiResult = { keep: boolean; reason: string; quality?: number; category?: Category; kind?: ContentKind; obtain?: ObtainMode };

async function runOptionalByokAi(
  items: StaticFeedItem[],
  env: { baseUrl: string; apiKey: string; model: string; protocol: AiProtocol },
  fetchImpl: typeof fetch | undefined,
  log: (msg: string) => void,
): Promise<StaticFeedItem[]> {
  if (!items.length) return items;
  const system = [
    "你是「资源雷达」轻量静态模式的审核员。输出严格 JSON 数组，不要 Markdown。",
    `每项格式：{"index":0,"keep":true,"kind":"freebie|deal|opensource|news|info|noise","category":"${CATEGORY_KEYS.join("|")}","obtain":"free|conditional|lottery|trial|promo|paid","quality":1-5,"reason":"简短中文理由"}`,
    `细分类参考：${CATEGORY_KEYS.map((k) => `${k}=${CATEGORY_DESC[k]}`).join("；")}。`,
    CLASSIFICATION_PROMPT,
  ].join("\n");

  const kept: StaticFeedItem[] = [];
  const batchSize = 8;
  for (let offset = 0; offset < items.length; offset += batchSize) {
    const batch = items.slice(offset, offset + batchSize);
    const payload = batch.map((it, idx) => ({
      index: idx,
      sourceId: it.sourceId,
      title: it.title,
      summary: it.summary.slice(0, 240),
      url: it.url,
      ruleCategory: it.category,
      ruleKind: it.kind,
      ruleObtain: it.obtain,
    }));
    const verdicts = new Map<number, OptionalAiResult>();
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 20_000);
      try {
        const { content } = await requestAiText(
          { baseUrl: env.baseUrl, apiKey: env.apiKey, model: env.model, protocol: env.protocol },
          { system, user: `请审核以下候选条目（仅返回 JSON 数组）：\n${JSON.stringify(payload)}` },
          { signal: ac.signal, fetchImpl, errorLabel: "Static AI" },
        );
        const arr = extractJsonArray(content);
        if (arr) {
          for (const raw of arr) {
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
            const o = raw as Record<string, unknown>;
            if (typeof o.index !== "number" || typeof o.keep !== "boolean") continue;
            const verdict: OptionalAiResult = {
              keep: o.keep,
              reason: typeof o.reason === "string" ? o.reason.slice(0, 200) : "",
              quality: typeof o.quality === "number" ? o.quality : undefined,
              category: isCategory(o.category) ? o.category : undefined,
              kind: isContentKind(o.kind) ? o.kind : undefined,
              obtain: isObtainMode(o.obtain) ? o.obtain : undefined,
            };
            verdicts.set(o.index, verdict);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      log(`[static-run] AI batch skipped, fallback to rules: ${err instanceof Error ? err.message : String(err)}`);
    }

    for (let idx = 0; idx < batch.length; idx += 1) {
      const item = batch[idx]!;
      const v = verdicts.get(idx);
      if (!v) {
        kept.push(item);
        continue;
      }
      const nextKind = v.kind ?? item.kind;
      const nextObtain = v.obtain ?? item.obtain;
      const nextCategory = v.category ?? item.category;
      const evidenced = enforceFreebieEvidence(nextKind, nextObtain, item.title, nextCategory, {
        summary: item.summary,
        price: item.price,
        isFree: item.isFree,
      });
      item.kind = evidenced.kind;
      item.obtain = (evidenced.obtain ?? nextObtain) as ObtainMode;
      item.category = (evidenced.category ?? nextCategory) as Category;
      item.ai = { keep: v.keep, reason: v.reason, ...(v.quality !== undefined ? { quality: v.quality } : {}) };
      if (v.keep) kept.push(item);
    }
  }
  return kept;
}

function toRssItem(item: StaticFeedItem): RssItem {
  return {
    id: item.numericId,
    source_id: item.sourceId,
    title: item.title,
    url: item.url,
    summary: item.summary || null,
    category: item.category,
    kind: item.kind,
    score: item.score,
    price: item.price,
    is_free: item.isFree ? 1 : 0,
    obtain: item.obtain,
    codes: JSON.stringify(item.codes),
    published_at: item.publishedAt,
    first_seen_at: item.firstSeenAt,
    expires_at: item.expiresAt,
    image_url: item.imageUrl,
    ai: item.ai ? JSON.stringify(item.ai) : null,
  };
}

export async function runStaticRadar(opts: StaticRunOptions): Promise<StaticRunResult> {
  const log = opts.log ?? ((msg: string) => console.log(msg));
  const nowIso = (opts.now ?? new Date()).toISOString();
  const outDir = resolve(opts.outDir);
  const statePath = resolve(opts.statePath ?? join(outDir, "state.json"));
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? DEFAULT_LIMIT), 1), 200);
  const maxState = Math.max(1, Math.trunc(opts.maxState ?? DEFAULT_MAX_STATE));
  const siteUrl = (opts.siteUrl ?? process.env.STATIC_SITE_URL ?? DEFAULT_SITE_URL).trim() || DEFAULT_SITE_URL;
  const title = (opts.title ?? DEFAULT_TITLE).trim() || DEFAULT_TITLE;
  const description = (opts.description ?? DEFAULT_DESCRIPTION).trim() || DEFAULT_DESCRIPTION;

  const state = loadState(statePath, log);
  const failedSources: Array<{ id: string; error: string }> = [];
  let sourceCount = 0;

  type RawEntry = { sourceId: string; hints: SourceHints; raw: RawItem };
  const collected: RawEntry[] = [];

  if (opts.fixturePath) {
    const fixtureSources = loadFixtureSources(resolve(opts.fixturePath));
    sourceCount = fixtureSources.length;
    for (const src of fixtureSources) {
      for (const raw of src.items) {
        collected.push({ sourceId: src.id, hints: src.hints ?? {}, raw });
      }
    }
  } else {
    const selectedIds = opts.sourceIds?.length ? new Set(opts.sourceIds) : null;
    const sources = DEFAULT_STATIC_SOURCES.filter((s) => !selectedIds || selectedIds.has(s.id));
    if (!sources.length) {
      throw new Error(`No matching static sources for: ${opts.sourceIds?.join(", ")}`);
    }
    sourceCount = sources.length;
    const http = createHttp({ gapMs: 500 });
    for (const src of sources) {
      const collector = STATIC_COLLECTORS.get(src.kind);
      if (!collector) {
        failedSources.push({ id: src.id, error: `unsupported collector kind: ${src.kind}` });
        continue;
      }
      try {
        const res = await collector.collect({
          sourceId: src.id,
          config: src.config ?? {},
          cursor: null,
          maxItems: limit,
          http,
          log: (m) => log(`[${src.id}] ${m}`),
        });
        const hints = hintsFromConfig(src.config);
        for (const raw of res.items) collected.push({ sourceId: src.id, hints, raw });
        if (res.degraded) log(`[${src.id}] degraded: ${res.degraded}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failedSources.push({ id: src.id, error: msg });
        log(`[${src.id}] failed: ${msg}`);
      }
    }
  }

  let filteredNoise = 0;
  let skippedDuplicate = 0;
  const nextSeen: Record<string, string> = { ...state.seen };
  const seenThisRun = new Set<string>();

  type Candidate = {
    id: string;
    sourceId: string;
    enriched: EnrichedItem;
    title: string;
    urlKey: string;
    category: string;
    kind: string;
    publishedAt: string | null;
  };
  const candidates: Candidate[] = [];

  for (const entry of collected) {
    const enriched = enrichItem(entry.raw, entry.sourceId, entry.hints);
    if (!enriched || !enriched.keep) {
      filteredNoise += 1;
      continue;
    }
    const id = stableId(enriched.urlKey);
    if (Object.prototype.hasOwnProperty.call(state.seen, id) || seenThisRun.has(id)) {
      skippedDuplicate += 1;
      continue;
    }
    seenThisRun.add(id);

    // Same rule pre-filter used by the main pipeline; FREEBIE_ONLY_SOURCES bypass noise check.
    if (isNoiseTitle(enriched.title) && !FREEBIE_ONLY_SOURCES.has(entry.sourceId)) {
      filteredNoise += 1;
      nextSeen[id] = nowIso;
      continue;
    }
    if (enriched.kind === "noise") {
      filteredNoise += 1;
      nextSeen[id] = nowIso;
      continue;
    }

    candidates.push({
      id,
      sourceId: entry.sourceId,
      enriched,
      title: enriched.title,
      urlKey: enriched.urlKey,
      category: enriched.category,
      kind: enriched.kind,
      publishedAt: enriched.publishedAt ?? null,
    });
  }

  // Sort highest-value first before cross-source dedup so the best source representation survives.
  candidates.sort((a, b) => {
    if (b.enriched.score !== a.enriched.score) return b.enriched.score - a.enriched.score;
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });

  const deduped = dedupeByTitle(candidates);
  skippedDuplicate += candidates.length - deduped.length;

  let items: StaticFeedItem[] = deduped.slice(0, limit).map((c) => {
    const e = c.enriched;
    return {
      id: c.id,
      numericId: stableNumericId(c.id),
      sourceId: c.sourceId,
      url: e.url,
      title: e.title,
      summary: e.summary ?? "",
      category: e.category,
      kind: e.kind,
      obtain: e.obtain,
      isFree: e.isFree,
      price: e.price,
      codes: e.codes,
      tags: e.tags,
      score: e.score,
      scoreReason: e.reason,
      author: e.author ?? null,
      imageUrl: e.imageUrl,
      publishedAt: e.publishedAt ?? null,
      expiresAt: e.expiresAt,
      firstSeenAt: nowIso,
      ai: null,
    };
  });

  // Record all non-duplicate candidates so repeated runs skip previously seen offers.
  for (const c of candidates) {
    nextSeen[c.id] = nowIso;
  }

  const aiBaseUrl = (opts.aiEnv?.baseUrl ?? process.env.AI_BASE_URL ?? "").trim();
  const aiModel = (opts.aiEnv?.model ?? process.env.AI_MODEL ?? "").trim();
  const aiApiKey = (opts.aiEnv?.apiKey ?? process.env.AI_API_KEY ?? "").trim();
  const aiProtocol = normalizeAiProtocol(opts.aiEnv?.protocol ?? process.env.AI_PROTOCOL);
  const aiEnabled = !opts.disableAi && Boolean(aiBaseUrl && aiModel);

  if (aiEnabled) {
    items = await runOptionalByokAi(
      items,
      { baseUrl: aiBaseUrl, apiKey: aiApiKey, model: aiModel, protocol: aiProtocol },
      opts.fetchImpl,
      log,
    );
  }

  const finalItems = items.slice(0, limit);
  const feed: StaticFeed = {
    version: 1,
    mode: "static",
    generatedAt: nowIso,
    title,
    siteUrl,
    description,
    aiEnabled,
    sourceCount,
    failedSources,
    filteredNoise,
    skippedDuplicate,
    count: finalItems.length,
    items: finalItems,
  };

  const selfUrl = siteUrl.replace(/\/+$/, "") + "/rss.xml";
  const rssXml = buildRssXml(finalItems.map(toRssItem), {
    title,
    link: siteUrl,
    description,
    selfUrl,
    limit,
  });

  const nextState: StaticState = {
    version: 1,
    updatedAt: nowIso,
    seen: pruneState(nextSeen, maxState),
  };

  const wroteFiles = !opts.dryRun;
  if (wroteFiles) {
    mkdirSync(outDir, { recursive: true });
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(join(outDir, "feed.json"), JSON.stringify(feed, null, 2) + "\n", "utf8");
    writeFileSync(join(outDir, "rss.xml"), rssXml, "utf8");
    writeFileSync(statePath, JSON.stringify(nextState, null, 2) + "\n", "utf8");
  }

  return { feed, rssXml, state: nextState, outDir, statePath, wroteFiles };
}

const HELP_TEXT = `freebie-radar static-run — 无 VPS 轻量静态生成模式

用法:
  pnpm static-run [options]

选项:
  --out <dir>         输出目录，写入 feed.json 与 rss.xml（默认: ./dist-static）
  --state <path>      去重状态文件路径（默认: <out>/state.json）
  --fixture <path>    使用本地 JSON fixture 离线运行（不访问外网）
  --sources <ids>     仅运行指定内置源 ID（逗号分隔）
  --limit <n>         最大输出条数，1–200（默认: 50）
  --max-state <n>     去重状态最大保留条数（默认: 2000）
  --site-url <url>    RSS channel link 与 atom:link 根地址
  --title <text>      Feed 标题
  --description <t>   Feed 描述
  --no-ai             强制纯规则模式，忽略 AI_* 环境变量
  --dry-run           仅执行采集/筛选/去重并打印摘要，不写入任何文件
  -h, --help          显示帮助并退出

可选 BYOK AI 环境变量（默认不配置也能纯规则运行）:
  AI_BASE_URL         OpenAI / Anthropic 兼容基础地址
  AI_MODEL            模型名称
  AI_API_KEY          API 密钥
  AI_PROTOCOL         chat | response | anthropic
`;

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: DEFAULT_OUT_DIR },
      state: { type: "string" },
      fixture: { type: "string" },
      sources: { type: "string" },
      limit: { type: "string" },
      "max-state": { type: "string" },
      "site-url": { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      "no-ai": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  });

  if (values.help) {
    console.log(HELP_TEXT);
    return;
  }

  const limit = values.limit !== undefined ? Number(values.limit) : DEFAULT_LIMIT;
  if (!Number.isFinite(limit) || limit < 1) {
    throw new Error(`Invalid --limit: ${values.limit}`);
  }
  const maxState = values["max-state"] !== undefined ? Number(values["max-state"]) : DEFAULT_MAX_STATE;
  if (!Number.isFinite(maxState) || maxState < 1) {
    throw new Error(`Invalid --max-state: ${values["max-state"]}`);
  }
  const sourceIds = values.sources
    ? values.sources.split(",").map((s) => s.trim()).filter(Boolean)
    : undefined;

  const result = await runStaticRadar({
    outDir: values.out ?? DEFAULT_OUT_DIR,
    statePath: values.state,
    fixturePath: values.fixture,
    sourceIds,
    limit,
    maxState,
    siteUrl: values["site-url"],
    title: values.title,
    description: values.description,
    disableAi: values["no-ai"],
    dryRun: values["dry-run"],
  });

  const summary = {
    mode: result.feed.mode,
    dryRun: !result.wroteFiles,
    aiEnabled: result.feed.aiEnabled,
    sources: result.feed.sourceCount,
    failedSources: result.feed.failedSources.length,
    emitted: result.feed.count,
    filteredNoise: result.feed.filteredNoise,
    skippedDuplicate: result.feed.skippedDuplicate,
    stateSize: Object.keys(result.state.seen).length,
    outDir: result.wroteFiles ? result.outDir : null,
    statePath: result.wroteFiles ? result.statePath : null,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (result.feed.failedSources.length && result.feed.failedSources.length === result.feed.sourceCount) {
    process.exitCode = 1;
  }
}

const entryArg = process.argv[1];
const isEntrypoint =
  entryArg !== undefined && resolve(fileURLToPath(import.meta.url)) === resolve(entryArg);

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
