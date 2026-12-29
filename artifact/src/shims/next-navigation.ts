/** Browser stand-in for next/navigation, backed by the in-page router. */
import { useMemo } from "react";
import { back, navigate, refresh, useLoc } from "../router-store";
import { currentParams } from "../route-params";

export class RedirectSignal extends Error {
  constructor(public readonly to: string) {
    super(`redirect ${to}`);
  }
}
export class NotFoundSignal extends Error {}

export function redirect(to: string): never {
  throw new RedirectSignal(to);
}
export function permanentRedirect(to: string): never {
  throw new RedirectSignal(to);
}
export function notFound(): never {
  throw new NotFoundSignal("not found");
}

const router = {
  push: (href: string) => navigate(href),
  replace: (href: string) => navigate(href, { replace: true }),
  back: () => back(),
  forward: () => undefined,
  refresh: () => refresh(),
  prefetch: () => undefined,
};

export function useRouter() {
  return router;
}
export function usePathname(): string {
  return useLoc().path;
}
export function useSearchParams(): URLSearchParams {
  const loc = useLoc();
  return useMemo(() => new URLSearchParams(loc.search), [loc.search]);
}
export function useParams(): Record<string, string> {
  useLoc();
  return currentParams();
}
