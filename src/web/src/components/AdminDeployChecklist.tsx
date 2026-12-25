import { useCallback, useState } from "react";
import { Check, ChevronDown, ChevronUp, ListChecks } from "lucide-react";
import { t } from "../lib/i18n.ts";
import type { Tab } from "../lib/navigation.ts";
import type { AiPayload, PushPayload, Source } from "../types.ts";

export const ADMIN_DEPLOY_STORAGE_KEY = "radar_admin_deploy_checklist_v1";

export type AdminDeployState = {
  skipped: string[];
  collapsed: boolean;
};

export const EMPTY_ADMIN_DEPLOY_STATE: AdminDeployState = {
  skipped: [],
  collapsed: false,
};

export type AdminDeployStepId = "admin-password" | "sources" | "ai" | "push";

export type AdminDeployFacts = {
  adminConfigured: boolean;
  hasEnabledSource: boolean;
  aiEnabled: boolean;
  pushConfigured: boolean;
};

export type AdminDeployStep = {
  id: AdminDeployStepId;
  title: string;
  hint: string;
  optional?: boolean;
  done: boolean;
  target?: Tab;
  actionLabel?: string;
};

export function adminDeploySteps(facts: AdminDeployFacts): AdminDeployStep[] {
  return [
    {
      id: "admin-password",
      title: t("管理密码已配置"),
      hint: facts.adminConfigured
        ? t("已配置管理密码")
        : t("当前未配置 ADMIN_TOKEN，任何访客都能进入管理后台；请在 .env 配置后重启"),
      done: facts.adminConfigured,
    },
    {
      id: "sources",
      title: t("启用数据源"),
      hint: t("在数据源运维里打开至少一个采集源"),
      done: facts.hasEnabledSource,
      target: "ops",
      actionLabel: t("前往数据源运维"),
    },
    {
      id: "ai",
      title: t("配置 AI 审核"),
      hint: facts.aiEnabled
        ? t("已启用 AI 审核")
        : t("不配置也能运行：纯规则模式同样完成采集、去重与基础筛选。"),
      optional: true,
      done: facts.aiEnabled,
      target: "ai",
      actionLabel: t("前往 AI 设置"),
    },
    {
      id: "push",
      title: t("配置推送通道"),
      hint: facts.pushConfigured
        ? t("已配置推送通道")
        : t("按需接入 Telegram / Webhook / App 通道并发送测试消息。"),
      optional: true,
      done: facts.pushConfigured,
      target: "push",
      actionLabel: t("前往推送规则"),
    },
  ];
}

export function isAdminDeployStepDone(step: AdminDeployStep, state: AdminDeployState): boolean {
  return step.done || Boolean(step.optional && state.skipped.includes(step.id));
}

export function isAdminDeployComplete(steps: AdminDeployStep[], state: AdminDeployState): boolean {
  return steps.length > 0 && steps.every((step) => isAdminDeployStepDone(step, state));
}

export function readAdminDeployState(storage: Pick<Storage, "getItem"> | null | undefined): AdminDeployState {
  if (!storage) return EMPTY_ADMIN_DEPLOY_STATE;
  try {
    const raw = storage.getItem(ADMIN_DEPLOY_STORAGE_KEY);
    if (!raw) return EMPTY_ADMIN_DEPLOY_STATE;
    const parsed = JSON.parse(raw) as Partial<AdminDeployState>;
    const validIds = new Set(adminDeploySteps({
      adminConfigured: false,
      hasEnabledSource: false,
      aiEnabled: false,
      pushConfigured: false,
    }).map((step) => step.id));
    const skipped = Array.isArray(parsed.skipped)
      ? parsed.skipped.filter((id): id is string => typeof id === "string" && validIds.has(id as AdminDeployStepId))
      : [];
    return {
      skipped: [...new Set(skipped)],
      collapsed: Boolean(parsed.collapsed),
    };
  } catch {
    return EMPTY_ADMIN_DEPLOY_STATE;
  }
}

export function writeAdminDeployState(
  storage: Pick<Storage, "setItem"> | null | undefined,
  state: AdminDeployState,
): void {
  if (!storage) return;
  try {
    storage.setItem(ADMIN_DEPLOY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* 隐私模式下写入失败不影响当次使用 */
  }
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** 站长首次部署清单：只在管理后台概览页顶部渲染，可折叠、可选步骤可跳过，全部完成自动收成一行。 */
export function AdminDeployChecklist({
  adminConfigured,
  sources,
  ai,
  push,
  onNavigate,
}: {
  adminConfigured: boolean;
  sources: Source[];
  ai: AiPayload | null;
  push: PushPayload | null;
  onNavigate: (tab: Tab) => void;
}) {
  const [state, setState] = useState<AdminDeployState>(() => readAdminDeployState(browserStorage()));
  const [reopened, setReopened] = useState(false);

  const update = useCallback((next: AdminDeployState) => {
    setState(next);
    writeAdminDeployState(browserStorage(), next);
  }, []);

  const channel = (push?.channel ?? "").trim().toLowerCase();
  const steps = adminDeploySteps({
    adminConfigured,
    hasEnabledSource: sources.some((source) => source.enabled),
    aiEnabled: Boolean(ai?.settings.enabled),
    pushConfigured: Boolean(channel && channel !== "none"),
  });
  const completedCount = steps.filter((step) => isAdminDeployStepDone(step, state)).length;
  const complete = isAdminDeployComplete(steps, state);

  if (complete && !reopened) {
    return (
      <section
        aria-label={t("首次部署清单")}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-200 bg-surface px-3.5 py-2.5 text-[12px]"
      >
        <span className="inline-flex items-center gap-1.5 font-medium text-deal">
          <Check size={13} aria-hidden="true" /> {t("首次部署已完成")}
        </span>
        <button
          type="button"
          onClick={() => setReopened(true)}
          className="font-medium text-accent hover:underline"
        >
          {t("重新查看")}
        </button>
      </section>
    );
  }

  const toggleSkip = (id: string) => {
    const skipped = state.skipped.includes(id)
      ? state.skipped.filter((item) => item !== id)
      : [...state.skipped, id];
    update({ ...state, skipped });
  };

  return (
    <section aria-label={t("首次部署清单")} className="rounded-lg border border-ink-200 bg-surface px-3.5 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <ListChecks size={14} className="shrink-0 text-accent" aria-hidden="true" />
        <h2 className="min-w-0 truncate text-[13px] font-semibold text-ink-900">{t("首次部署清单")}</h2>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-500">
          {completedCount}/{steps.length}
        </span>
        <button
          type="button"
          onClick={() => update({ ...state, collapsed: !state.collapsed })}
          aria-expanded={!state.collapsed}
          className="ml-auto inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ink-600 transition-colors hover:bg-surface-hover hover:text-ink-950 sm:min-h-0 sm:py-1"
        >
          {state.collapsed ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
          <span>{state.collapsed ? t("展开清单") : t("收起清单")}</span>
        </button>
      </div>

      {!state.collapsed && (
        <ol className="mt-2 divide-y divide-ink-100 border-t border-ink-100">
          {steps.map((step) => {
            const done = isAdminDeployStepDone(step, state);
            const skipped = Boolean(step.optional && state.skipped.includes(step.id));
            return (
              <li key={step.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
                  <span
                    className={
                      "mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border text-[11px] font-medium sm:mt-0 " +
                      (done
                        ? "border-accent bg-accent-solid text-on-solid"
                        : "border-ink-300 bg-surface text-ink-500")
                    }
                    aria-hidden="true"
                  >
                    {done ? <Check size={11} /> : ""}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={"text-[13px] font-medium " + (done ? "text-ink-400 line-through" : "text-ink-900")}>
                      {step.title}
                    </span>
                    {step.optional && (
                      <span className="ml-1.5 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-normal text-ink-500">
                        {t("可选")}
                      </span>
                    )}
                    {skipped && (
                      <span className="ml-1.5 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-normal text-ink-500">
                        {t("已跳过")}
                      </span>
                    )}
                    <span className="block text-[12px] leading-relaxed text-ink-500">{step.hint}</span>
                  </span>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-7 sm:pl-0">
                  {step.optional && !step.done && (
                    <button
                      type="button"
                      onClick={() => toggleSkip(step.id)}
                      className="inline-flex min-h-[44px] items-center rounded-md px-2 text-[12px] font-medium text-ink-500 transition-colors hover:bg-surface-hover hover:text-ink-950 sm:min-h-0 sm:py-1"
                    >
                      {skipped ? t("取消跳过") : t("跳过")}
                    </button>
                  )}
                  {step.target && step.actionLabel && (
                    <button
                      type="button"
                      onClick={() => step.target && onNavigate(step.target)}
                      className="inline-flex min-h-[44px] items-center rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] font-medium text-ink-700 transition-colors hover:border-ink-300 hover:bg-surface-hover hover:text-ink-950 sm:min-h-0 sm:py-1"
                    >
                      {step.actionLabel}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
