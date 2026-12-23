import { useState } from "react";
import { t } from "../../lib/i18n.ts";
import type { PushRoute, PushSettings } from "../../types.ts";

/** 推送多频道专题路由配置块（从 PushRulesTab 拆出以保持子文件紧凑）。 */
export function PushRoutesSection({
  draft,
  onPatch,
  onConfirm,
}: {
  draft: PushSettings;
  onPatch: (patch: Partial<PushSettings>) => void;
  onConfirm: (msg: string) => Promise<boolean>;
}) {
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeDraft, setRouteDraft] = useState<PushRoute | null>(null);
  const [routeKeywordsInput, setRouteKeywordsInput] = useState("");
  const [routePriceInput, setRoutePriceInput] = useState("");

  return (
    <div className="rounded-lg bg-canvas p-3.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[13px] font-medium text-ink-900">{t("多频道专题路由（可选）")}</span>
          <p className="mt-0.5 text-[11px] text-ink-500">
            {t("启用任意路由后，将按路由条件分流匹配（可同时推「黑五 VPS」与「开源项目」，未启用路由时走全局筛选）")}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() =>
              onPatch({
                routes: [
                  ...(draft.routes ?? []),
                  {
                    id: `bf-${Date.now()}`,
                    name: t("黑五 VPS 折扣"),
                    enabled: true,
                    kinds: ["deal", "freebie"],
                    categories: ["vps", "cloud", "domain"],
                    obtainModes: ["free", "conditional", "paid"],
                    keywords: ["黑五", "vps", "kvm", "年付"], // i18n-ignore 数据：源配置里的匹配关键词，不是界面文案
                    maxPrice: null,
                    minScore: 55,
                    instant: true,
                    header: t("🖥 VPS 好价"),
                  },
                ],
              })
            }
            className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            {t("+ 黑五/VPS 路由")}
          </button>
          <button
            type="button"
            onClick={() => {
              const next: PushRoute = {
                id: `custom-${Date.now()}`,
                name: t("自定义专题路由"),
                enabled: true,
                kinds: [],
                categories: [],
                obtainModes: [],
                keywords: [],
                maxPrice: null,
                minScore: 60,
                instant: false,
                header: "",
              };
              onPatch({ routes: [...(draft.routes ?? []), next] });
              setEditingRouteId(next.id);
              setRouteDraft(next);
              setRouteKeywordsInput("");
              setRoutePriceInput("");
            }}
            className="rounded-lg border border-brand-border bg-brand-subtle px-2.5 py-1 text-[12px] font-medium text-accent"
          >
            {t("+ 自定义路由")}
          </button>
        </div>
      </div>

      {(draft.routes?.length ?? 0) > 0 && (
        <div className="space-y-2 pt-1">
          {(draft.routes ?? []).map((route, idx) => {
            const isEditing = editingRouteId === route.id && routeDraft;
            return (
              <div key={route.id} className="rounded-lg bg-surface p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={route.enabled}
                      onChange={(e) =>
                        onPatch({
                          routes: (draft.routes ?? []).map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x)),
                        })
                      }
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    <span className="text-[12px] font-medium text-ink-900">{route.name}</span>
                    <span className="font-mono text-[11px] text-ink-500">≥{route.minScore}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingRouteId(null);
                          setRouteDraft(null);
                        } else {
                          setEditingRouteId(route.id);
                          setRouteDraft({ ...route });
                          setRouteKeywordsInput(route.keywords.join(", "));
                          setRoutePriceInput(route.maxPrice === null ? "" : String(route.maxPrice));
                        }
                      }}
                      className="rounded border border-ink-200 px-2 py-0.5 text-[11px] text-ink-600 hover:bg-ink-100"
                    >
                      {isEditing ? t("收起") : t("编辑")}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!(await onConfirm(t("删除路由「{name}」？", { name: route.name })))) return;
                        if (editingRouteId === route.id) {
                          setEditingRouteId(null);
                          setRouteDraft(null);
                        }
                        onPatch({ routes: (draft.routes ?? []).filter((_, i) => i !== idx) });
                      }}
                      className="rounded border border-ink-200 px-2 py-0.5 text-[11px] text-ink-500 hover:text-alert"
                    >
                      {t("删除")}
                    </button>
                  </div>
                </div>

                {isEditing && routeDraft && (
                  <div className="mt-3 space-y-2.5 border-t border-ink-100 pt-3">
                    <div className="grid gap-2.5 sm:grid-cols-4">
                      <label className="block">
                        <span className="text-[11px] text-ink-500">{t("路由名称")}</span>
                        <input
                          value={routeDraft.name}
                          onChange={(e) => setRouteDraft({ ...routeDraft, name: e.target.value })}
                          className="mt-1 w-full rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] outline-none focus:border-brand"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-ink-500">{t("消息前缀头（可选）")}</span>
                        <input
                          value={routeDraft.header ?? ""}
                          onChange={(e) => setRouteDraft({ ...routeDraft, header: e.target.value })}
                          className="mt-1 w-full rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] outline-none focus:border-brand"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-ink-500">{t("最低评分 (0-100)")}</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={routeDraft.minScore}
                          onChange={(e) => setRouteDraft({ ...routeDraft, minScore: Number(e.target.value) || 0 })}
                          className="mt-1 w-full rounded border border-ink-200 bg-surface px-2 py-1 font-mono text-[12px] outline-none focus:border-brand"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-ink-500">{t("最高价（元，空=不限，0=仅免费）")}</span>
                        <input
                          value={routePriceInput}
                          onChange={(e) => setRoutePriceInput(e.target.value)}
                          className="mt-1 w-full rounded border border-ink-200 bg-surface px-2 py-1 font-mono text-[12px] outline-none focus:border-brand"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-[11px] text-ink-500">{t("主题关键词（逗号分隔，空=不限，命中任意一个即匹配）")}</span>
                      <input
                        value={routeKeywordsInput}
                        onChange={(e) => setRouteKeywordsInput(e.target.value)}
                        className="mt-1 w-full rounded border border-ink-200 bg-surface px-2 py-1 text-[12px] outline-none focus:border-brand"
                      />
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRouteId(null);
                          setRouteDraft(null);
                        }}
                        className="rounded border border-ink-200 px-3 py-1 text-[12px] text-ink-600 hover:bg-ink-100"
                      >
                        {t("取消")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const kws = routeKeywordsInput.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
                          const pNum = routePriceInput.trim() === "" ? null : Number(routePriceInput.trim());
                          const updated: PushRoute = {
                            ...routeDraft,
                            name: routeDraft.name.trim() || t("未命名路由"),
                            keywords: kws,
                            maxPrice: pNum !== null && Number.isFinite(pNum) && pNum >= 0 ? pNum : null,
                          };
                          onPatch({ routes: (draft.routes ?? []).map((x, i) => (i === idx ? updated : x)) });
                          setEditingRouteId(null);
                          setRouteDraft(null);
                        }}
                        className="rounded bg-solid px-3 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
                      >
                        {t("应用路由修改")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
