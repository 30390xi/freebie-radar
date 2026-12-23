import { useState } from "react";
import { Copy, Loader2, Ticket } from "lucide-react";
import { adminJsonHeaders } from "../../lib/api.ts";
import { t } from "../../lib/i18n.ts";
import type { Invite } from "./siteTypes.ts";

/** 邀请码管理页签（仅 public 模式可见）。 */
export function SiteInvitesTab({
  invites,
  busy,
  onSetInvites,
  onAskDelete,
  onSetBusy,
  onNotify,
}: {
  invites: Invite[];
  busy: string | null;
  onSetInvites: (next: Invite[]) => void;
  onAskDelete: (v: Invite) => void;
  onSetBusy: (b: string | null) => void;
  onNotify: (msg: string) => void;
}) {
  const [inviteCount, setInviteCount] = useState(5);
  const [inviteUses, setInviteUses] = useState(1);
  const [inviteDays, setInviteDays] = useState(0);
  const [inviteNote, setInviteNote] = useState("");

  return (
    <section className="panel space-y-3 p-5">
      <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
        <Ticket size={14} className="text-accent" /> {t("邀请码")}
      </div>
      <p className="text-[12px] leading-relaxed text-ink-500">
        {t("为新用户生成邀请码，可设置使用次数与有效期；已有账号无需重复注册。")}
      </p>

      <div className="flex flex-wrap items-end gap-2">
        {[
          { label: t("数量"), value: inviteCount, set: setInviteCount, max: 50 },
          { label: t("每码可用次数"), value: inviteUses, set: setInviteUses, max: 10000 },
          { label: t("有效天数（0=永久）"), value: inviteDays, set: setInviteDays, max: 3650 },
        ].map((f) => (
          <label key={f.label} className="block">
            <span className="block text-[12px] text-ink-600">{f.label}</span>
            <input
              type="number"
              min={0}
              max={f.max}
              value={f.value}
              onChange={(e) => f.set(Number(e.target.value))}
              className="mt-1 w-[110px] rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
            />
          </label>
        ))}
        <label className="min-w-[140px] flex-1">
          <span className="block text-[12px] text-ink-600">{t("备注")}</span>
          <input
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder={t("例如：群友第一批")}
            className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
          />
        </label>
        <button
          type="button"
          disabled={busy !== null}
          onClick={async () => {
            onSetBusy("invite");
            try {
              const res = await fetch("/api/admin/invites", {
                method: "POST",
                headers: adminJsonHeaders(),
                body: JSON.stringify({ count: inviteCount, maxUses: inviteUses, expiresDays: inviteDays, note: inviteNote }),
              });
              const data = (await res.json()) as { codes?: Invite[]; created?: { code: string }[] };
              if (data.codes) onSetInvites(data.codes);
              if (data.created?.length) onNotify(t("已生成 {n} 个邀请码", { n: data.created.length }));
              setInviteNote("");
            } finally {
              onSetBusy(null);
            }
          }}
          className="inline-flex items-center gap-1 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
        >
          {busy === "invite" && <Loader2 size={12} className="animate-spin" />} {t("生成")}
        </button>
      </div>

      <div className="divide-y divide-ink-100 rounded-lg bg-canvas px-3">
        {invites.length === 0 && <div className="py-4 text-center text-[12px] text-ink-500">{t("还没有邀请码")}</div>}
        {invites.map((v) => (
          <div key={v.id} className="flex flex-wrap items-center gap-2 py-2.5 text-[12px]">
            <code className="font-mono font-medium text-ink-900">{v.code}</code>
            <span className="text-ink-500">{v.used_count}/{v.max_uses}</span>
            {v.note && <span className="text-ink-500">· {v.note}</span>}
            {v.expires_at && <span className="text-ink-400">{t("· {date} 到期", { date: v.expires_at.slice(0, 10) })}</span>}
            {v.disabled === 1 && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">{t("已停用")}</span>}
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(v.code); onNotify(t("已复制")); } catch { /* ignore */ }
                }}
                className="rounded p-1 text-ink-400 hover:bg-surface hover:text-ink-900"
                title={t("复制")}
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch("/api/admin/invites/" + v.id, {
                    method: "PATCH",
                    headers: adminJsonHeaders(),
                    body: JSON.stringify({ disabled: v.disabled !== 1 }),
                  });
                  if (res.ok) onSetInvites(((await res.json()) as { codes: Invite[] }).codes);
                }}
                className="rounded px-1.5 py-0.5 text-[12px] text-ink-600 hover:bg-surface"
              >
                {v.disabled === 1 ? t("启用") : t("停用")}
              </button>
              <button
                type="button"
                onClick={() => onAskDelete(v)}
                className="rounded px-1.5 py-0.5 text-[12px] text-alert hover:bg-surface"
              >
                {t("删除")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
