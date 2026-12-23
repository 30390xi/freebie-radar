import { Bell } from "lucide-react";

/** 底部轻提示（全站唯一 Toast 原语，样式沿用 App 里的既有一份）。 */
export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="status" aria-live="polite" className="toast-enter fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-ink-700 bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid shadow-lg">
      <Bell size={14} className="text-ink-300" />
      {message}
    </div>
  );
}
