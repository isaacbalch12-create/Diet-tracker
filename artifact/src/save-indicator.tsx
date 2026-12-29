import { useSyncExternalStore } from "react";
import { onSaveState, saveState } from "./backend/persist";

let cached = saveState();
const get = () => {
  const s = saveState();
  if (s.state !== cached.state || s.error !== cached.error) cached = s;
  return cached;
};

/** A small status pill: where the person's changes are (saved to Claude, saving, or this browser only). */
export function SaveIndicator() {
  const s = useSyncExternalStore(onSaveState, get, get);
  if (s.state === "saved" || s.state === "loading") return null;
  const text = s.state === "saving" ? "Saving…" : s.state === "local" ? "Not saved: open in Claude to keep changes" : (s.error ?? "Couldn't save");
  const tone = s.state === "saving" ? "bg-surface-2 text-fg-2" : "bg-critical-soft text-critical";
  return (
    <div role="status" className={`fixed right-3 bottom-20 z-50 rounded-full px-3 py-1.5 text-xs font-medium shadow md:bottom-4 ${tone}`}>
      {text}
    </div>
  );
}
