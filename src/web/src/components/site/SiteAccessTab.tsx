import { useEffect, useState, type ReactNode } from "react";
import { Copy, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { adminFetch } from "../../lib/api.ts";
import { t } from "../../lib/i18n.ts";
import { DraftSaveBar } from "../DraftSaveBar.tsx";
import type { Access, FeedToken } from "./siteTypes.ts";

/** 访问控制页签：显式草稿 + 保存/取消条；selfhost 自动隐藏注册模式/TL/名额上限；附带站点 Feed Token 与频道配置折叠区。 */
export function SiteAccessTab({
  isPublicSite,
  access,
  feedToken,
  busy,
  channelsSlot,
  onOpenUsers,
  onSaveAccess,
  onFeedTokenChange,
  onNotify,
}: {
  isPublicSite: boolean;
  access: Access | null;
  feedToken: FeedToken | null;
  busy: string | null;
  channelsSlot?: ReactNode;
  onOpenUsers?: () => void;
  onSaveAccess: (patch: Partial<Access>) => Promise<Access | null>;
  onFeedTokenChange: (next: FeedToken) => void;
  onNotify: (msg: string) => void;
}) {
  const [draft, setDraft] = useState<Access | null>(access);
  const [maxUsersText, setMaxUsersText] = useState(access ? String(access.maxUsers) : "0");
  const [saving, setSaving] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    setDraft(access);
    if (access) setMaxUsersText(String(access.maxUsers));
  }, [access]);

  const parsedMax = Number(maxUsersText);
  const maxUsersValid = maxUsersText.trim() !== "" && Number.isFinite(parsedMax) && parsedMax >= 0 && parsedMax <= 100000;
  const dirty = Boolean(
    access &&
      draft &&
      (draft.loginEnabled !== access.loginEnabled ||
        draft.suspendUserSessionsOnClose !== access.suspendUserSessionsOnClose ||
        (isPublicSite &&
          (draft.registrationMode !== access.registrationMode ||
            draft.minTrustLevel !== access.minTrustLevel ||
            (maxUsersValid ? Math.round(parsedMax) !== access.maxUsers : true)))),
  );

  const commitSave = async () => {
    if (!draft || !access) return;
    if (isPublicSite && !maxUsersValid) {
      onNotify(t("注册名额上限需为 0~100000 的整数"));
      return;
    }
    setSaving(true);
    try {
      const patch: Partial<Access> = {
        loginEnabled: draft.loginEnabled,
        suspendUserSessionsOnClose: draft.suspendUserSessionsOnClose,
        ...(isPublicSite
          ? {
              registrationMode: draft.registrationMode,
              minTrustLevel: draft.minTrustLevel,
              maxUsers: Math.round(parsedMax),
            }
          : {}),
      };
      const saved = await onSaveAccess(patch);
      if (saved) {
        setDraft(saved);
        setMaxUsersText(String(saved.maxUsers));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <DraftSaveBar
        dirty={dirty}
        saving={saving}
        onSave={commitSave}
        onCancel={() => {
          setDraft(access);
          if (access) setMaxUsersText(String(access.maxUsers));
        }}
      />

      <section className="panel space-y-3 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <ShieldCheck size={14} className="text-accent" /> {t("访问控制")}
        </div>
        <p className="text-[12px] leading-relaxed text-ink-500">
          {t("登录与注册规则保存后立即生效；普通账号登录不会获得站点管理权限。")}
        </p>

        {!draft ? (
          <div className="text-[12px] text-ink-500">{t("加载中…")}</div>
        ) : (
          <div className="space-y-2.5">
            <label className="flex items-start justify-between gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12px] text-ink-800">
              <span className="min-w-0 space-y-1">
                <span className="block">{t("开放登录入口")}</span>
                <span className="block text-[11px] leading-relaxed text-ink-500">
                  {t("开启后左上角「登录」可用，支持 OAuth 或本地账号密码登录（同步偏好、个人推送与 Bot Token）；关闭时访客直接浏览无需登录，不影响管理后台。")}
                </span>
              </span>
              <input
                type="checkbox"
                checked={draft.loginEnabled}
                onChange={(e) => setDraft({ ...draft, loginEnabled: e.target.checked })}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
              />
            </label>
            {draft.loginEnabled && onOpenUsers && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-surface px-3.5 py-2.5 text-[12px]">
                <span className="text-ink-600">{t("本地账号由站长创建和管理；开启登录后需在此新建账号才能密码登录")}</span>
                <button
                  type="button"
                  onClick={onOpenUsers}
                  className="rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
                >
                  {t("管理用户 / 新建账号 →")}
                </button>
              </div>
            )}
            <label className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12px] text-ink-800">
              <span>{t("关闭登录时同步暂停个人端（维护模式）")}</span>
              <input
                type="checkbox"
                checked={draft.suspendUserSessionsOnClose}
                onChange={(e) => setDraft({ ...draft, suspendUserSessionsOnClose: e.target.checked })}
                className="h-3.5 w-3.5 accent-[var(--color-accent)]"
              />
            </label>

            {isPublicSite && (
              <>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[12px] text-ink-700">{t("注册模式")}</span>
                  {(
                    [
                      ["open", t("开放注册")],
                      ["invite", t("邀请码注册")],
                      ["closed", t("停止新注册")],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDraft({ ...draft, registrationMode: key })}
                      className={
                        "rounded-lg border px-2.5 py-1 text-[12px] font-medium " +
                        (draft.registrationMode === key
                          ? "border-brand-border bg-brand-subtle text-accent"
                          : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12px] text-ink-800">
                  <span>{t("最低 LINUX DO 信任等级")}</span>
                  <select
                    value={draft.minTrustLevel}
                    onChange={(e) => setDraft({ ...draft, minTrustLevel: Number(e.target.value) })}
                    className="rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] text-ink-900 outline-none focus:border-accent"
                  >
                    {[0, 1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>TL{n}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12px] text-ink-800">
                  <span>
                    {t("注册名额上限")}
                    <span className="ml-1.5 text-[11px] text-ink-500">{t("0 = 不限；满了只挡新注册，老用户照常登录")}</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={maxUsersText}
                    onChange={(e) => setMaxUsersText(e.target.value)}
                    className="w-24 rounded border border-ink-200 bg-surface px-2 py-1 text-right text-[12px] text-ink-900 outline-none focus:border-accent"
                  />
                </label>
              </>
            )}

            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-canvas px-3.5 py-2.5 text-[12px]">
              <span
                className={
                  "rounded px-1.5 py-0.5 font-mono text-[11px] " +
                  (feedToken?.loginRequired ? "bg-code-subtle text-code" : "bg-ink-100 text-ink-600")
                }
              >
                LOGIN_REQUIRED {feedToken?.loginRequired ? t("生效中") : t("未启用")}
              </span>
              <span className="text-ink-500">
                {feedToken?.loginRequired
                  ? t("未登录访客访问任何数据接口都会得到 401，只有 OAuth 登录与站点元信息放行。")
                  : t("当前访客可匿名浏览；开启需要 SITE_MODE=public 且配好任一登录方式。")}
              </span>
            </div>

            {feedToken && (
              <div className="rounded-lg bg-canvas p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-ink-900">{t("站点级 Feed 链接")}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(feedToken.url);
                          onNotify(t("已复制"));
                        } catch { /* ignore */ }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
                    >
                      <Copy size={12} /> {t("复制")}
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null || resetBusy || feedToken.source === "env"}
                      onClick={async () => {
                        setResetBusy(true);
                        try {
                          const res = await adminFetch("/api/admin/site-feed-token", { method: "POST" });
                          const data = (await res.json().catch(() => ({}))) as FeedToken & { error?: string };
                          if (!res.ok) return onNotify(data.error ?? t("重置失败"));
                          onFeedTokenChange(data);
                          onNotify(t("已重置，旧链接立即失效"));
                        } finally {
                          setResetBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
                    >
                      {resetBusy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} {t("重置")}
                    </button>
                  </div>
                </div>
                <code className="mt-1.5 block overflow-x-auto rounded bg-surface px-2 py-1.5 font-mono text-[11px] whitespace-nowrap text-ink-700">
                  {feedToken.url}
                </code>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
                  {feedToken.source === "env"
                    ? t("token 来自 SITE_FEED_TOKEN 环境变量，面板改不了；要换请在部署配置里修改后重启。")
                    : t("重置后旧 token 立即失效，已分发的订阅链接需要重新分发。")}
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {channelsSlot && (
        <details className="panel px-4 py-3 text-[13px]">
          <summary className="cursor-pointer select-none font-medium text-ink-800 hover:text-ink-950">
            {t("高级：首页频道配置与分类映射")}
          </summary>
          <div className="pt-3">{channelsSlot}</div>
        </details>
      )}
    </div>
  );
}
