import { useState } from "react";
import { Ban, Check, KeyRound, Loader2, LogOut, Trash2, Users } from "lucide-react";
import { adminJsonHeaders } from "../../lib/api.ts";
import { t } from "../../lib/i18n.ts";
import type { AdminUser } from "./siteTypes.ts";

const PAGE_SIZE = 50;

/** 用户管理页签（公开站与自建站均可用）：搜索筛选、分页、封禁/踢下线/删号/改密、创建本地账号。 */
export function SiteUsersTab({
  users,
  userTotal,
  userQuery,
  userStatus,
  userProvider,
  userPage,
  busy,
  onQueryChange,
  onStatusChange,
  onProviderChange,
  onPageChange,
  onToggleDisabled,
  onRevokeSessions,
  onAskBan,
  onAskDelete,
  onRefreshUsers,
  onSetBusy,
  onNotify,
}: {
  users: AdminUser[];
  userTotal: number;
  userQuery: string;
  userStatus: "all" | "active" | "disabled";
  userProvider: "all" | "local" | "github" | "linuxdo";
  userPage: number;
  busy: string | null;
  onQueryChange: (q: string) => void;
  onStatusChange: (s: "all" | "active" | "disabled") => void;
  onProviderChange: (p: "all" | "local" | "github" | "linuxdo") => void;
  onPageChange: (p: number) => void;
  onToggleDisabled: (u: AdminUser) => Promise<void>;
  onRevokeSessions: (u: AdminUser) => Promise<void>;
  onAskBan: (u: AdminUser) => void;
  onAskDelete: (u: AdminUser) => void;
  onRefreshUsers: () => void;
  onSetBusy: (b: string | null) => void;
  onNotify: (msg: string) => void;
}) {
  const [localName, setLocalName] = useState("");
  const [localPass, setLocalPass] = useState("");
  const [resetFor, setResetFor] = useState<number | null>(null);
  const [resetRevoke, setResetRevoke] = useState(true);
  const [resetPass, setResetPass] = useState("");
  const [issued, setIssued] = useState<string | null>(null);

  return (
    <section className="panel space-y-3 p-5">
      <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
        <Users size={14} className="text-accent" /> {t("已注册用户（{n}）", { n: userTotal })}
      </div>
      <p className="text-[12px] leading-relaxed text-ink-500">
        {t("封禁会同时清掉该用户的登录态；个人 Bot 推送也会随之停用。本地账号没有第三方授权，只能由管理员在这里创建。")}
      </p>

      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <input
          value={userQuery}
          onChange={(e) => { onQueryChange(e.target.value); onPageChange(0); }}
          placeholder={t("搜索用户名或昵称")}
          className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent sm:w-[220px]"
        />
        <select
          value={userStatus}
          onChange={(e) => { onStatusChange(e.target.value as "all" | "active" | "disabled"); onPageChange(0); }}
          className="rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
        >
          <option value="all">{t("全部状态")}</option>
          <option value="active">{t("正常")}</option>
          <option value="disabled">{t("已封禁")}</option>
        </select>
        <select
          value={userProvider}
          onChange={(e) => { onProviderChange(e.target.value as "all" | "local" | "github" | "linuxdo"); onPageChange(0); }}
          className="rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-900 outline-none focus:border-accent"
        >
          <option value="all">{t("全部来源")}</option>
          <option value="local">{t("本地")}</option>
          <option value="github">GitHub</option>
          <option value="linuxdo">LINUX DO</option>
        </select>
        <span className="text-ink-500">{t("共 {n} 位用户", { n: userTotal })}</span>
      </div>

      <div className="divide-y divide-ink-100 rounded-lg bg-canvas px-3">
        {users.length === 0 && <div className="py-4 text-center text-[12px] text-ink-500">{t("暂无匹配的用户")}</div>}
        {users.map((u) => (
          <div key={u.id} className="flex flex-wrap items-center gap-2 py-2.5 text-[12px]">
            <span className="font-medium text-ink-900">{u.name ?? u.username}</span>
            <span className="font-mono text-ink-500">@{u.username}</span>
            {u.provider === "local" ? (
              <span className="rounded bg-brand-subtle px-1.5 py-0.5 text-accent">{t("本地")}</span>
            ) : u.provider === "github" ? (
              <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-700">GitHub</span>
            ) : (
              <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-700">TL{u.trust_level}</span>
            )}
            <span className="text-ink-500">{t("收藏 {s} · 屏蔽 {h}", { s: u.starred, h: u.hidden })}</span>
            {u.push_enabled > 0 && <span className="rounded bg-deal-subtle px-1.5 py-0.5 text-deal">{t("已开推送")}</span>}
            <span className="text-ink-400">{t("会话 {n}", { n: u.active_sessions })}</span>
            <span className="text-ink-400">{t("最近 {date}", { date: u.last_login_at.slice(0, 10) })}</span>
            {u.disabled === 1 && <span className="rounded bg-alert-subtle px-1.5 py-0.5 text-alert">{t("已封禁")}</span>}

            <button
              type="button"
              onClick={() => {
                setResetFor(resetFor === u.id ? null : u.id);
                setResetPass("");
                setIssued(null);
                setResetRevoke(true);
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-ink-600 hover:bg-surface"
            >
              <KeyRound size={11} /> {t("重置密码")}
            </button>
            <button
              type="button"
              onClick={() => void onRevokeSessions(u)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-ink-600 hover:bg-surface"
            >
              <LogOut size={11} /> {t("踢下线")}
            </button>
            <button
              type="button"
              onClick={() => onAskDelete(u)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-alert hover:bg-surface"
            >
              <Trash2 size={11} /> {t("删除用户")}
            </button>
            <button
              type="button"
              onClick={() => (u.disabled === 1 ? void onToggleDisabled(u) : onAskBan(u))}
              className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-ink-600 hover:bg-surface"
            >
              {u.disabled === 1 ? <Check size={11} /> : <Ban size={11} />}
              {u.disabled === 1 ? t("解封") : t("封禁")}
            </button>

            {resetFor === u.id && (
              <div className="flex w-full flex-wrap items-center gap-2 rounded-md bg-surface px-2.5 py-2">
                <input
                  value={resetPass}
                  onChange={(e) => setResetPass(e.target.value)}
                  placeholder={t("新密码（留空则生成一次性密码）")}
                  maxLength={128}
                  className="w-full rounded border border-ink-200 bg-surface px-2 py-1 font-mono text-[12px] text-ink-950 outline-none focus:border-accent sm:w-[220px]"
                />
                <label className="inline-flex items-center gap-1 text-[12px] text-ink-700">
                  <input type="checkbox" checked={resetRevoke} onChange={(e) => setResetRevoke(e.target.checked)} />
                  {t("重置后强制下线")}
                </label>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    onSetBusy("reset-password");
                    try {
                      const res = await fetch("/api/admin/users/" + u.id + "/password", {
                        method: "POST",
                        headers: adminJsonHeaders(),
                        body: JSON.stringify({ ...(resetPass ? { password: resetPass } : {}), revokeSessions: resetRevoke }),
                      });
                      const data = (await res.json().catch(() => ({}))) as { password?: string; revokedSessions?: number; error?: string };
                      if (!res.ok) return onNotify(data.error ?? t("重置失败"));
                      setIssued(data.password ?? (data.revokedSessions ? t("已重置，该用户的其他会话已退出") : t("已重置，旧密码立即失效")));
                      setResetPass("");
                    } finally {
                      onSetBusy(null);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
                >
                  {busy === "reset-password" ? <Loader2 size={11} className="animate-spin" /> : <KeyRound size={11} />} {t("确认重置")}
                </button>
                {issued && <code className="rounded bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-deal">{issued}</code>}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-600">
        <span>{t("第 {page} / {pages} 页", { page: userPage + 1, pages: Math.max(1, Math.ceil(userTotal / PAGE_SIZE)) })}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={userPage <= 0}
            onClick={() => onPageChange(Math.max(0, userPage - 1))}
            className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
          >
            {t("上一页")}
          </button>
          <button
            type="button"
            disabled={(userPage + 1) * PAGE_SIZE >= userTotal}
            onClick={() => onPageChange(userPage + 1)}
            className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
          >
            {t("下一页")}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2 border-t border-ink-100 pt-3">
        <div className="w-full text-[13px] font-semibold text-ink-800">{t("新建本地账号")}</div>
        <label className="block w-full sm:w-auto">
          <span className="block text-[12px] text-ink-600">{t("本地账号用户名")}</span>
          <input
            value={localName}
            onChange={(e) => setLocalName(e.target.value)}
            placeholder="member-01"
            maxLength={32}
            className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-accent sm:w-[160px]"
          />
        </label>
        <label className="block w-full sm:w-auto">
          <span className="block text-[12px] text-ink-600">{t("初始密码")}</span>
          <input
            value={localPass}
            onChange={(e) => setLocalPass(e.target.value)}
            placeholder={t("至少 8 位")}
            maxLength={128}
            className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-accent sm:w-[180px]"
          />
        </label>
        <button
          type="button"
          disabled={busy !== null || !localName.trim() || localPass.length < 8}
          onClick={async () => {
            onSetBusy("create-local");
            try {
              const res = await fetch("/api/admin/users/local", {
                method: "POST",
                headers: adminJsonHeaders(),
                body: JSON.stringify({ username: localName.trim(), password: localPass }),
              });
              const data = (await res.json().catch(() => ({}))) as { error?: string };
              if (!res.ok) return onNotify(data.error ?? t("创建失败"));
              onNotify(t("已创建本地账号 {name}", { name: localName.trim() }));
              setLocalName("");
              setLocalPass("");
              onRefreshUsers();
            } finally {
              onSetBusy(null);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
        >
          {busy === "create-local" ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} {t("创建本地账号")}
        </button>
      </div>
    </section>
  );
}
