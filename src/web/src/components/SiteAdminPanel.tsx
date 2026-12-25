import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Megaphone, ShieldCheck, Ticket, Users } from "lucide-react";
import { adminFetch, adminJsonHeaders } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import { BotAccessPanel } from "./BotAccessPanel.tsx";
import { Dialog } from "./Dialog.tsx";
import { SiteAccessTab } from "./site/SiteAccessTab.tsx";
import { SiteAnnouncementsTab } from "./site/SiteAnnouncementsTab.tsx";
import { SiteInvitesTab } from "./site/SiteInvitesTab.tsx";
import { SiteUsersTab } from "./site/SiteUsersTab.tsx";
import type {
  Access,
  AdminUser,
  BuildInfo,
  FeedToken,
  Invite,
  Onboarding,
  UpdateCheck,
  UpdateJob,
} from "./site/siteTypes.ts";

type SiteSubTab = "access" | "users" | "invites" | "bot" | "announcements";
const PAGE_SIZE = 50;

function readInitialSiteSubTab(isPublicSite: boolean): SiteSubTab {
  if (typeof window === "undefined") return "access";
  const hash = window.location.hash;
  const q = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  const section = new URLSearchParams(q).get("section");
  if (section === "bot") return "bot";
  if (section === "announcements") return "announcements";
  if (section === "users" || section === "access") return section;
  if (isPublicSite && section === "invites") return "invites";
  return "access";
}

export function SiteAdminPanel({
  onPublicConfigChange,
  siteMode = "public",
  channelsSlot,
}: {
  onPublicConfigChange?: () => void;
  siteMode?: "selfhost" | "public";
  channelsSlot?: ReactNode;
}) {
  const isPublicSite = siteMode === "public";
  const [subTab, setSubTab] = useState<SiteSubTab>(() => readInitialSiteSubTab(isPublicSite));
  const [access, setAccess] = useState<Access | null>(null);
  const [onboarding, setOnboarding] = useState<Onboarding | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const [hostCmd, setHostCmd] = useState("");
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [job, setJob] = useState<UpdateJob | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [feedToken, setFeedToken] = useState<FeedToken | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [userStatus, setUserStatus] = useState<"all" | "active" | "disabled">("all");
  const [userProvider, setUserProvider] = useState<"all" | "local" | "github" | "linuxdo">("all");
  const [userPage, setUserPage] = useState(0);
  const [userTotal, setUserTotal] = useState(0);
  const [confirmInvite, setConfirmInvite] = useState<Invite | null>(null);
  const [confirmBan, setConfirmBan] = useState<AdminUser | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminUser | null>(null);

  const notify = useCallback((m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 2600);
  }, []);

  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopPoll = useCallback(() => {
    if (pollTimer.current !== null) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);
  useEffect(() => stopPoll, [stopPoll]);

  useEffect(() => {
    if (!isPublicSite && subTab === "invites") {
      setSubTab("access");
    }
  }, [isPublicSite, subTab]);

  // 登录弹窗的「前往开启登录」在管理区已解锁时用事件直达子页签（不依赖重挂载）
  useEffect(() => {
    const onSection = (event: Event) => {
      const section = (event as CustomEvent<string>).detail;
      if (section === "access" || section === "users" || (isPublicSite && section === "invites")) setSubTab(section);
    };
    window.addEventListener("radar-site-section", onSection);
    return () => window.removeEventListener("radar-site-section", onSection);
  }, [isPublicSite]);

  const loadAll = useCallback(async () => {
    const [ov, inv, feed] = await Promise.all([
      adminFetch("/api/admin/overview").then((r) => (r.ok ? r.json() : null)),
      isPublicSite ? adminFetch("/api/admin/invites").then((r) => (r.ok ? r.json() : null)) : Promise.resolve(null),
      adminFetch("/api/admin/site-feed-token").then((r) => (r.ok ? r.json() : null)),
    ]);
    if (feed) setFeedToken(feed as FeedToken);
    if (ov) {
      setAccess(ov.access as Access);
      setOnboarding(ov.onboarding as Onboarding);
      setBuild(ov.build as BuildInfo);
      setHostCmd(String(ov.hostUpdateCommand ?? ""));
    }
    if (inv) setInvites((inv.codes ?? []) as Invite[]);
  }, [isPublicSite]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  const usersReq = useRef(0);
  const fetchUsers = useCallback(async () => {
    const seq = ++usersReq.current;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(userPage * PAGE_SIZE) });
    const q = userQuery.trim();
    if (q) params.set("q", q);
    if (userStatus !== "all") params.set("disabled", userStatus === "disabled" ? "1" : "0");
    if (userProvider !== "all") params.set("provider", userProvider);
    const res = await adminFetch("/api/admin/users?" + params.toString());
    if (!res.ok || seq !== usersReq.current) return;
    const data = (await res.json().catch(() => ({}))) as { users?: AdminUser[]; total?: number };
    if (seq !== usersReq.current) return;
    setUsers(data.users ?? []);
    setUserTotal(data.total ?? 0);
  }, [userPage, userQuery, userStatus, userProvider]);

  useEffect(() => {
    const timer = setTimeout(() => void fetchUsers(), 250);
    return () => clearTimeout(timer);
  }, [fetchUsers]);

  const patchAccess = async (patch: Partial<Access>): Promise<Access | null> => {
    const res = await adminFetch("/api/admin/access", { method: "PATCH", headers: adminJsonHeaders(), body: JSON.stringify(patch) });
    const data = (await res.json().catch(() => ({}))) as { access?: Access; error?: string };
    if (!res.ok) { notify(data.error ?? t("保存失败")); return null; }
    const next = data.access ?? null;
    setAccess(next);
    onPublicConfigChange?.();
    notify(t("已保存"));
    return next;
  };

  const saveOnboarding = async (patch: Record<string, unknown>): Promise<Onboarding | null> => {
    const res = await adminFetch("/api/admin/onboarding", { method: "PATCH", headers: adminJsonHeaders(), body: JSON.stringify(patch) });
    const data = (await res.json().catch(() => ({}))) as { onboarding?: Onboarding; error?: string };
    if (!res.ok) { notify(data.error ?? t("保存失败")); return null; }
    const next = data.onboarding ?? null;
    setOnboarding(next);
    onPublicConfigChange?.();
    notify(t("已保存"));
    return next;
  };

  const deleteInvite = async (v: Invite) => {
    const res = await adminFetch("/api/admin/invites/" + v.id, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { codes?: Invite[]; error?: string };
    if (!res.ok) return notify(data.error ?? t("删除失败"));
    if (data.codes) setInvites(data.codes);
    setConfirmInvite(null);
  };

  const backPageIfLast = (removed: boolean) => {
    if (removed && users.length === 1 && userPage > 0) setUserPage(userPage - 1);
    else void fetchUsers();
  };

  const toggleUserDisabled = async (u: AdminUser) => {
    const res = await fetch("/api/admin/users/" + u.id, { method: "PATCH", headers: adminJsonHeaders(), body: JSON.stringify({ disabled: u.disabled !== 1 }) });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) return notify(data.error ?? t("操作失败"));
    setConfirmBan(null);
    notify(u.disabled === 1 ? t("已解封") : t("已封禁"));
    backPageIfLast(u.disabled !== 1 && userStatus === "active");
  };

  const revokeUserSessions = async (u: AdminUser) => {
    const res = await adminFetch("/api/admin/users/" + u.id + "/revoke-sessions", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { revokedSessions?: number; error?: string };
    if (!res.ok) return notify(data.error ?? t("操作失败"));
    notify(t("已踢下线"));
    void fetchUsers();
  };

  const deleteUser = async (u: AdminUser) => {
    const res = await adminFetch("/api/admin/users/" + u.id, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) return notify(data.error ?? t("删除失败"));
    setConfirmDelete(null);
    notify(t("已删除用户"));
    backPageIfLast(true);
  };

  const pollJob = useCallback(() => {
    stopPoll();
    let n = 0;
    const timer = setInterval(async () => {
      n += 1;
      const res = await adminFetch("/api/admin/update/status");
      if (res.ok) {
        const data = (await res.json()) as { job: UpdateJob | null };
        setJob(data.job);
        if (data.job && data.job.status !== "running") {
          clearInterval(timer);
          if (pollTimer.current === timer) pollTimer.current = null;
          notify(data.job.status === "done" ? t("更新完成") : t("更新失败：") + (data.job.error ?? ""));
        }
      }
      if (n > 100) {
        clearInterval(timer);
        if (pollTimer.current === timer) pollTimer.current = null;
      }
    }, 2000);
    pollTimer.current = timer;
  }, [notify, stopPoll]);

  const runCheck = async () => {
    setBusy("check");
    try {
      const res = await adminFetch("/api/admin/update/check");
      const data = (await res.json().catch(() => ({}))) as UpdateCheck & { error?: string };
      if (!res.ok) return notify(data.error ?? t("检查失败"));
      setCheck(data);
      notify(data.available ? t("发现 {n} 个新提交", { n: data.behind }) : t("已是最新"));
    } finally { setBusy(null); }
  };

  const runUpdate = async () => {
    setBusy("update");
    try {
      const res = await adminFetch("/api/admin/update/run", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { job?: UpdateJob; error?: string };
      if (!res.ok) return notify(data.error ?? t("启动失败"));
      setJob(data.job ?? null);
      pollJob();
    } finally { setBusy(null); }
  };

  const tabItems: { key: SiteSubTab; label: string; icon: typeof ShieldCheck }[] = [
    { key: "access", label: t("访问控制"), icon: ShieldCheck },
    { key: "users", label: t("用户 ({n})", { n: userTotal }), icon: Users },
    ...(isPublicSite
      ? [{ key: "invites" as const, label: t("邀请码 ({n})", { n: invites.length }), icon: Ticket }]
      : []),
    { key: "bot", label: t("Bot 审计"), icon: Bot },
    { key: "announcements", label: t("公告与更新"), icon: Megaphone },
  ];

  return (
    <div className="admin-panel space-y-4">
      {msg && (
        <div className="toast-enter fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-lg border border-ink-700 bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid">
          {msg}
        </div>
      )}

      <nav className="subnav-tabs no-scrollbar" role="tablist" aria-label={t("站点设置导航")}>
        {tabItems.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={subTab === item.key}
            onClick={() => setSubTab(item.key)}
          >
            <item.icon size={13} className={subTab === item.key ? "text-accent" : "text-ink-400"} aria-hidden="true" />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {subTab === "access" && (
        <SiteAccessTab
          isPublicSite={isPublicSite}
          access={access}
          feedToken={feedToken}
          busy={busy}
          channelsSlot={channelsSlot}
          onSaveAccess={patchAccess}
          onFeedTokenChange={setFeedToken}
          onNotify={notify}
          onOpenUsers={() => setSubTab("users")}
        />
      )}

      {subTab === "users" && (
        <SiteUsersTab
          users={users}
          userTotal={userTotal}
          userQuery={userQuery}
          userStatus={userStatus}
          userProvider={userProvider}
          userPage={userPage}
          busy={busy}
          onQueryChange={setUserQuery}
          onStatusChange={setUserStatus}
          onProviderChange={setUserProvider}
          onPageChange={setUserPage}
          onToggleDisabled={toggleUserDisabled}
          onRevokeSessions={revokeUserSessions}
          onAskBan={setConfirmBan}
          onAskDelete={setConfirmDelete}
          onRefreshUsers={() => void fetchUsers()}
          onSetBusy={setBusy}
          onNotify={notify}
        />
      )}

      {subTab === "invites" && isPublicSite && (
        <SiteInvitesTab
          invites={invites}
          busy={busy}
          onSetInvites={setInvites}
          onAskDelete={setConfirmInvite}
          onSetBusy={setBusy}
          onNotify={notify}
        />
      )}

      {subTab === "bot" && <BotAccessPanel mode="admin" isPublicSite={isPublicSite} embedded />}

      {subTab === "announcements" && (
        <SiteAnnouncementsTab
          onboarding={onboarding}
          build={build}
          hostCmd={hostCmd}
          check={check}
          job={job}
          busy={busy}
          onSaveOnboarding={saveOnboarding}
          onCheckUpdate={runCheck}
          onRunUpdate={runUpdate}
        />
      )}

      {confirmInvite && (
        <Dialog label={t("删除邀请码")} onClose={() => setConfirmInvite(null)} className="max-w-[380px]">
          <div className="panel space-y-3 p-4 text-[13px]">
            <p className="text-ink-800">{t("删除邀请码 {code}？已生成的核销记录也会一起失效。", { code: confirmInvite.code })}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmInvite(null)} className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">{t("取消")}</button>
              <button type="button" onClick={() => void deleteInvite(confirmInvite)} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">{t("确认删除")}</button>
            </div>
          </div>
        </Dialog>
      )}
      {confirmBan && (
        <Dialog label={t("封禁用户")} onClose={() => setConfirmBan(null)} className="max-w-[380px]">
          <div className="panel space-y-3 p-4 text-[13px]">
            <p className="text-ink-800">{t("封禁 {name}？会立即清掉其登录态并停止个人推送。", { name: confirmBan.name ?? confirmBan.username })}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmBan(null)} className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">{t("取消")}</button>
              <button type="button" onClick={() => void toggleUserDisabled(confirmBan)} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">{t("确认封禁")}</button>
            </div>
          </div>
        </Dialog>
      )}
      {confirmDelete && (
        <Dialog label={t("删除用户")} onClose={() => setConfirmDelete(null)} className="max-w-[380px]">
          <div className="panel space-y-3 p-4 text-[13px]">
            <p className="text-ink-800">{t("删除 {name}？会连同其收藏、推送配置、会话等全部数据一起删除，无法恢复。", { name: confirmDelete.name ?? confirmDelete.username })}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(null)} className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100">{t("取消")}</button>
              <button type="button" onClick={() => void deleteUser(confirmDelete)} className="rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover">{t("确认删除")}</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
