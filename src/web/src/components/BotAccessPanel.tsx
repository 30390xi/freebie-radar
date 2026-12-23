import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, Code, Copy, KeyRound, Loader2, Search, UserRound, Wand2 } from "lucide-react";
import { t } from "../lib/i18n.ts";
import { adminFetch, adminJsonHeaders } from "../lib/api.ts";
import {
  botExposuresUrl,
  botFeedbackUrl,
  botFeedUrl,
  botPreferencesUrl,
  botTokensPath,
  botWsUrl,
  buildBotAccessPrompt,
  buildFirstPullCommand,
  buildMusePrompt,
} from "../lib/botAccess.ts";
import type { WebhookChannelType } from "../../../shared/webhook-templates.ts";
import { PageHeading } from "./PageHeading.tsx";
import { Dialog } from "./Dialog.tsx";
import {
  BotChannelSelect,
  BotEndpointAddressCard,
  BotTokenList,
  Toast2,
  UserPickerDialog,
  useBotToast,
  useCopy,
  type BotTokenView,
  type ConfirmState,
  type FreshToken,
} from "./bot/BotAccessShared.tsx";

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog label={title} onClose={onClose} className="max-w-[380px]">
      <div className="panel space-y-3 p-4 text-[13px]">
        <p className="text-ink-800">{message}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
            {t("取消")}
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60">
            {confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** 个人自助视图：普通登录用户即可使用，只走 /api/me/bot-tokens。 */
function PersonalBotAccess() {
  const [tokens, setTokens] = useState<BotTokenView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(t("我的个人 Bot"));
  const [channel, setChannel] = useState<WebhookChannelType>("generic");
  const [fresh, setFresh] = useState<FreshToken | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const { toast, notify } = useBotToast();
  const copy = useCopy(notify);
  const alive = useRef(true);

  const origin = typeof window === "undefined" ? "https://example.com" : window.location.origin;
  const path = botTokensPath("personal");
  const prompt = useMemo(() => buildMusePrompt(origin, channel), [origin, channel]);
  const firstPull = useMemo(() => buildFirstPullCommand(origin, fresh?.token), [origin, fresh]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(path);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        if (alive.current) setError(typeof body?.error === "string" ? body.error : t("无法读取你的 Bot 凭证，请确认已登录"));
        return;
      }
      const data = (await res.json()) as { tokens?: BotTokenView[] };
      if (alive.current) { setTokens(data.tokens ?? []); setError(null); }
    } catch {
      if (alive.current) setError(t("无法连接服务端"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const create = useCallback(async () => {
    setBusy("create");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim() || t("我的个人 Bot") }),
      });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok || typeof data?.token !== "string") { notify(data?.error ?? t("生成失败")); return; }
      setFresh({ token: data.token, action: "create" });
      notify(t("Bot token 已生成，请立刻复制并保存；明文只显示这一次"));
      void load();
    } catch { notify(t("网络异常，生成失败，请重试")); } finally { setBusy(null); }
  }, [load, name, notify, path]);

  const runConfirm = async () => {
    if (!confirm) return;
    const { kind, item } = confirm;
    setConfirm(null);
    setBusy(`${kind}-${item.id}`);
    try {
      const res = await fetch(`${path}/${item.id}/${kind}`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok) { notify(data?.error ?? (kind === "rotate" ? t("轮换失败") : t("撤销失败"))); return; }
      if (kind === "rotate") {
        if (typeof data?.token !== "string") { notify(t("轮换失败")); return; }
        setFresh({ token: data.token, action: "rotate" });
        notify(t("Bot token 已轮换，请立刻复制并保存；旧 token 立即失效"));
      } else {
        notify(t("已撤销"));
        setFresh(null);
      }
      void load();
    } catch { notify(kind === "rotate" ? t("网络异常，轮换失败，请重试") : t("网络异常，撤销失败，请重试")); } finally { setBusy(null); }
  };

  return (
    <>
      <Toast2 msg={toast} />
      <fieldset disabled={busy !== null} className="admin-panel mx-auto max-w-[920px] space-y-5">
        <PageHeading
          eyebrow={t("个人 Bot 接入")}
          title={t("零部署接入 Muse")}
          description={t("登录即可自助生成 Token，复制提示词贴给 Muse 就能拉取，无需代建。")}
        />

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><KeyRound size={14} className="text-accent" /> {t("生成 Bot Token")}</div>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("每个账号最多 3 个有效 Token；明文只在生成或轮换时显示一次，数据库只存 sha256 摘要。")}
          </p>
          <div className="flex flex-wrap gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("我的个人 Bot")} className="min-w-[200px] flex-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent" />
            <button type="button" onClick={() => void create()} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60">
              {busy === "create" ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} {t("生成 Token")}
            </button>
          </div>

          {fresh && (
            <div className="space-y-2 rounded-lg border border-deal-border bg-deal-subtle p-3 text-[12px]">
              <div className="font-medium text-ink-900">{t("新的 token（只显示一次）")}</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-ink-950">{fresh.token}</code>
                <button type="button" onClick={() => void copy(fresh.token)} className="inline-flex shrink-0 items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 font-medium text-ink-700 hover:bg-ink-100">
                  <Copy size={12} /> {t("复制 Token")}
                </button>
              </div>
              <p className="leading-relaxed text-ink-700">{t("刚生成的 Token 只显示这一次，请立刻复制并贴进下面提示词里的 RADAR_BOT_TOKEN。")}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void copy(prompt)} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 font-medium text-on-solid hover:bg-solid-hover">
                  <Copy size={12} /> {t("一键复制给 Muse 的接入提示词")}
                </button>
                <button type="button" onClick={() => void copy(firstPull)} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 font-medium text-ink-700 hover:bg-ink-100">
                  <Copy size={12} /> {t("复制拉取命令")}
                </button>
              </div>
            </div>
          )}

          {error && <div role="alert" className="rounded-lg border border-alert-border bg-alert-subtle p-3 text-[12px] text-alert">{error}</div>}
          {loading ? <div className="text-[12px] text-ink-500">{t("加载中…")}</div> : (
            <BotTokenList
              tokens={tokens}
              busy={busy}
              emptyText={t("还没有 Bot token，先生成一个。")}
              renderBadge={() => <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-[11px] text-accent">{t("我的账号")}</span>}
              onRotate={(item) => setConfirm({ kind: "rotate", item })}
              onRevoke={(item) => setConfirm({ kind: "revoke", item })}
            />
          )}
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><Wand2 size={14} className="text-accent" /> {t("接入提示词")}</div>
          <BotChannelSelect value={channel} onChange={setChannel} />
          <p className="text-[12px] leading-relaxed text-ink-500">{t("提示词已带当前站点地址与所选渠道模板；复制后贴给 Muse，并把刚生成的 Token 填进 RADAR_BOT_TOKEN。")}</p>
          <details className="text-[12px]">
            <summary className="cursor-pointer select-none text-ink-500 hover:text-ink-700">{t("查看提示词内容")}</summary>
            <textarea readOnly rows={10} value={prompt} aria-label={t("接入提示词")} className="mt-2 w-full rounded-lg border border-ink-200 bg-canvas px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-700 outline-none" />
          </details>
          <button type="button" onClick={() => void copy(prompt)} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">
            <Copy size={12} /> {t("一键复制给 Muse 的接入提示词")}
          </button>
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><Code size={14} className="text-accent" /> {t("先拉 3 条试试")}</div>
          <pre className="overflow-x-auto rounded-lg border border-ink-200 bg-canvas px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-700">{firstPull}</pre>
          <button type="button" onClick={() => void copy(firstPull)} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
            <Copy size={12} /> {t("复制拉取命令")}
          </button>
        </section>

        <p className="flex items-center gap-1.5 text-[11px] text-ink-500">
          <Check size={12} className="text-deal" /> {t("Token 只认 /api/bot/* 端点，与登录 Cookie、管理凭据完全隔离。")}
        </p>
      </fieldset>
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "rotate" ? t("轮换 Token") : t("撤销 Token")}
          message={confirm.kind === "rotate" ? t("轮换后旧 token 立即失效，新 token 只显示一次，继续吗？") : t("撤销后旧 token 立即失效，继续吗？")}
          confirmLabel={confirm.kind === "rotate" ? t("确认轮换") : t("确认撤销")}
          busy={busy !== null}
          onConfirm={runConfirm}
          onClose={() => setConfirm(null)}
        />
      )}
    </>
  );
}

/** 管理审计视图：继续走 /api/admin/bot-tokens（ADMIN_TOKEN），支持 ?userId= 筛选与改绑。 */
function AdminBotAccess({ isPublicSite = false, embedded = false }: { isPublicSite?: boolean; embedded?: boolean }) {
  const [tokens, setTokens] = useState<BotTokenView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(t("我的个人 Bot"));
  const [createUserId, setCreateUserId] = useState<number | null>(null);
  const [filterInput, setFilterInput] = useState("");
  const [filterUserId, setFilterUserId] = useState<number | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [channel, setChannel] = useState<WebhookChannelType>("generic");
  const [fresh, setFresh] = useState<FreshToken | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [picker, setPicker] = useState<{ mode: "create" | "bind"; item?: BotTokenView; userId: number | null } | null>(null);
  const { toast, notify } = useBotToast();
  const copy = useCopy(notify);
  const alive = useRef(true);

  const origin = typeof window === "undefined" ? "https://example.com" : window.location.origin;
  const path = botTokensPath("admin", filterUserId);
  const feed = useMemo(() => botFeedUrl(origin), [origin]);
  const exposures = useMemo(() => botExposuresUrl(origin), [origin]);
  const preferences = useMemo(() => botPreferencesUrl(origin), [origin]);
  const feedback = useMemo(() => botFeedbackUrl(origin), [origin]);
  const ws = useMemo(() => botWsUrl(origin), [origin]);
  const prompt = useMemo(() => buildBotAccessPrompt(origin, channel), [origin, channel]);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch(path);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        if (alive.current) setError(typeof body?.error === "string" ? body.error : t("无法读取 Bot 凭证，请确认已登录管理区"));
        return;
      }
      const data = (await res.json()) as { tokens?: BotTokenView[] };
      if (alive.current) { setTokens(data.tokens ?? []); setError(null); }
    } catch {
      if (alive.current) setError(t("无法连接服务端"));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  const applyFilter = () => {
    const raw = filterInput.trim();
    if (!raw) { setFilterError(null); setFilterUserId(null); return; }
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(n) || n <= 0) { setFilterError(t("用户 ID 必须是正整数")); return; }
    setFilterError(null);
    setFilterUserId(n);
  };

  const create = useCallback(async () => {
    setBusy("create");
    try {
      const res = await fetch(botTokensPath("admin"), {
        method: "POST",
        headers: adminJsonHeaders(),
        body: JSON.stringify({ name: name.trim() || t("我的个人 Bot"), ...(createUserId !== null ? { userId: createUserId } : {}) }),
      });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok || typeof data?.token !== "string") { notify(data?.error ?? t("生成失败")); return; }
      setFresh({ token: data.token, action: "create" });
      notify(t("Bot token 已生成，请立刻复制并保存；明文只显示这一次"));
      void load();
    } catch { notify(t("网络异常，生成失败，请重试")); } finally { setBusy(null); }
  }, [createUserId, load, name, notify]);

  const runConfirm = async () => {
    if (!confirm) return;
    const { kind, item } = confirm;
    setConfirm(null);
    setBusy(`${kind}-${item.id}`);
    try {
      const res = await adminFetch(`${botTokensPath("admin")}/${item.id}/${kind}`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok) { notify(data?.error ?? (kind === "rotate" ? t("轮换失败") : t("撤销失败"))); return; }
      if (kind === "rotate") {
        if (typeof data?.token !== "string") { notify(t("轮换失败")); return; }
        setFresh({ token: data.token, action: "rotate" });
        notify(t("Bot token 已轮换，请立刻复制并保存；旧 token 立即失效"));
      } else {
        notify(t("已撤销"));
        setFresh(null);
      }
      void load();
    } catch { notify(kind === "rotate" ? t("网络异常，轮换失败，请重试") : t("网络异常，撤销失败，请重试")); } finally { setBusy(null); }
  };

  const runPick = async (userId: number | null) => {
    const cur = picker;
    setPicker(null);
    if (!cur) return;
    if (cur.mode === "create") { setCreateUserId(userId); return; }
    if (!cur.item) return;
    setBusy(`bind-${cur.item.id}`);
    try {
      const res = await adminFetch(`${botTokensPath("admin")}/${cur.item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) { notify(data?.error ?? t("改绑失败")); return; }
      notify(userId == null ? t("已解除用户绑定") : t("已绑定到用户 #{id}", { id: userId }));
      void load();
    } catch { notify(t("网络异常，改绑失败，请重试")); } finally { setBusy(null); }
  };

  return (
    <>
      <Toast2 msg={toast} />
      <fieldset disabled={busy !== null} className={`admin-panel space-y-5 ${embedded ? "" : "mx-auto max-w-[920px]"}`}>
        {!embedded && (
          <PageHeading
            eyebrow={t("管理审计")}
            title={t("Bot 凭证管理")}
            description={t("管理区凭据视角：跨用户审计、代管与改绑；个人自助入口在「我的」页，使用登录会话。")}
          />
        )}

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><KeyRound size={14} className="text-accent" /> {t("Bot Token")}</div>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("token 明文只在生成或轮换时显示一次；数据库只存 sha256 摘要。")}
          </p>
          <div className="flex flex-wrap gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("我的个人 Bot")} className="min-w-[200px] flex-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent" />
            <button type="button" onClick={() => setPicker({ mode: "create", userId: createUserId })} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
              <UserRound size={12} /> {createUserId != null ? t("绑定用户 #{id}", { id: createUserId }) : t("绑定用户（可选）")}
            </button>
            <button type="button" onClick={() => void create()} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60">
              {busy === "create" ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} {t("生成 Token")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
            <input value={filterInput} onChange={(e) => setFilterInput(e.target.value)} placeholder={t("按用户 ID 筛选")} inputMode="numeric" className="w-[160px] rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent" />
            <button type="button" onClick={applyFilter} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
              <Search size={12} /> {t("筛选")}
            </button>
            {filterUserId !== null && (
              <>
                <span className="text-[11px] text-ink-500">{t("当前只看用户 #{id}", { id: filterUserId })}</span>
                <button type="button" onClick={() => { setFilterInput(""); setFilterUserId(null); setFilterError(null); }} className="text-[11px] text-accent hover:underline">
                  {t("清除筛选")}
                </button>
              </>
            )}
          </div>
          {filterError && <div role="alert" className="rounded-lg border border-alert-border bg-alert-subtle p-2.5 text-[12px] text-alert">{filterError}</div>}

          {fresh && (
            <div className="rounded-lg border border-deal-border bg-deal-subtle p-3 text-[12px]">
              <div className="mb-1.5 font-medium text-ink-900">{t("新的 token（只显示一次）")}</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-ink-950">{fresh.token}</code>
                <button type="button" onClick={() => void copy(fresh.token)} className="inline-flex shrink-0 items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 font-medium text-ink-700 hover:bg-ink-100">
                  <Copy size={12} /> {t("复制 Token")}
                </button>
              </div>
            </div>
          )}

          {error && <div role="alert" className="rounded-lg border border-alert-border bg-alert-subtle p-3 text-[12px] text-alert">{error}</div>}
          {loading ? <div className="text-[12px] text-ink-500">{t("加载中…")}</div> : (
            <BotTokenList
              tokens={tokens}
              busy={busy}
              emptyText={t("还没有 Bot token，先生成一个。")}
              renderBadge={(item) =>
                item.userId != null ? (
                  <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-[11px] text-accent">{t("用户 #{id}", { id: item.userId })}</span>
                ) : (
                  <span className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-500">
                    {isPublicSite ? t("未绑定（不可个性化）") : t("站长默认画像")}
                  </span>
                )
              }
              onBind={(item) => setPicker({ mode: "bind", item, userId: item.userId ?? null })}
              onRotate={(item) => setConfirm({ kind: "rotate", item })}
              onRevoke={(item) => setConfirm({ kind: "revoke", item })}
            />
          )}
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><Bot size={14} className="text-accent" /> {t("渠道类型")}</div>
          <BotChannelSelect value={channel} onChange={setChannel} />
          <p className="text-[12px] leading-relaxed text-ink-500">{t("选择后，接入提示词第 4 步会带上该渠道的预置模板。")}</p>
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title"><Wand2 size={14} className="text-accent" /> {t("接入提示词")}</div>
          <textarea readOnly rows={10} value={prompt} aria-label={t("接入提示词")} className="w-full rounded-lg border border-ink-200 bg-canvas px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-700 outline-none" />
          <button type="button" onClick={() => void copy(prompt)} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">
            <Copy size={12} /> {t("复制接入提示词")}
          </button>
        </section>

        <BotEndpointAddressCard feed={feed} exposures={exposures} preferences={preferences} feedback={feedback} ws={ws} onCopy={(text) => void copy(text)} />

        <p className="flex items-center gap-1.5 text-[11px] text-ink-500">
          <Code size={12} /> {t("详情见站点文档《Webhook 渠道模板与个人 Bot 接入》。")}
        </p>
      </fieldset>
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "rotate" ? t("轮换 Token") : t("撤销 Token")}
          message={confirm.kind === "rotate" ? t("轮换后旧 token 立即失效，新 token 只显示一次，继续吗？") : t("撤销后旧 token 立即失效，继续吗？")}
          confirmLabel={confirm.kind === "rotate" ? t("确认轮换") : t("确认撤销")}
          busy={busy !== null}
          onConfirm={runConfirm}
          onClose={() => setConfirm(null)}
        />
      )}
      {picker && (
        <UserPickerDialog
          title={picker.mode === "create" ? t("绑定用户") : picker.item?.userId != null ? t("改绑/解绑") : t("绑定用户")}
          initialUserId={picker.userId}
          allowUnbind={picker.mode === "bind" && picker.item?.userId != null}
          onClose={() => setPicker(null)}
          onConfirm={runPick}
        />
      )}
    </>
  );
}

/** Bot 接入面板：personal = 登录用户自助（/api/me/bot-tokens），admin = 管理审计（/api/admin/bot-tokens）。 */
export function BotAccessPanel({ mode = "personal", isPublicSite = false, embedded = false }: { mode?: "personal" | "admin"; isPublicSite?: boolean; embedded?: boolean }) {
  return mode === "admin" ? <AdminBotAccess isPublicSite={isPublicSite} embedded={embedded} /> : <PersonalBotAccess />;
}
