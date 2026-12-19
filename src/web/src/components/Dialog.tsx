import { useEffect, useRef, type ReactNode } from "react";

/** Browser-native focus containment, Escape and focus restoration for centered overlays. */
export function Dialog({ label, onClose, className = "", children }: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const insideDownRef = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { dialog.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={ref} className={"site-dialog " + className} aria-label={label}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onPointerDown={(event) => { insideDownRef.current = event.target !== event.currentTarget; }}
    onClick={(event) => {
      const startedInside = insideDownRef.current;
      insideDownRef.current = false;
      if (!startedInside && event.target === event.currentTarget) onClose();
    }}>
    {children}
  </dialog>;
}
