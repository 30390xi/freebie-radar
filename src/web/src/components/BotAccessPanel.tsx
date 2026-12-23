import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Code,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  RotateCw,
  Search,
  Trash2,
  UserRound,
  Wand2,
} from "lucide-react";
import { t } from "../lib/i18n.ts";
import { adminAuthHeaders } from "../lib/auth.ts";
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
import {
  WEBHOOK_CHANNEL_TYPES,
  isWebhookChannelType,
  type WebhookChannelType,
} from "../../../shared/webhook-templates.ts";
import { PageHeading } from "./PageHeading.tsx";
import { Dialog } from "./Dialog.tsx";

type BotTokenView = {
  id: number;
  name: string;
  tokenMask: string;
  userId?: number | null;
  createdAt: string;
  revokedAt: string | null;
  revoked: boolean;
  lastUsedAt: string | null;
};

type AdminUser = { id: number; username: string; name?: string | null };
type FreshToken = { token: string; action: "create" | "rotate" };
type ConfirmState = { kind: "rotate" | "revoke"; item: BotTokenView };

function Toast2({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <div role="status" aria-live="polite" className="toast-enter fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-lg border border-ink-700 bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid">
      {msg}
    </div>
  );
}

function AddressRow({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-canvas px-3 py-2">
      <span className="w-[92px] shrink-0 text-[12px] font-medium text-ink-700">{label}</span>
      <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-ink-900">{value}</code>
      <button type="button" onClick={onCopy} className="inline-flex shrink-0 items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
        <Copy size={12} /> {t("复制")}
      </button>
    </div>
  );
}

function useBotToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const notify = useCallback((msg: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(msg);
    timer.current = setTimeout(() => setToast(null), 3500);
  }, []);
  return { toast, notify };
}

function useCopy(notify: (msg: string) => void) {
  return useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(t("已复制"));
    } catch {
      notify(t("复制失败，请手动选中复制"));
    }
  }, [notify]);
}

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

/** 管理员改绑用户的站内搜索选择器（替代浏览器原生输入弹窗）。 */
function UserPickerDialog({
  title,
  initialUserId,
  allowUnbind,
  onClose,
  onConfirm,
}: {
  title: string;
  initialUserId: number | null;
  allowUnbind: boolean;
  onClose: () => void;
  onConfirm: (userId: number | null) => void;
}) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  // undefined = 尚未选择；null = 解除绑定；number = 绑定到该用户
  const [selected, setSelected] = useState<number | null | undefined>(initialUserId ?? undefined);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "8" });
        if (q.trim()) params.set("q", q.trim());
        const res = await fetch(`/api/admin/users?${params.toString()}`, { headers: adminAuthHeaders() });
        const data = (await res.json().catch(() => ({}))) as { users?: AdminUser[] };
        if (!cancelled) setUsers(res.ok ? data.users ?? [] : []);
      } catch {
        if (!cancelled) setUsers([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [q]);

  const trimmed = q.trim();
  const directId = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  const showDirect = Number.isSafeInteger(directId) && directId > 0 && !users.some((u) => u.id === directId);

  return (
    <Dialog label={title} onClose={onClose} className="max-w-[420px]">
      <div className="panel space-y-3 p-4 text-[13px]">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-950">
          <UserRound size={14} className="text-accent" /> {title}
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 focus-within:border-accent">
          <Search size={13} className="shrink-0 text-ink-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("搜索用户名或输入用户 ID")}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-ink-950 outline-none"
          />
        </label>
        <div className="max-h-[220px] space-y-1 overflow-y-auto">
          {loading && <div className="py-2 text-[12px] text-ink-500">{t("搜索中…")}</div>}
          {!loading && users.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => setSelected(u.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] ${selected === u.id ? "border-accent bg-brand-subtle text-ink-950" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100"}`}
            >
              <span className="min-w-0 truncate font-medium">#{u.id} {u.name || u.username}</span>
              <span className="shrink-0 font-mono text-[11px] text-ink-500">@{u.username}</span>
            </button>
          ))}
          {!loading && showDirect && (
            <button
              type="button"
              onClick={() => setSelected(directId)}
              className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12px] ${selected === directId ? "border-accent bg-brand-subtle text-ink-950" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100"}`}
            >
              <span className="font-medium">{t("直接绑定用户 #{id}", { id: directId })}</span>
            </button>
          )}
          {!loading && users.length === 0 && !showDirect && (
            <div className="py-2 text-center text-[12px] text-ink-500">{t("没有匹配的用户")}</div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-3">
          <div className="text-[11px] text-ink-500">
            {selected === null
              ? t("将解除用户绑定")
              : selected !== undefined
                ? t("已选择用户 #{id}", { id: selected })
                : t("请选择要绑定的用户")}
          </div>
          <div className="flex gap-2">
            {allowUnbind && (
              <button
                type="button"
                onClick={() => setSelected(null)}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium ${selected === null ? "border-accent bg-brand-subtle text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100"}`}
              >
                {t("解除绑定")}
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
              {t("取消")}
            </button>
            <button
              type="button"
              disabled={selected === undefined}
              onClick={() => { if (selected !== undefined) onConfirm(selected); }}
              className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
            >
              {t("确认")}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** 个人自助视图：普通登录用户即可使用，只走 /api/me/bot-tokens（登录 Cookie）。 */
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
      if (alive.current) {
        setTokens(data.tokens ?? []);
        setError(null);
      }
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
      if (!res.ok || typeof data?.token !== "string") {
        notify(data?.error ?? t("生成失败"));
        return;
      }
      setFresh({ token: data.token, action: "create" });
      notify(t("Bot token 已生成，请立刻复制并保存；明文只显示这一次"));
      void load();
    } catch {
      notify(t("网络异常，生成失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, name, notify, path]);

  const rotate = useCallback(async (id: number) => {
    setBusy(`rotate-${id}`);
    try {
      const res = await fetch(`${path}/${id}/rotate`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok || typeof data?.token !== "string") {
        notify(data?.error ?? t("轮换失败"));
        return;
      }
      setFresh({ token: data.token, action: "rotate" });
      notify(t("Bot token 已轮换，请立刻复制并保存；旧 token 立即失效"));
      void load();
    } catch {
      notify(t("网络异常，轮换失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, notify, path]);

  const revoke = useCallback(async (id: number) => {
    setBusy(`revoke-${id}`);
    try {
      const res = await fetch(`${path}/${id}/revoke`, { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        notify(data?.error ?? t("撤销失败"));
        return;
      }
      notify(t("已撤销"));
      setFresh(null);
      void load();
    } catch {
      notify(t("网络异常，撤销失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, notify, path]);

  const runConfirm = useCallback(() => {
    if (!confirm) return;
    const { kind, item } = confirm;
    setConfirm(null);
    if (kind === "rotate") void rotate(item.id);
    else void revoke(item.id);
  }, [confirm, revoke, rotate]);

  return (
    <>
      <fieldset disabled={busy !== null} className="min-w-0 space-y-4">
        <Toast2 msg={toast} />
        <PageHeading
          eyebrow={t("个人 Bot 接入")}
          title={t("零部署接入 Muse")}
          description={t("登录即可自助生成 Token，复制提示词贴给 Muse 就能拉取，无需代建。")}
        />

        <section className="panel space-y-4 p-5">
          <div className="settings-section-title">
            <KeyRound size={14} className="text-accent" /> {t("生成 Bot Token")}
          </div>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("每个账号最多 3 个有效 Token；明文只在生成或轮换时显示一次，数据库只存 sha256 摘要。")}
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("我的个人 Bot")}
              className="min-w-[180px] flex-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => void create()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
            >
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
              <p className="leading-relaxed text-ink-700">
                {t("刚生成的 Token 只显示这一次，请立刻复制并贴进下面提示词里的 RADAR_BOT_TOKEN。")}
              </p>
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

          {loading ? (
            <div className="text-[12px] text-ink-500">{t("加载中…")}</div>
          ) : (
            <div className="divide-y divide-ink-100">
              {tokens.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-900">
                      <span>{item.name || t("未命名")}</span>
                      <code className="font-mono text-ink-500">{item.tokenMask}</code>
                      <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-[11px] text-accent">{t("我的账号")}</span>
                      {item.revoked && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-500">{t("已撤销")}</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-500">{item.createdAt.replace("T", " ").slice(0, 19)}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "rotate", item })}
                      disabled={item.revoked}
                      className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-40"
                    >
                      {busy === `rotate-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />} {t("轮换")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "revoke", item })}
                      disabled={item.revoked}
                      className="inline-flex items-center gap-1 rounded border border-ink-200 px-2 py-1 text-[12px] font-medium text-alert hover:bg-ink-100 disabled:opacity-40"
                    >
                      {busy === `revoke-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />} {t("撤销")}
                    </button>
                  </div>
                </div>
              ))}
              {tokens.length === 0 && <div className="py-4 text-center text-[12px] text-ink-500">{t("还没有 Bot token，先生成一个。")}</div>}
            </div>
          )}
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title">
            <Wand2 size={14} className="text-accent" /> {t("接入提示词")}
          </div>
          <select
            value={channel}
            onChange={(e) => setChannel(isWebhookChannelType(e.target.value) ? e.target.value : "generic")}
            aria-label={t("渠道类型")}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
          >
            {WEBHOOK_CHANNEL_TYPES.map((preset) => (
              <option key={preset.key} value={preset.key}>{t(preset.label)} · {t(preset.hint)}</option>
            ))}
          </select>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("提示词已带当前站点地址与所选渠道模板；复制后贴给 Muse，并把刚生成的 Token 填进 RADAR_BOT_TOKEN。")}
          </p>
          <details className="text-[12px]">
            <summary className="cursor-pointer select-none text-ink-500 hover:text-ink-700">{t("查看提示词内容")}</summary>
            <textarea
              readOnly
              rows={10}
              value={prompt}
              aria-label={t("接入提示词")}
              className="mt-2 w-full rounded-lg border border-ink-200 bg-canvas px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-700 outline-none"
            />
          </details>
          <button type="button" onClick={() => void copy(prompt)} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">
            <Copy size={12} /> {t("一键复制给 Muse 的接入提示词")}
          </button>
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title">
            <Code size={14} className="text-accent" /> {t("先拉 3 条试试")}
          </div>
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
          message={confirm.kind === "rotate"
            ? t("轮换后旧 token 立即失效，新 token 只显示一次，继续吗？")
            : t("撤销后旧 token 立即失效，继续吗？")}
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
function AdminBotAccess({ isPublicSite = false }: { isPublicSite?: boolean }) {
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
      const res = await fetch(path, { headers: adminAuthHeaders() });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        if (alive.current) setError(typeof body?.error === "string" ? body.error : t("无法读取 Bot 凭证，请确认已登录管理区"));
        return;
      }
      const data = (await res.json()) as { tokens?: BotTokenView[] };
      if (alive.current) {
        setTokens(data.tokens ?? []);
        setError(null);
      }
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
    if (!raw) {
      setFilterError(null);
      setFilterUserId(null);
      return;
    }
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(n) || n <= 0) {
      setFilterError(t("用户 ID 必须是正整数"));
      return;
    }
    setFilterError(null);
    setFilterUserId(n);
  };

  const create = useCallback(async () => {
    setBusy("create");
    try {
      const res = await fetch(botTokensPath("admin"), {
        method: "POST",
        headers: { "content-type": "application/json", ...adminAuthHeaders() },
        body: JSON.stringify({
          name: name.trim() || t("我的个人 Bot"),
          ...(createUserId !== null ? { userId: createUserId } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok || typeof data?.token !== "string") {
        notify(data?.error ?? t("生成失败"));
        return;
      }
      setFresh({ token: data.token, action: "create" });
      notify(t("Bot token 已生成，请立刻复制并保存；明文只显示这一次"));
      void load();
    } catch {
      notify(t("网络异常，生成失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [createUserId, load, name, notify]);

  const rotate = useCallback(async (id: number) => {
    setBusy(`rotate-${id}`);
    try {
      const res = await fetch(`${botTokensPath("admin")}/${id}/rotate`, { method: "POST", headers: adminAuthHeaders() });
      const data = (await res.json().catch(() => null)) as { token?: string; error?: string } | null;
      if (!res.ok || typeof data?.token !== "string") {
        notify(data?.error ?? t("轮换失败"));
        return;
      }
      setFresh({ token: data.token, action: "rotate" });
      notify(t("Bot token 已轮换，请立刻复制并保存；旧 token 立即失效"));
      void load();
    } catch {
      notify(t("网络异常，轮换失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, notify]);

  const revoke = useCallback(async (id: number) => {
    setBusy(`revoke-${id}`);
    try {
      const res = await fetch(`${botTokensPath("admin")}/${id}/revoke`, { method: "POST", headers: adminAuthHeaders() });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        notify(data?.error ?? t("撤销失败"));
        return;
      }
      notify(t("已撤销"));
      setFresh(null);
      void load();
    } catch {
      notify(t("网络异常，撤销失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, notify]);

  const rebindUser = useCallback(async (item: BotTokenView, userId: number | null) => {
    setBusy(`bind-${item.id}`);
    try {
      const res = await fetch(`${botTokensPath("admin")}/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", ...adminAuthHeaders() },
        body: JSON.stringify({ userId }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        notify(data?.error ?? t("改绑失败"));
        return;
      }
      notify(userId !== null ? t("已绑定到用户 #{id}", { id: userId }) : t("已解除用户绑定"));
      void load();
    } catch {
      notify(t("网络异常，改绑失败，请重试"));
    } finally {
      setBusy(null);
    }
  }, [load, notify]);

  const runConfirm = useCallback(() => {
    if (!confirm) return;
    const { kind, item } = confirm;
    setConfirm(null);
    if (kind === "rotate") void rotate(item.id);
    else void revoke(item.id);
  }, [confirm, revoke, rotate]);

  const runPick = useCallback((userId: number | null) => {
    if (!picker) return;
    const current = picker;
    setPicker(null);
    if (current.mode === "create") {
      setCreateUserId(userId);
      return;
    }
    if (current.item) void rebindUser(current.item, userId);
  }, [picker, rebindUser]);

  return (
    <>
      <fieldset disabled={busy !== null} className="min-w-0 space-y-4">
        <Toast2 msg={toast} />
        <PageHeading
          eyebrow={t("管理审计")}
          title={t("Bot 凭证管理")}
          description={t("管理区凭据视角：跨用户审计、代管与改绑；个人自助入口在「我的」页，使用登录会话。")}
        />

        <section className="panel space-y-4 p-5">
          <div className="settings-section-title">
            <KeyRound size={14} className="text-accent" /> {t("Bot Token")}
          </div>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("token 明文只在生成或轮换时显示一次；数据库只存 sha256 摘要。")}
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("我的个人 Bot")}
              className="min-w-[180px] flex-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => setPicker({ mode: "create", userId: createUserId })}
              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
            >
              <UserRound size={12} /> {createUserId !== null ? t("绑定用户 #{id}", { id: createUserId }) : t("绑定用户（可选）")}
            </button>
            <button
              type="button"
              onClick={() => void create()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
            >
              {busy === "create" ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} {t("生成 Token")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
            <input
              value={filterInput}
              onChange={(e) => setFilterInput(e.target.value)}
              placeholder={t("按用户 ID 筛选")}
              inputMode="numeric"
              className="w-[160px] rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
            />
            <button type="button" onClick={applyFilter} className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">
              <Search size={12} /> {t("筛选")}
            </button>
            {filterUserId !== null && (
              <>
                <span className="text-[11px] text-ink-500">{t("当前只看用户 #{id}", { id: filterUserId })}</span>
                <button
                  type="button"
                  onClick={() => { setFilterInput(""); setFilterUserId(null); setFilterError(null); }}
                  className="text-[11px] text-accent hover:underline"
                >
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

          {loading ? (
            <div className="text-[12px] text-ink-500">{t("加载中…")}</div>
          ) : (
            <div className="divide-y divide-ink-100">
              {tokens.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-900">
                      <span>{item.name || t("未命名")}</span>
                      <code className="font-mono text-ink-500">{item.tokenMask}</code>
                      {item.userId != null ? (
                        <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-[11px] text-accent">
                          {t("用户 #{id}", { id: item.userId })}
                        </span>
                      ) : (
                        <span className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink-500">
                          {isPublicSite ? t("未绑定（不可个性化）") : t("站长默认画像")}
                        </span>
                      )}
                      {item.revoked && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-500">{t("已撤销")}</span>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-500">{item.createdAt.replace("T", " ").slice(0, 19)}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setPicker({ mode: "bind", item, userId: item.userId ?? null })}
                      disabled={item.revoked}
                      className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-40"
                    >
                      {busy === `bind-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <UserRound size={12} />}
                      {item.userId != null ? t("改绑/解绑") : t("绑定用户")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "rotate", item })}
                      disabled={item.revoked}
                      className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-40"
                    >
                      {busy === `rotate-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />} {t("轮换")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "revoke", item })}
                      disabled={item.revoked}
                      className="inline-flex items-center gap-1 rounded border border-ink-200 px-2 py-1 text-[12px] font-medium text-alert hover:bg-ink-100 disabled:opacity-40"
                    >
                      {busy === `revoke-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />} {t("撤销")}
                    </button>
                  </div>
                </div>
              ))}
              {tokens.length === 0 && <div className="py-4 text-center text-[12px] text-ink-500">{t("还没有 Bot token，先生成一个。")}</div>}
            </div>
          )}
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title">
            <Bot size={14} className="text-accent" /> {t("渠道类型")}
          </div>
          <select
            value={channel}
            onChange={(e) => setChannel(isWebhookChannelType(e.target.value) ? e.target.value : "generic")}
            aria-label={t("渠道类型")}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
          >
            {WEBHOOK_CHANNEL_TYPES.map((preset) => (
              <option key={preset.key} value={preset.key}>{t(preset.label)} · {t(preset.hint)}</option>
            ))}
          </select>
          <p className="text-[12px] leading-relaxed text-ink-500">{t("选择后，接入提示词第 4 步会带上该渠道的预置模板。")}</p>
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title">
            <Wand2 size={14} className="text-accent" /> {t("接入提示词")}
          </div>
          <textarea
            readOnly
            rows={12}
            value={prompt}
            aria-label={t("接入提示词")}
            className="w-full rounded-lg border border-ink-200 bg-canvas px-2.5 py-2 font-mono text-[11px] leading-relaxed text-ink-700 outline-none"
          />
          <button type="button" onClick={() => void copy(prompt)} className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">
            <Copy size={12} /> {t("复制接入提示词")}
          </button>
        </section>

        <section className="panel space-y-3 p-5">
          <div className="settings-section-title">
            <Link2 size={14} className="text-accent" /> {t("端点地址")}
          </div>
          <AddressRow label={t("Feed 地址")} value={feed} onCopy={() => void copy(feed)} />
          <AddressRow label={t("曝光上报")} value={exposures} onCopy={() => void copy(exposures)} />
          <AddressRow label={t("偏好查询")} value={preferences} onCopy={() => void copy(preferences)} />
          <AddressRow label={t("反馈同步")} value={feedback} onCopy={() => void copy(feedback)} />
          <AddressRow label={t("WebSocket 地址")} value={ws} onCopy={() => void copy(ws)} />
          <p className="text-[12px] leading-relaxed text-ink-500">{t("/api/push/ws 只认登录会话 Cookie，不能用 bot token 连。")}</p>
          <div className="flex items-center gap-1.5 border-t border-ink-100 pt-3 text-[11px] text-ink-500">
            <Check size={12} className="text-deal" /> {t("拉取接口支持 ?sort=score&personal=1 输出雷达加权分；发送后调曝光接口回传，网页/日报/Bot 共用同一份画像。")}
          </div>
        </section>

        <p className="flex items-center gap-1.5 text-[11px] text-ink-500">
          <Code size={12} /> {t("详情见站点文档《Webhook 渠道模板与个人 Bot 接入》。")}
        </p>
      </fieldset>
      {confirm && (
        <ConfirmDialog
          title={confirm.kind === "rotate" ? t("轮换 Token") : t("撤销 Token")}
          message={confirm.kind === "rotate"
            ? t("轮换后旧 token 立即失效，新 token 只显示一次，继续吗？")
            : t("撤销后旧 token 立即失效，继续吗？")}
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
export function BotAccessPanel({ mode = "personal", isPublicSite = false }: { mode?: "personal" | "admin"; isPublicSite?: boolean }) {
  return mode === "admin" ? <AdminBotAccess isPublicSite={isPublicSite} /> : <PersonalBotAccess />;
}
