/**
 * The app's API, served inside the page: `fetch("/api/...")` calls are routed
 * to the same Next.js route handlers the hosted version runs, against the
 * in-page database. Changes are then saved to the artifact's storage.
 */
import { scheduleSave } from "./persist";

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
type RouteModule = Partial<Record<"GET" | "POST" | "PUT" | "PATCH" | "DELETE", Handler>>;

// Server-only features (sign-in, the Claude connector, phone token sync, the food importer) stay out.
const modules = import.meta.glob<RouteModule>(
  [
    "../../../src/app/api/**/route.ts",
    "!../../../src/app/api/mcp/**",
    "!../../../src/app/api/oauth/**",
    "!../../../src/app/api/connector/**",
    "!../../../src/app/api/admin/**",
    "!../../../src/app/api/auth/**",
    "!../../../src/app/api/ingest/**",
  ],
  { eager: true },
);

interface Route {
  segments: string[];
  mod: RouteModule;
}

const routes: Route[] = Object.entries(modules).map(([file, mod]) => ({
  segments: file
    .replace(/^.*\/src\/app\/api/, "")
    .replace(/\/route\.ts$/, "")
    .split("/")
    .filter(Boolean),
  mod,
}));

function match(path: string): { route: Route; params: Record<string, string> } | null {
  const parts = path.split("/").filter(Boolean);
  let best: { route: Route; params: Record<string, string>; score: number } | null = null;
  for (const route of routes) {
    if (route.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let score = 0;
    let ok = true;
    route.segments.forEach((seg, i) => {
      if (!ok) return;
      const m = seg.match(/^\[(.+)\]$/);
      if (m) params[m[1]] = decodeURIComponent(parts[i]);
      else if (seg === parts[i]) score += 1;
      else ok = false;
    });
    if (ok && (!best || score > best.score)) best = { route, params, score };
  }
  return best;
}

const json = (status: number, code: string, message: string) => new Response(JSON.stringify({ error: { code, message } }), { status, headers: { "content-type": "application/json" } });

export async function handleApi(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const m = match(url.pathname.replace(/^\/api/, ""));
  if (!m) return json(404, "not_found", "Not available in this version of Momentum.");
  const method = req.method.toUpperCase() as keyof RouteModule;
  const handler = m.route.mod[method];
  if (!handler) return json(405, "method_not_allowed", "Method not allowed");
  try {
    const res = await handler(req, { params: Promise.resolve(m.params) });
    if (method !== "GET" && res.status < 400) scheduleSave();
    return res;
  } catch (err) {
    console.error("API error", url.pathname, err);
    return json(500, "internal", "Something went wrong in the app. Your data was not changed.");
  }
}

/** Route same-origin /api/* requests to the in-page server; everything else is untouched. */
export function installFetch() {
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, location.href);
    if ((raw.startsWith("/api/") || url.origin === location.origin) && url.pathname.startsWith("/api/")) {
      const req = input instanceof Request && !init ? input : new Request(url, init);
      return handleApi(req);
    }
    return original(input, init);
  };
}
