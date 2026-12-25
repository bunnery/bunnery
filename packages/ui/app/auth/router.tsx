/**
 * The pages' router: the kit's small history router (its provider, links
 * and redirect, which every UI shares), and {@link Routes}, which renders
 * the matched page. It takes them from the kit, not the docs viewer's
 * router, whose `Routes` brings TanStack Query with its error boundary.
 */
import type { ReactNode } from "react";
import type { RouteDef } from "../kit/routing";
import { matchPath, ParamsContext, useLocation } from "../kit/routing";

export { Link, Navigate, RouterProvider } from "../kit/router";

/** Props of {@link Routes}. */
export interface RoutesProps {
  /** Routes, tried in order; the first match wins. */
  routes: readonly RouteDef[];
  /** Rendered when nothing matches. */
  notFound: ReactNode;
}

/** The first route matching the location. */
export function Routes({ routes, notFound }: RoutesProps) {
  const { path } = useLocation();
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
  return notFound;
}
