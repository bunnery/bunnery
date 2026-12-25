/**
 * The pages' router: the kit's small history router (the docs viewer's
 * provider, links and redirect, which every UI shares), and {@link Routes},
 * which renders the matched page.
 */
import type { ReactNode } from "react";
import type { RouteDef } from "../kit/routing";
import { matchPath, ParamsContext, useLocation } from "../kit/routing";

export { Link, Navigate, RouterProvider } from "@bunnery/ui/docs/embed/router";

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
