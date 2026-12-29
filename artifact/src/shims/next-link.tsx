/** Browser stand-in for next/link: an anchor that navigates in the page. */
import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { navigate, pathToHash } from "../router-store";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string | { pathname?: string; query?: Record<string, string> };
  replace?: boolean;
  prefetch?: boolean | null;
  scroll?: boolean;
};

function toHref(href: Props["href"]): string {
  if (typeof href === "string") return href;
  const q = href.query ? `?${new URLSearchParams(href.query)}` : "";
  return `${href.pathname ?? "/"}${q}`;
}

const Link = forwardRef<HTMLAnchorElement, Props>(function Link({ href, replace, prefetch, scroll, onClick, target, ...rest }, ref) {
  void prefetch;
  void scroll;
  const to = toHref(href);
  const external = /^[a-z]+:/i.test(to) || target === "_blank";
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || external || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (to.startsWith("#")) {
      document.getElementById(to.slice(1))?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    const [pathPart, hashPart] = to.split("#");
    navigate(pathPart || "/", { replace });
    if (hashPart) requestAnimationFrame(() => setTimeout(() => document.getElementById(hashPart)?.scrollIntoView({ behavior: "smooth" }), 50));
  };
  const shown = external ? to : `#${pathToHash(to.split("?")[0].split("#")[0] || "/")}`;
  return <a ref={ref} href={shown} target={target} onClick={handle} {...rest} />;
});

export default Link;
