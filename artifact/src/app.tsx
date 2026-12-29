/**
 * The page router: renders the hosted app's own page components inside its
 * AppShell, matching the in-page location against the page.tsx files under src/app/(app).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { NotFoundSignal, RedirectSignal } from "./shims/next-navigation";
import { navigate, useLoc } from "./router-store";
import { setCurrentParams } from "./route-params";
import { SaveIndicator } from "./save-indicator";

type PageFn = (props: { params: Promise<Record<string, string>>; searchParams: Promise<Record<string, string>> }) => ReactNode | Promise<ReactNode>;
const pages = import.meta.glob<{ default: PageFn }>("../../src/app/(app)/**/page.tsx", { eager: true });

const table = Object.entries(pages).map(([file, mod]) => ({
  segments: file
    .replace(/^.*\/src\/app\/\(app\)/, "")
    .replace(/\/page\.tsx$/, "")
    .split("/")
    .filter(Boolean),
  Page: mod.default,
}));

function match(path: string) {
  const parts = path.split("/").filter(Boolean);
  let best: { Page: PageFn; params: Record<string, string>; score: number } | null = null;
  for (const r of table) {
    if (r.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    r.segments.forEach((seg, i) => {
      const m = seg.match(/^\[(.+)\]$/);
      if (m) params[m[1]] = parts[i];
      else if (seg === parts[i]) score++;
      else ok = false;
    });
    if (ok && (!best || score > best.score)) best = { Page: r.Page, params, score };
  }
  return best;
}

function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-lg font-semibold">Page not found</p>
      <button className="mt-4 text-accent" onClick={() => navigate("/")}>
        Go to Today
      </button>
    </div>
  );
}

/** Another device changed the data: refetch everything shown. */
function RemoteRefresh() {
  const qc = useQueryClient();
  useEffect(() => {
    const on = () => void qc.invalidateQueries();
    window.addEventListener("momentum:reloaded", on);
    return () => window.removeEventListener("momentum:reloaded", on);
  }, [qc]);
  return null;
}

export function App() {
  const loc = useLoc();
  const [view, setView] = useState<{ key: string; node: ReactNode } | null>(null);
  useEffect(() => {
    let live = true;
    const m = match(loc.path);
    if (!m) {
      queueMicrotask(() => live && setView({ key: loc.path, node: <NotFound /> }));
      return () => {
        live = false;
      };
    }
    setCurrentParams(m.params);
    const sp = Object.fromEntries(new URLSearchParams(loc.search));
    Promise.resolve()
      .then(() => m.Page({ params: Promise.resolve(m.params), searchParams: Promise.resolve(sp) }))
      .then((node) => live && setView({ key: loc.path + loc.search, node }))
      .catch((e) => {
        if (!live) return;
        if (e instanceof RedirectSignal) navigate(e.to, { replace: true });
        else if (e instanceof NotFoundSignal) setView({ key: loc.path, node: <NotFound /> });
        else throw e;
      });
    return () => {
      live = false;
    };
  }, [loc]);
  return (
    <>
      <RemoteRefresh />
      <AppShell>
        <div key={view?.key}>{view?.node}</div>
      </AppShell>
      <SaveIndicator />
    </>
  );
}
