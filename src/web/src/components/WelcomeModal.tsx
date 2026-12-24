import { Dialog } from "./Dialog.tsx";
import { BookOpen, Compass, X } from "lucide-react";
import type { Bootstrap } from "../lib/session.ts";
import { t } from "../lib/i18n.ts";

/**
 * 精简站点说明弹窗：不主动堆砌长篇卡片，按需查看摘要并保留聚光灯导览「再看一次」入口。
 */
export function WelcomeModal({
  boot,
  onClose,
  onLogin,
}: {
  boot: Bootstrap;
  onClose: () => void;
  onLogin: () => void;
}) {
  const ob = boot.onboarding;
  const replayTour = () => {
    onClose();
    window.dispatchEvent(new Event("radar-start-tour"));
  };

  return (
    <Dialog label={t(ob.title)} onClose={onClose}>
      <div className="sheet-enter panel w-full max-w-[440px] overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen size={15} className="shrink-0 text-accent" aria-hidden="true" />
            <h2 className="truncate text-[17px] font-semibold text-ink-950">{t(ob.title)}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-ink-400 hover:bg-ink-100 hover:text-ink-900 sm:min-h-0 sm:min-w-0 sm:p-1"
            title={t("关闭")}
            aria-label={t("关闭")}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[45vh] space-y-2.5 overflow-auto px-5 py-4">
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-700">{t(ob.content)}</p>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("常用引导已收拢为页面顶部的可折叠上手清单；需要分步指引可点下方「再看一次」。")}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 px-5 py-3">
          <button
            type="button"
            onClick={replayTour}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-ink-200 bg-surface px-3 text-[12px] font-medium text-ink-700 hover:bg-ink-100 sm:min-h-0 sm:py-1.5"
          >
            <Compass size={13} aria-hidden="true" />
            {t("再看一次")}
          </button>
          <div className="flex items-center gap-2">
            {boot.loginEnabled && !boot.user && (
              <button
                type="button"
                onClick={onLogin}
                className="inline-flex min-h-[44px] items-center rounded-md border border-ink-200 bg-surface px-3 text-[12px] font-medium text-ink-700 hover:bg-ink-100 sm:min-h-0 sm:py-1.5"
              >
                {t("先登录")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-md bg-solid px-3.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover sm:min-h-0 sm:py-1.5"
            >
              {t("开始使用")}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}