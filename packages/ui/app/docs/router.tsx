import type { ReactNode } from "react";
import type { RouteDef } from "./routing";
import { ScreenErrorBoundary } from "./components/ScreenErrorBoundary";
import { matchPath, ParamsContext, useLocation } from "./routing";

/**
 * The router's components: the provider, route matching, redirects and
 * links. The provider, redirects and links are the kit's
 * (`app/kit/router.tsx`), re-exported here; the pure path functions and the
 * hooks live in `routing.ts`.
 */
export type {
  LinkProps,
  NavigateProps,
  RouterProviderProps,
} from "../kit/router";
export { Link, Navigate, RouterProvider } from "../kit/router";

/** Props of {@link Routes}. */
export interface RoutesProps {
  /** Routes, tried in order; the first match wins. */
  routes: readonly RouteDef[];
  /** Rendered when nothing matches (including a URL outside `basePath`). */
  notFound: ReactNode;
}

/**
 * Renders the first route matching the current location, inside a
 * {@link ScreenErrorBoundary}: a screen that crashes while rendering shows a
 * recoverable panel in its place instead of blanking the app, and moving to
 * another location tries again.
 */
export function Routes({ routes, notFound }: RoutesProps) {
  const { path } = useLocation();
  return (
    <ScreenErrorBoundary resetKey={path ?? ""}>
      <MatchedRoute
        routes={routes}
        notFound={notFound}
        path={path}
      />
    </ScreenErrorBoundary>
  );
}

/** The first route matching `path`, or `notFound`. */
function MatchedRoute({
  routes,
  notFound,
  path,
}: RoutesProps & { path: string | null }) {
  if (path !== null) {
    for (const route of routes) {
      const params = matchPath(route.path, path);
      if (params) {
        return (
          <ParamsContext
            key={route.path}
            value={params}
          >
            {route.element}
          </ParamsContext>
        );
      }
    }
  }
  return <>{notFound}</>;
}
