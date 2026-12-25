/**
 * The kit's history router: the provider, redirects and links, which every
 * UI shares (the docs viewer's `Routes` adds its screen error boundary on
 * top, `app/docs/router.tsx`). It reaches no TanStack Query, so a UI that
 * holds no queries (the sign-in pages) can route with it. The pure path
 * functions and the hooks live in `routing.ts`.
 */
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import type { NavigateOptions, RouterHistory } from "./routing";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  locationIn,
  normalizeBasePath,
  RouterContext,
  useNavigate,
  useRouter,
  windowHistory,
} from "./routing";

/** Props of {@link RouterProvider}. */
export interface RouterProviderProps {
  /** The mount path (`DocsUiConfig.basePath`). */
  basePath: string;
  /** The app. */
  children: ReactNode;
  /**
   * Where the URL is read and moved. Defaults to the page's own history; a
   * mounted UI whose host owns history passes one that hands navigations to
   * it (the mount's `onNavigate` option).
   */
  history?: RouterHistory;
}

/** Provides routing under `basePath`, following `history` (the page's, by default). */
export function RouterProvider({
  basePath,
  children,
  history = windowHistory,
}: RouterProviderProps) {
  const base = normalizeBasePath(basePath);
  const [location, setLocation] = useState(() => locationIn(history, base));

  useEffect(
    () => history.listen(() => setLocation(locationIn(history, base))),
    [base, history],
  );

  const href = useCallback(
    (to: string) => {
      const target = to.startsWith("/") ? to : `/${to}`;
      if (base === "") {
        return target;
      }
      // `/` is the mount itself; keep the query attached without a slash.
      return target === "/" || target.startsWith("/?")
        ? `${base}${target.slice(1)}`
        : `${base}${target}`;
    },
    [base],
  );

  const navigate = useCallback(
    (to: string, options: NavigateOptions = {}) => {
      history.go(href(to), options.replace === true);
      setLocation(locationIn(history, base));
    },
    [base, history, href],
  );

  const value = useMemo(
    () => ({ basePath: base, location, navigate, href }),
    [base, location, navigate, href],
  );
  return <RouterContext value={value}>{children}</RouterContext>;
}

/** Props of {@link Navigate}. */
export interface NavigateProps {
  /** App path to go to. */
  to: string;
  /** Replace the history entry. Defaults to `true`: a redirect should not be a back-button stop. */
  replace?: boolean;
}

/** Redirects on render. */
export function Navigate({ to, replace = true }: NavigateProps) {
  const navigate = useNavigate();
  useEffect(() => {
    navigate(to, { replace });
  }, [navigate, to, replace]);
  return null;
}

/** Props of {@link Link}. */
export interface LinkProps extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  "href"
> {
  /** App path (relative to `basePath`), may carry `?query`. */
  to: string;
  /** Mark the link `aria-current="page"` when the location matches: `"exact"`, or `"prefix"` for a section. Defaults to none. */
  activeMatch?: "exact" | "prefix";
}

/** Whether a click should be left to the browser (new tab, download, modified). */
function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.defaultPrevented
  );
}

/** An `<a>` that navigates in-app on a plain left-click. */
export function Link({ to, activeMatch, onClick, target, ...rest }: LinkProps) {
  const { navigate, href, location } = useRouter();
  const toPath = to.split("?")[0] || "/";
  const active =
    location.path !== null &&
    (activeMatch === "exact"
      ? location.path === toPath
      : activeMatch === "prefix"
        ? toPath === "/"
          ? location.path === "/"
          : location.path === toPath || location.path.startsWith(`${toPath}/`)
        : false);
  return (
    <a
      {...rest}
      target={target}
      href={href(to)}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (isModifiedClick(event) || (target && target !== "_self")) {
          return;
        }
        event.preventDefault();
        navigate(to);
      }}
    />
  );
}
