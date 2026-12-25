import { t } from "../../lib/i18n.ts";
import { categoriesForPreset, categoryLabelForPreset, visibleChannels, type ChannelConfig } from "../../lib/sources.ts";
import type { PushChannelFilter } from "../../types.ts";

/**
 * 「按首页频道接收」选择器：空数组 = 不限频道（旧行为），非空按频道 + 可选栏目过滤。
 * 与 App 推送设置页同一套交互：最后一个频道 / 最后一个栏目都不允许被取消成空（空 = 不限全推）。
 */
export function PushChannelFilterPicker({
  channels,
  value,
  disabled,
  onSave,
  onNotify,
}: {
  channels: ChannelConfig[];
  value: PushChannelFilter[];
  disabled?: boolean;
  onSave: (next: PushChannelFilter[]) => Promise<unknown> | unknown;
  onNotify: (message: string) => void;
}) {
  const visible = visibleChannels(channels);
  const selected = value.length > 0;
  const entryOf = (key: string) => value.find((item) => item.channel === key) ?? null;

  const pickAllChannels = () => void onSave(visible.map((ch) => ({ channel: ch.key, categories: [] })));

  const toggleChannel = (key: string, checked: boolean) => {
    const next = value.map((item) => ({ ...item, categories: [...item.categories] }));
    if (checked) {
      if (!next.some((item) => item.channel === key)) next.push({ channel: key, categories: [] });
    } else {
      const kept = next.filter((item) => item.channel !== key);
      if (kept.length === 0) {
        onNotify(t("这是最后一个接收频道；如需全部推送请点右上角「恢复不限」"));
        return;
      }
      void onSave(kept);
      return;
    }
    void onSave(next);
  };

  const toggleCategory = (channelKey: string, category: string, checked: boolean) => {
    const index = value.findIndex((item) => item.channel === channelKey);
    if (index < 0) return;
    const allKeys = categoriesForPreset(channelKey, channels);
    if (allKeys.length === 0) return;
    const entry = value[index]!;
    const current = entry.categories.length === 0 ? [...allKeys] : [...entry.categories];
    const nextCats = [...current];
    if (checked) {
      if (!nextCats.includes(category)) nextCats.push(category);
      if (nextCats.length >= allKeys.length) {
        nextCats.length = 0;
      } else {
        nextCats.sort((a, b) => allKeys.indexOf(a) - allKeys.indexOf(b));
      }
    } else {
      const kept = nextCats.filter((item) => item !== category);
      if (kept.length === 0) {
        onNotify(t("至少保留一个栏目；想全部栏目请点「全选栏目」"));
        return;
      }
      nextCats.length = 0;
      nextCats.push(...kept);
    }
    const next = value.map((item, i) => (i === index ? { channel: channelKey, categories: nextCats } : item));
    void onSave(next);
  };

  const selectAllCategories = (channelKey: string) => {
    void onSave(value.map((item) => (item.channel === channelKey ? { channel: channelKey, categories: [] } : item)));
  };

  if (!selected) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
        <span className="text-[12px] text-ink-600">{t("当前未单独指定频道（走默认范围）")}</span>
        <button
          type="button"
          disabled={disabled || visible.length === 0}
          onClick={pickAllChannels}
          className="rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
        >
          {t("按首页频道选择")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
        <span className="text-[12px] text-ink-600">{t("已按首页频道筛选")}</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void onSave([])}
          className="text-[12px] font-medium text-accent hover:underline disabled:opacity-50"
        >
          {t("恢复不限")}
        </button>
      </div>
      {visible.length === 0 ? (
        <p className="text-[12px] text-ink-400">{t("频道列表还没加载出来，稍后重试。")}</p>
      ) : (
        <div className="space-y-2">
          {visible.map((ch) => {
            const entry = entryOf(ch.key);
            const isSelected = entry !== null;
            const allKeys = categoriesForPreset(ch.key, channels);
            const allSelected = entry !== null && entry.categories.length === 0;
            return (
              <div key={ch.key} className="rounded-lg border border-ink-100 bg-canvas/60 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    disabled={disabled}
                    onClick={() => toggleChannel(ch.key, !isSelected)}
                    className={
                      "rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors disabled:opacity-50 " +
                      (isSelected
                        ? "border-brand-border bg-brand-subtle text-accent"
                        : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                    }
                  >
                    {ch.label || ch.key}
                  </button>
                  {isSelected && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => selectAllCategories(ch.key)}
                      className="text-[11px] font-medium text-ink-500 hover:text-accent disabled:opacity-50"
                    >
                      {t("全选栏目")}
                    </button>
                  )}
                </div>
                {isSelected && allKeys.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 pl-1">
                    {allKeys.map((cat) => {
                      const active = allSelected || entry!.categories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          aria-pressed={active}
                          disabled={disabled}
                          onClick={() => toggleCategory(ch.key, cat, !active)}
                          className={
                            "rounded border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50 " +
                            (active
                              ? "border-accent bg-accent-soft text-accent"
                              : "border-ink-200 bg-surface text-ink-600 hover:bg-ink-100")
                          }
                        >
                          {categoryLabelForPreset(cat, ch.key, channels)}
                        </button>
                      );
                    })}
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
