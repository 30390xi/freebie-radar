import { useCallback, useRef, useState, type ReactNode } from "react";
import { Dialog } from "./Dialog.tsx";
import { t } from "../lib/i18n.ts";

export type ConfirmRequest = {
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  disabled?: boolean;
};

/** 站内确认弹窗：替代浏览器原生确认框（复用 Dialog.tsx 的焦点圈定与 Escape 关闭）。 */
export function ConfirmDialog({
  message,
  confirmLabel,
  cancelLabel,
  danger,
  disabled = false,
  onConfirm,
  onCancel,
}: ConfirmRequest & { onConfirm: () => void; onCancel: () => void }) {
  return (
    <Dialog label={message} onClose={onCancel} className="max-w-[380px]">
      <div className="panel space-y-3 p-4 text-[13px]">
        <p className="text-ink-800">{message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 transition-colors hover:bg-ink-100 active:bg-ink-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelLabel ?? t("取消")}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onConfirm}
            className={
              danger
                ? "rounded-lg bg-alert-solid px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-alert-solid-hover active:bg-alert-solid-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-ink-200 disabled:text-ink-500"
                : "rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid transition-colors hover:bg-solid-hover active:bg-solid-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-ink-200 disabled:text-ink-500"
            }
          >
            {confirmLabel ?? t("确认")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * 以 Promise 形式发起站内确认：`if (!(await confirm(t("…")))) return;`
 * 组件里需要渲染返回的 confirmDialog（或交给 ModalHost 统一挂载）。
 */
export function useConfirm(): { confirm: (request: ConfirmRequest | string) => Promise<boolean>; confirmDialog: ReactNode } {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const settle = useCallback((ok: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(ok);
  }, []);
  const confirm = useCallback((input: ConfirmRequest | string) => {
    resolver.current?.(false);
    setRequest(typeof input === "string" ? { message: input } : input);
    return new Promise<boolean>((resolve) => { resolver.current = resolve; });
  }, []);
  return {
    confirm,
    confirmDialog: request
      ? <ConfirmDialog {...request} onConfirm={() => settle(true)} onCancel={() => settle(false)} />
      : null,
  };
}
