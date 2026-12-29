/**
 * In-page navigation for the artifact. The page lives in one frame, so routes
 * are kept in memory. The section (path without query) is mirrored to the
 * URL hash as a plain name (letters, digits, hyphens — the only form the
 * artifact viewer passes on), so reloads and copied links reopen the same view.
 */
import { useSyncExternalStore } from "react";

export interface Loc {
  path: string;
  search: string;
}

const listeners = new Set<() => void>();
const history: Loc[] = [];

export function pathToHash(path: string): string {
  const clean = path.replace(/^\/+|\/+$/g, "");
  if (!clean) return "m";
  const name = `m--${clean.split("/").map((s) => s.replace(/[^A-Za-z0-9-]/g, "")).join("--")}`;
  return name.length > 200 ? "m" : name;
}

export function hashToPath(hash: string): string {
  const h = hash.replace(/^#/, "");
  if (!h.startsWith("m--")) return "/";
  return `/${h.slice(3).split("--").join("/")}`;
}

function parse(href: string): Loc {
  const u = new URL(href, "https://app.local");
  return { path: u.pathname, search: u.search };
}

let current: Loc = { path: typeof location !== "undefined" ? hashToPath(location.hash) : "/", search: "" };

function emit() {
  for (const l of listeners) l();
}

function syncHash() {
  try {
    const want = `#${pathToHash(current.path)}`;
    if (location.hash !== want) window.history.replaceState(null, "", want);
  } catch {
    // The frame may refuse; navigation still works in memory.
  }
}

export function navigate(href: string, opts: { replace?: boolean } = {}) {
  if (/^https?:\/\//.test(href) && !href.startsWith(location.origin)) {
    window.open(href, "_blank", "noopener");
    return;
  }
  const next = parse(href.startsWith(location.origin) ? href.slice(location.origin.length) : href);
  if (!opts.replace) history.push(current);
  current = next;
  syncHash();
  emit();
  if (!opts.replace) window.scrollTo({ top: 0 });
}

export function back() {
  const prev = history.pop();
  if (!prev) return navigate("/", { replace: true });
  current = prev;
  syncHash();
  emit();
}

export function refresh() {
  current = { ...current };
  emit();
}

if (typeof window !== "undefined") {
  window.addEventListener("hashchange", () => {
    const p = hashToPath(location.hash);
    if (p !== current.path) {
      history.push(current);
      current = { path: p, search: "" };
      emit();
    }
  });
}

export function getLoc(): Loc {
  return current;
}

export function useLoc(): Loc {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
    () => current,
  );
}
