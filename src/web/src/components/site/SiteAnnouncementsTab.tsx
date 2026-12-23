import { useEffect, useState } from "react";
import { DownloadCloud, Loader2, Megaphone, RefreshCw } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { DraftSaveBar } from "../DraftSaveBar.tsx";
import { MODE_LABEL, type BuildInfo, type Onboarding, type UpdateCheck, type UpdateJob } from "./siteTypes.ts";

/** 公告与更新页签：入站公告草稿 + 版本/聚光灯导览 + 在线检查更新。 */
export function SiteAnnouncementsTab({
  onboarding,
  build,
  hostCmd,
  check,
  job,
  busy,
  onSaveOnboarding,
  onCheckUpdate,
  onRunUpdate,
}: {
  onboarding: Onboarding | null;
  build: BuildInfo | null;
  hostCmd: string;
  check: UpdateCheck | null;
  job: UpdateJob | null;
  busy: string | null;
  onSaveOnboarding: (patch: Record<string, unknown>) => Promise<Onboarding | null>;
  onCheckUpdate: () => Promise<void>;
  onRunUpdate: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Onboarding | null>(onboarding);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(onboarding);
  }, [onboarding]);

  const dirty = Boolean(
    onboarding &&
      draft &&
      (draft.title !== onboarding.title ||
        draft.content !== onboarding.content ||
        draft.enabled !== onboarding.enabled ||
        draft.showGuideCards !== onboarding.showGuideCards ||
        (draft.tourEnabled !== false) !== (onboarding.tourEnabled !== false)),
  );

  const commitSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const saved = await onSaveOnboarding({
        title: draft.title,
        content: draft.content,
        enabled: draft.enabled,
        showGuideCards: draft.showGuideCards,
        tourEnabled: draft.tourEnabled !== false,
      });
      if (saved) setDraft(saved);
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
        onCancel={() => setDraft(onboarding)}
      />

      <section className="panel space-y-3 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <Megaphone size={14} className="text-accent" /> {t("入站公告与新手引导")}
        </div>
        <p className="text-[12px] leading-relaxed text-ink-500">
          {t("公告按版本提示一次，不阻断浏览；聚光灯导览会带新访客走一遍主要入口。两者各自有版本号，改版本号后所有人下次进站重看一次。")}
        </p>

        {!draft ? (
          <div className="text-[12px] text-ink-500">{t("加载中…")}</div>
        ) : (
          <div className="space-y-3">
            <label className="block">
              <span className="text-[12px] text-ink-700">{t("标题")}</span>
              <input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-accent"
              />
            </label>
            <label className="block">
              <span className="text-[12px] text-ink-700">{t("正文")}</span>
              <textarea
                value={draft.content}
                onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                rows={5}
                className="mt-1 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[13px] leading-relaxed text-ink-950 outline-none focus:border-accent"
              />
            </label>

            <div className="flex flex-wrap items-center gap-3 text-[12px] text-ink-700">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                {t("启用公告")}
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.showGuideCards}
                  onChange={(e) => setDraft({ ...draft, showGuideCards: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                {t("显示使用指南")}
              </label>
              <span className="text-ink-400">{t("当前版本 v{n}", { n: onboarding?.version ?? 1 })}</span>
              <button
                type="button"
                onClick={() => void onSaveOnboarding({ bumpVersion: true })}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
              >
                {t("更新版本并重新提示")}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-ink-100 pt-2.5 text-[12px] text-ink-700">
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.tourEnabled !== false}
                  onChange={(e) => setDraft({ ...draft, tourEnabled: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                {t("启用新手导览")}
              </label>
              <span className="text-ink-400">{t("当前导览 v{n}", { n: onboarding?.tourVersion ?? 1 })}</span>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event("radar-start-tour"))}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
              >
                {t("查看导览")}
              </button>
              <button
                type="button"
                onClick={() => void onSaveOnboarding({ bumpTourVersion: true })}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
              >
                {t("全站重放导览")}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="panel space-y-3 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <DownloadCloud size={14} className="text-accent" /> {t("站点更新与版本状态")}
        </div>
        <p className="text-[12px] leading-relaxed text-ink-500">
          {t("更新前建议先备份数据库文件；更新过程中不要重复点击。")}
        </p>

        {build && (
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-600">
            <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink-800">v{build.version}</span>
            {build.commitShort && <span className="rounded bg-canvas px-1.5 py-0.5 font-mono text-ink-700">{build.commitShort}</span>}
            {build.branch && <span className="text-ink-500">{build.branch}</span>}
            <span className="text-ink-400">· {MODE_LABEL[build.runtimeMode] ?? build.runtimeMode}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onCheckUpdate()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
          >
            {busy === "check" ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} {t("检查更新")}
          </button>
          {check?.canAutoUpdate && (
            <button
              type="button"
              onClick={() => void onRunUpdate()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-2.5 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-60"
            >
              {busy === "update" ? <Loader2 size={11} className="animate-spin" /> : <DownloadCloud size={11} />} {t("备份并一键更新")}
            </button>
          )}
        </div>

        {check && (
          <div className="space-y-2 rounded-lg bg-canvas p-3 text-[12px] leading-relaxed">
            <div className="text-ink-700">
              {check.available ? t("落后 {n} 个提交", { n: check.behind }) : t("已是最新")}
              {check.latest ? t(" · 最新 {short} {message}", { short: check.latest.short, message: check.latest.message }) : ""}
            </div>
            {check.notes.map((n) => <div key={n} className="text-ink-500">· {n}</div>)}
            {check.dirtyFiles.length > 0 && <div className="font-mono text-[11px] text-alert">{check.dirtyFiles.slice(0, 6).join(" · ")}</div>}
            {check.commits.slice(0, 8).map((c) => (
              <div key={c.short} className="flex gap-2 text-ink-600">
                <span className="font-mono text-ink-400">{c.short}</span>
                <span className="truncate">{c.message}</span>
              </div>
            ))}
            {check.runtimeMode === "docker-readonly" && hostCmd && (
              <div className="rounded bg-surface px-2 py-1.5 font-mono text-[11px] break-all text-ink-700">{hostCmd}</div>
            )}
          </div>
        )}

        {job && (
          <div className="space-y-1.5 rounded-lg bg-canvas p-3 text-[12px]">
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink-800">{t("更新任务 {status}", { status: job.status })}</span>
              {job.restartScheduled && <span className="text-ink-500">{t("· 已安排重启")}</span>}
              {job.error && <span className="text-alert">· {job.error}</span>}
            </div>
            {job.steps.map((s) => (
              <div key={s.name} className="flex items-center gap-2 text-ink-600">
                <span className={s.status === "done" ? "text-deal" : s.status === "failed" ? "text-alert" : "text-ink-400"}>
                  {s.status === "done" ? "✔" : s.status === "failed" ? "✘" : "…"}
                </span>
                {s.name}
                {s.detail && <span className="truncate text-ink-500">· {s.detail}</span>}
              </div>
            ))}
            {job.log && (
              <pre className="max-h-[160px] overflow-auto rounded bg-surface p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-600">
                {job.log}
              </pre>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
