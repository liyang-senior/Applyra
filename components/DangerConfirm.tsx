"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

export function DangerConfirm({
  open,
  title,
  message,
  confirmLabel,
  pending = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  pending?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, pending, onCancel]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="danger-confirm-backdrop fixed inset-0 z-[90] flex items-center justify-center p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="danger-confirm-title"
      aria-describedby="danger-confirm-message"
      onClick={() => {
        if (!pending) onCancel();
      }}
    >
      <div
        className="danger-confirm-card w-full max-w-md rounded-3xl border border-[#7a241c] bg-[#3b1210] p-6 text-[#ffe8e4] shadow-[0_24px_60px_rgba(70,12,10,0.45)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#ffd2cb] text-lg font-bold text-[#7a241c]"
            aria-hidden="true"
          >
            !
          </span>
          <div className="min-w-0">
            <h2
              id="danger-confirm-title"
              className="font-[family-name:var(--font-fraunces)] text-2xl tracking-tight"
            >
              {title}
            </h2>
            <p
              id="danger-confirm-message"
              className="mt-2 text-sm leading-relaxed text-[#ffd2cb]"
            >
              {message}
            </p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            className="rounded-xl border border-[#7a241c] bg-transparent px-4 py-2 text-sm font-medium text-[#ffe8e4] transition hover:bg-white/10 disabled:opacity-60"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="rounded-xl bg-[#ffd2cb] px-4 py-2 text-sm font-semibold text-[#7a241c] transition hover:bg-white disabled:opacity-60"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? "Removing…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
