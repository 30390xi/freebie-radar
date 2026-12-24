import { Dialog } from "./Dialog.tsx";
import { BookOpen, Compass, X } from "lucide-react";
import type { Bootstrap } from "../lib/session.ts";
import { t } from "../lib/i18n.ts";

function renderOnboardingBlocks(raw: string) {
  const sections = raw
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  return sections.map((section, idx) => {
    const lines = section.split("\n").map((line) => line.trim()).filter(Boolean);
    const isList = lines.length > 0 && lines.every((line) => line.startsWith("·") || line.startsWith("- "));
    if (isList) {
      return (
        <ul key={idx} className="space-y-2 pl-4 text-[13px] leading-[1.7] text-ink-700 list-disc marker:text-ink-300">
          {lines.map((line, li) => (
            <li key={li}>{line.replace(/^[·-]\s*/, "")}</li>
          ))}
        </ul>
      );
    }
    return (
      <p key={idx} className="text-[13px] leading-[1.7] text-ink-700">
        {lines.join("")}
      </p>
    );
  });
}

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
      <div className="sheet-enter panel w-full max-w-[520px] overflow-hidden">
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

        <div className="max-h-[55vh] space-y-3.5 overflow-auto px-5 py-4">
          {renderOnboardingBlocks(t(ob.content))}
          <p className="border-t border-ink-100 pt-3 text-[12px] leading-[1.65] text-ink-500">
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