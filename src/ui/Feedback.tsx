import { useEffect, useRef, useState } from "react";
import type { Language } from "../locales.ts";

export type ConfirmOptions = {
  message: string;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  language: Language;
};

type PendingConfirm = ConfirmOptions & {
  resolve: (accepted: boolean) => void;
};

export type ToastTone = "success" | "error" | "info";
type ToastItem = { id: number; message: string; tone: ToastTone };

const confirmListeners = new Set<(item: PendingConfirm) => void>();
const toastListeners = new Set<(item: ToastItem) => void>();
let toastSequence = 1;

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (!confirmListeners.size) {
    return Promise.resolve(window.confirm(options.message));
  }
  return new Promise<boolean>((resolve) => {
    const item: PendingConfirm = { ...options, resolve };
    for (const listener of confirmListeners) {
      listener(item);
      break;
    }
  });
}

export function notifyToast(message: string, tone: ToastTone = "success"): void {
  if (!message.trim()) return;
  const item: ToastItem = { id: toastSequence++, message, tone };
  for (const listener of toastListeners) {
    listener(item);
  }
}

const defaults = {
  fr: { title: "Confirmation", confirm: "Confirmer", cancel: "Annuler" },
  en: { title: "Confirmation", confirm: "Confirm", cancel: "Cancel" },
  he: { title: "אישור פעולה", confirm: "אישור", cancel: "ביטול" },
} as const;

export function FeedbackHost() {
  const [queue, setQueue] = useState<PendingConfirm[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onConfirm = (item: PendingConfirm) => {
      setQueue((prev) => [...prev, item]);
    };
    const onToast = (item: ToastItem) => {
      setToasts((prev) => [...prev.slice(-3), item]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
      }, 4200);
    };
    confirmListeners.add(onConfirm);
    toastListeners.add(onToast);
    return () => {
      confirmListeners.delete(onConfirm);
      toastListeners.delete(onToast);
    };
  }, []);

  const active = queue[0];

  function finish(accepted: boolean) {
    if (!active) return;
    setQueue((prev) => prev.slice(1));
    active.resolve(accepted);
  }

  useEffect(() => {
    if (!active) return;
    confirmButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active]);

  const labels = active ? defaults[active.language] : defaults.fr;

  return (
    <>
      {active && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) finish(false);
          }}
        >
          <div
            className="modal-dialog surface"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
          >
            <h2 id="confirm-dialog-title">{active.title ?? labels.title}</h2>
            <p className="modal-message">{active.message}</p>
            <div className="form-actions">
              <span className="spacer" />
              <button type="button" onClick={() => finish(false)}>
                {active.cancelLabel ?? labels.cancel}
              </button>
              <button
                ref={confirmButtonRef}
                type="button"
                className={active.danger ? "danger-solid" : "primary"}
                onClick={() => finish(true)}
              >
                {active.confirmLabel ?? labels.confirm}
              </button>
            </div>
          </div>
        </div>
      )}
      {toasts.length > 0 && (
        <div className="toast-stack no-print" aria-live="polite" role="status">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast toast-${toast.tone}`}>
              <span>{toast.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="×"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
