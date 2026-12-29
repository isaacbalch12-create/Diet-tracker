"use client";

/**
 * In-page confirmation dialog: `if (!(await confirmAction("Delete…?"))) return;`.
 * Used instead of window.confirm/prompt, which embedded pages (such as the
 * Claude artifact) cannot show.
 */
import { useState, useSyncExternalStore } from "react";
import { Button, Input } from "./ui";
import { Modal } from "./ui";

interface Pending {
  message: string;
  confirmLabel: string;
  danger: boolean;
  requireText?: string;
  resolve: (ok: boolean) => void;
}

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirmAction(message: string, opts: { confirmLabel?: string; danger?: boolean; requireText?: string } = {}): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { message, confirmLabel: opts.confirmLabel ?? "Confirm", danger: opts.danger ?? /delete|remove|discard|replace|hide/i.test(message), requireText: opts.requireText, resolve };
    emit();
  });
}

function close(ok: boolean) {
  const p = pending;
  pending = null;
  emit();
  p?.resolve(ok);
}

export function ConfirmHost() {
  const p = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pending,
    () => null,
  );
  const [typed, setTyped] = useState("");
  const ready = !p?.requireText || typed.trim() === p.requireText;
  return (
    <Modal
      open={!!p}
      onClose={() => {
        setTyped("");
        close(false);
      }}
      title="Please confirm"
    >
      {p && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            setTyped("");
            close(true);
          }}
          className="flex flex-col gap-4"
        >
          <p className="text-sm text-fg-2">{p.message}</p>
          {p.requireText && (
            <label className="flex flex-col gap-1 text-sm">
              <span>
                Type <strong>{p.requireText}</strong> to continue
              </span>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus aria-label={`Type ${p.requireText} to continue`} />
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setTyped("");
                close(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant={p.danger ? "danger" : "primary"} disabled={!ready} autoFocus={!p.requireText}>
              {p.confirmLabel}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
