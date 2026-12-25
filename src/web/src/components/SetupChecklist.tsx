import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, ListChecks, Shield, X } from "lucide-react";
import { t } from "../lib/i18n.ts";

export type ChecklistRole = "selfhost_admin" | "public_admin" | "reader";

export type ChecklistTarget =
  | "channels"
  | "me-push"
  | "me-rss"
  | "me-bot"
  | "feed"
  | "site"
  | "ops"
  | "ai"
  | "push";

export type ChecklistAction = {
  label: string;
  target: ChecklistTarget;
};

export type ChecklistStep = {
  id: string;
  title: string;
  hint: string;
  optional?: boolean;
  actions: ChecklistAction[];
};

export type ChecklistState = {
  done: string[];
  collapsed: boolean;
  dismissed: boolean;
};

export const EMPTY_CHECKLIST_STATE: ChecklistState = {
  done: [],
  collapsed: true,
  dismissed: false,
};

export function resolveChecklistRole(input: {
  siteMode: "selfhost" | "public";
  adminReady: boolean;
  isAdmin?: boolean;
}): ChecklistRole {
  const isOwnerOrAdmin = input.adminReady || Boolean(input.isAdmin);
  if (!isOwnerOrAdmin) return "reader";
  return input.siteMode === "selfhost" ? "selfhost_admin" : "public_admin";
}

export function checklistStorageKey(role: ChecklistRole, userKey: string): string {
  return `radar_setup_checklist_v2_${userKey}_${role}`;
}

export function checklistSteps(role: ChecklistRole): ChecklistStep[] {
  if (role === "reader") {
    return [
      {
        id: "channels",
        title: t("选 2–3 个感兴趣频道"),
        hint: t("在顶部频道栏点选常用栏目，专注看真福利、好价或开源。"),
        actions: [{ label: t("去挑频道"), target: "channels" }],
      },
      {
        id: "notify",
        title: t("挑一种提醒方式"),
        hint: t("直达个人中心配置 App / RSS 或 Muse Bot 接入指令。"),
        actions: [
          { label: t("App / 推送"), target: "me-push" },
          { label: "RSS", target: "me-rss" },
          { label: "Muse Bot", target: "me-bot" },
        ],
      },
      {
        id: "curate",
        title: t("收藏或屏蔽 1 条试试"),
        hint: t("点条目星标收藏，或点「不想看」快速降噪。"),
        actions: [{ label: t("浏览列表"), target: "feed" }],
      },
    ];
  }

  const isSelfhost = role === "selfhost_admin";
  return [
    {
      id: "mode-token",
      title: t("确认站点模式与 ADMIN_TOKEN"),
      hint: isSelfhost
        ? t("自建单人模式建议核对访问权限与管理口令，避免误暴露。")
        : t("公开多用户模式请确认 ADMIN_TOKEN、注册方式与访问策略。"),
      actions: [{ label: t("前往站点设置"), target: "site" }],
    },
    {
      id: "sources",
      title: t("启用数据源并跑首轮采集"),
      hint: t("勾选常用采集源后点立即采集，确认列表有新鲜条目。"),
      actions: [{ label: t("前往数据源运维"), target: "ops" }],
    },
    {
      id: "ai",
      title: t("配置 AI"),
      hint: t("不配也能跑：纯规则模式同样完成采集、去重与基础筛选。"),
      optional: true,
      actions: [{ label: t("前往 AI 设置"), target: "ai" }],
    },
    {
      id: "delivery-auth",
      title: isSelfhost ? t("配置推送方式") : t("配置推送与登录方式"),
      hint: isSelfhost
        ? t("按需接入 Telegram / Webhook 渠道并发送一条测试消息。")
        : t("确认推送渠道与 OAuth / 本地登录开关，方便成员接入。"),
      actions: isSelfhost
        ? [{ label: t("前往推送规则"), target: "push" }]
        : [
            { label: t("推送规则"), target: "push" },
            { label: t("登录与访问"), target: "site" },
          ],
    },
  ];
}

export function isChecklistComplete(role: ChecklistRole, state: ChecklistState): boolean {
  const steps = checklistSteps(role);
  return steps.length > 0 && steps.every((s) => state.done.includes(s.id));
}

export function shouldShowChecklist(role: ChecklistRole, state: ChecklistState): boolean {
  if (state.dismissed) return false;
  return !isChecklistComplete(role, state);
}

export function readChecklistState(
  storage: Pick<Storage, "getItem"> | null | undefined,
  role: ChecklistRole,
  userKey: string,
): ChecklistState {
  if (!storage) return EMPTY_CHECKLIST_STATE;
  try {
    const raw = storage.getItem(checklistStorageKey(role, userKey));
    if (!raw) return EMPTY_CHECKLIST_STATE;
    const parsed = JSON.parse(raw) as Partial<ChecklistState>;
    const validIds = new Set(checklistSteps(role).map((s) => s.id));
    const done = Array.isArray(parsed.done)
      ? parsed.done.filter((id): id is string => typeof id === "string" && validIds.has(id))
      : [];
    return {
      done: [...new Set(done)],
      collapsed: Boolean(parsed.collapsed),
      dismissed: Boolean(parsed.dismissed),
    };
  } catch {
    return EMPTY_CHECKLIST_STATE;
  }
}

export function writeChecklistState(
  storage: Pick<Storage, "setItem"> | null | undefined,
  role: ChecklistRole,
  userKey: string,
  state: ChecklistState,
): void {
  if (!storage) return;
  try {
    storage.setItem(checklistStorageKey(role, userKey), JSON.stringify(state));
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

/** 按角色/站点形态隔离的轻量任务型新手清单：可勾选、可折叠、完成即消失。 */
export function SetupChecklist({
  role,
  userKey,
  onAction,
}: {
  role: ChecklistRole;
  userKey: string;
  onAction: (target: ChecklistTarget) => void;
}) {
  const [state, setState] = useState<ChecklistState>(() =>
    readChecklistState(browserStorage(), role, userKey),
  );

  useEffect(() => {
    setState(readChecklistState(browserStorage(), role, userKey));
  }, [role, userKey]);

  if (!shouldShowChecklist(role, state)) return null;

  const steps = checklistSteps(role);
  const completedCount = steps.filter((s) => state.done.includes(s.id)).length;
  const heading =
    role === "reader" ? t("快速上手") : t("首次部署清单");

  const update = (next: ChecklistState) => {
    setState(next);
    writeChecklistState(browserStorage(), role, userKey, next);
  };

  const toggleStep = (id: string) => {
    const exists = state.done.includes(id);
    const done = exists ? state.done.filter((x) => x !== id) : [...state.done, id];
    const allDone = steps.every((s) => done.includes(s.id));
    update({
      ...state,
      done,
      dismissed: allDone ? true : state.dismissed,
    });
  };

  return (
    <section
      aria-label={heading}
      data-checklist-role={role}
      className="border-b border-ink-200 bg-canvas px-3.5 py-2.5 sm:px-6"
    >
      <div className="flex min-w-0 items-center gap-2">
        <ListChecks size={14} className="shrink-0 text-accent" aria-hidden="true" />
        <h2 className="min-w-0 truncate text-[13px] font-semibold text-ink-900">
          {heading}
        </h2>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-500">
          {completedCount}/{steps.length}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => update({ ...state, collapsed: !state.collapsed })}
            aria-expanded={!state.collapsed}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-2 text-[12px] font-medium text-ink-600 transition-colors hover:bg-surface-hover hover:text-ink-950 sm:min-h-0 sm:py-1"
          >
            {state.collapsed ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
            <span>{state.collapsed ? t("展开清单") : t("收起清单")}</span>
          </button>
          <button
            type="button"
            onClick={() => update({ ...state, dismissed: true })}
            aria-label={t("不再显示上手清单")}
            title={t("不再显示")}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-surface-hover hover:text-ink-900 sm:min-h-0 sm:min-w-0 sm:p-1"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {!state.collapsed && (
        <ol className="mt-2 divide-y divide-ink-100 border-t border-ink-100">
          {steps.map((step, index) => {
            const done = state.done.includes(step.id);
            return (
              <li
                key={step.id}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3"
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  onClick={() => toggleStep(step.id)}
                  className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2.5 text-left sm:min-h-0 sm:items-center"
                >
                  <span
                    className={
                      "mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border text-[11px] font-medium transition-colors sm:mt-0 " +
                      (done
                        ? "border-accent bg-accent-solid text-on-solid"
                        : "border-ink-300 bg-surface text-ink-500")
                    }
                    aria-hidden="true"
                  >
                    {done ? <Check size={11} /> : index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={
                        "text-[13px] font-medium " +
                        (done ? "text-ink-400 line-through" : "text-ink-900")
                      }
                    >
                      {step.title}
                    </span>
                    {step.optional && (
                      <span className="ml-1.5 rounded bg-ink-100 px-1.5 py-0.5 text-[11px] font-normal text-ink-500">
                        {t("可选")}
                      </span>
                    )}
                    <span className="block text-[12px] leading-relaxed text-ink-500">
                      {step.hint}
                    </span>
                  </span>
                </button>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-7 sm:pl-0">
                  {step.actions.map((action) => (
                    <button
                      key={action.target + action.label}
                      type="button"
                      onClick={() => onAction(action.target)}
                      className="inline-flex min-h-[44px] items-center rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] font-medium text-ink-700 transition-colors hover:border-ink-300 hover:bg-surface-hover hover:text-ink-950 sm:min-h-0 sm:py-1"
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const SELFHOST_HINT_KEY = "radar_selfhost_admin_hint_dismissed_v1";

/** 自建站未解锁管理区时的单行提示条：不占屏、不弹窗，关闭后不再显示。 */
export function SelfhostAdminHint({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return browserStorage()?.getItem(SELFHOST_HINT_KEY) === "1";
    } catch {
      return false;
    }
  });
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      browserStorage()?.setItem(SELFHOST_HINT_KEY, "1");
    } catch {
      /* 隐私模式下写入失败不影响当次使用 */
    }
  };
  return (
    <section
      aria-label={t("站长提示")}
      className="flex flex-wrap items-center gap-2 border-b border-ink-200 bg-canvas px-3.5 py-2 sm:px-6"
    >
      <Shield size={14} className="shrink-0 text-accent" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-[12px] text-ink-600">
        {t("站长首次使用？进入管理后台检查数据源与管理密码")}
      </span>
      <button
        type="button"
        onClick={onOpenAdmin}
        className="inline-flex min-h-[44px] shrink-0 items-center rounded-md bg-solid px-2.5 text-[12px] font-medium text-on-solid transition-colors hover:bg-solid-hover sm:min-h-0 sm:py-1"
      >
        {t("前往管理后台")}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("不再显示站长提示")}
        title={t("不再显示")}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-surface-hover hover:text-ink-900 sm:min-h-0 sm:min-w-0 sm:p-1"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </section>
  );
}
