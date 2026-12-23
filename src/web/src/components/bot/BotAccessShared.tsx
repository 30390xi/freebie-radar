import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Link2, Loader2, RotateCw, Search, Trash2, UserRound } from "lucide-react";
import { adminFetch } from "../../lib/api.ts";
import { t } from "../../lib/i18n.ts";
import { WEBHOOK_CHANNEL_TYPES, isWebhookChannelType, type WebhookChannelType } from "../../../../shared/webhook-templates.ts";
import { Dialog } from "../Dialog.tsx";

export type BotTokenView = {
  id: number;
  name: string;
  tokenMask: string;
  userId?: number | null;
  createdAt: string;
  revokedAt: string | null;
  revoked: boolean;
  lastUsedAt: string | null;
};

export type AdminUserOption = { id: number; username: string; name?: string | null };
export type FreshToken = { token: string; action: "create" | "rotate" };
export type ConfirmState = { kind: "rotate" | "revoke"; item: BotTokenView };

export function Toast2({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <div role="status" aria-live="polite" className="toast-enter fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-lg border border-ink-700 bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid">
      {msg}
    </div>
  );
}

export function AddressRow({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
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

export function useBotToast() {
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

export function useCopy(notify: (msg: string) => void) {
  return useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(t("已复制"));
    } catch {
      notify(t("复制失败，请手动选中复制"));
    }
  }, [notify]);
}

/** 管理员改绑用户的站内搜索选择器。 */
export function UserPickerDialog({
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
  const [users, setUsers] = useState<AdminUserOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<number | null | undefined>(initialUserId ?? undefined);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "8" });
        if (q.trim()) params.set("q", q.trim());
        const res = await adminFetch(`/api/admin/users?${params.toString()}`);
        const data = (await res.json().catch(() => ({}))) as { users?: AdminUserOption[] };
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
              <span className="font-mono font-medium">#{directId}</span>
            </button>
          )}
          {!loading && users.length === 0 && !showDirect && (
            <div className="py-3 text-center text-[12px] text-ink-500">{t("没有匹配的用户")}</div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-[11px] text-ink-500">
            {selected === null ? t("解除绑定") : selected !== undefined ? t("用户 #{id}", { id: selected }) : t("请选择要绑定的用户")}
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

/** 共享 Token 列表渲染（personal / admin 共用）。 */
export function BotTokenList({
  tokens,
  busy,
  emptyText,
  renderBadge,
  onBind,
  onRotate,
  onRevoke,
}: {
  tokens: BotTokenView[];
  busy: string | null;
  emptyText: string;
  renderBadge: (item: BotTokenView) => ReactNode;
  onBind?: (item: BotTokenView) => void;
  onRotate: (item: BotTokenView) => void;
  onRevoke: (item: BotTokenView) => void;
}) {
  return (
    <div className="divide-y divide-ink-100">
      {tokens.map((item) => (
        <div key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-ink-900">
              <span>{item.name || t("未命名")}</span>
              <code className="font-mono text-ink-500">{item.tokenMask}</code>
              {renderBadge(item)}
              {item.revoked && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-500">{t("已撤销")}</span>}
            </div>
            <div className="mt-0.5 text-[11px] text-ink-500">{item.createdAt.replace("T", " ").slice(0, 19)}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {onBind && (
              <button
                type="button"
                onClick={() => onBind(item)}
                disabled={item.revoked}
                className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-40"
              >
                <UserRound size={12} /> {item.userId != null ? t("改绑/解绑") : t("绑定用户")}
              </button>
            )}
            <button
              type="button"
              onClick={() => onRotate(item)}
              disabled={item.revoked}
              className="inline-flex items-center gap-1 rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-40"
            >
              {busy === `rotate-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <RotateCw size={12} />} {t("轮换")}
            </button>
            <button
              type="button"
              onClick={() => onRevoke(item)}
              disabled={item.revoked}
              className="inline-flex items-center gap-1 rounded border border-ink-200 px-2 py-1 text-[12px] font-medium text-alert hover:bg-ink-100 disabled:opacity-40"
            >
              {busy === `revoke-${item.id}` ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />} {t("撤销")}
            </button>
          </div>
        </div>
      ))}
      {tokens.length === 0 && <div className="py-4 text-center text-[12px] text-ink-500">{emptyText}</div>}
    </div>
  );
}

export function BotChannelSelect({
  value,
  onChange,
}: {
  value: WebhookChannelType;
  onChange: (next: WebhookChannelType) => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(isWebhookChannelType(e.target.value) ? e.target.value : "generic")}
      aria-label={t("渠道类型")}
      className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
    >
      {WEBHOOK_CHANNEL_TYPES.map((preset) => (
        <option key={preset.key} value={preset.key}>{t(preset.label)} · {t(preset.hint)}</option>
      ))}
    </select>
  );
}

export function BotEndpointAddressCard({
  feed,
  exposures,
  preferences,
  feedback,
  ws,
  onCopy,
}: {
  feed: string;
  exposures: string;
  preferences: string;
  feedback: string;
  ws: string;
  onCopy: (text: string) => void;
}) {
  return (
    <section className="panel space-y-3 p-5">
      <div className="settings-section-title">
        <Link2 size={14} className="text-accent" /> {t("端点地址")}
      </div>
      <AddressRow label={t("Feed 地址")} value={feed} onCopy={() => onCopy(feed)} />
      <AddressRow label={t("曝光上报")} value={exposures} onCopy={() => onCopy(exposures)} />
      <AddressRow label={t("偏好查询")} value={preferences} onCopy={() => onCopy(preferences)} />
      <AddressRow label={t("反馈同步")} value={feedback} onCopy={() => onCopy(feedback)} />
      <AddressRow label={t("WebSocket 地址")} value={ws} onCopy={() => onCopy(ws)} />
      <p className="text-[12px] leading-relaxed text-ink-500">{t("/api/push/ws 只认登录会话 Cookie，不能用 bot token 连。")}</p>
      <div className="flex items-center gap-1.5 border-t border-ink-100 pt-3 text-[11px] text-ink-500">
        <Check size={12} className="text-deal" /> {t("拉取接口支持 ?sort=score&personal=1 输出雷达加权分；发送后调曝光接口回传，网页/日报/Bot 共用同一份画像。")}
      </div>
    </section>
  );
}
