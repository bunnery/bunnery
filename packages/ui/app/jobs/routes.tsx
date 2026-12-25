import type { JobsSection } from "../../lib/jobs/browser/sections.ts";
import type { NavItem } from "./layout/nav";
import type { RouteDef } from "./routing";
import { EmptyState } from "../kit/components/EmptyState";
import { SectionUnavailable } from "../kit/components/SectionUnavailable";
import {
  QueuePermissionScope,
  RunnerPermissionScope,
} from "./meta/PermissionScope";
import { Link, Navigate } from "./router";
import {
  DocsHomeScreen,
  EventsScreen,
  HttpDocsScreen,
  JobScreen,
  ProvidersScreen,
  QueueScreen,
  QueuesListScreen,
  RunnerScreen,
  RunnersListScreen,
  SummoningScreen,
  WorkerScreen,
  WorkersListScreen,
  WsDocsScreen,
} from "./screens/lazy";
import { OverviewScreen } from "./screens/Overview";

/**
 * The routes this caller can reach, from its nav entries, then the pages of
 * the sections the host switched off (`off`), which say so rather than
 * answer not found. The start page is never one of those: with Overview off
 * it opens the first section left.
 */
export function buildRoutes(
  nav: readonly NavItem[],
  off: readonly JobsSection[] = [],
): RouteDef[] {
  const routes: RouteDef[] = [];
  const first = nav[0];
  const overview = nav.find((item) => item.id === "overview");
  routes.push({
    path: "/",
    element: overview ? (
      <OverviewScreen />
    ) : first ? (
      <Navigate to={first.to} />
    ) : (
      <div className="screen">
        <EmptyState
          headingLevel={1}
          title="Nothing to show"
          description="This API offers you no screens. Ask for access, or check the mount's sections."
        />
      </div>
    ),
  });
  for (const item of nav) {
    if (item.id === "overview") {
      continue;
    }
    if (item.id === "queues") {
      // Most specific first: the router takes the first match.
      routes.push(
        {
          path: "/queues/:queue/jobs/:id",
          element: (
            <QueuePermissionScope>
              <JobScreen />
            </QueuePermissionScope>
          ),
        },
        {
          path: "/queues/:queue",
          element: (
            <QueuePermissionScope>
              <QueueScreen />
            </QueuePermissionScope>
          ),
        },
        { path: "/queues", element: <QueuesListScreen /> },
      );
      continue;
    }
    if (item.id === "workers") {
      routes.push(
        {
          // A key is unique only within its queue, so the page is addressed
          // by the pair; worker actions authorize against the queue.
          path: "/workers/:queue/:key",
          element: (
            <QueuePermissionScope>
              <WorkerScreen />
            </QueuePermissionScope>
          ),
        },
        { path: "/workers", element: <WorkersListScreen /> },
      );
      continue;
    }
    if (item.id === "summoning") {
      routes.push({ path: "/summon", element: <SummoningScreen /> });
      continue;
    }
    if (item.id === "providers") {
      routes.push({ path: "/providers", element: <ProvidersScreen /> });
      continue;
    }
    if (item.id === "events") {
      routes.push({ path: "/events", element: <EventsScreen /> });
      continue;
    }
    if (item.id === "runners") {
      routes.push(
        {
          path: "/runners/:runner",
          element: (
            <RunnerPermissionScope>
              <RunnerScreen />
            </RunnerPermissionScope>
          ),
        },
        { path: "/runners", element: <RunnersListScreen /> },
      );
      continue;
    }
    // docs: most specific first.
    routes.push(
      { path: "/docs/http/:operationId", element: <HttpDocsScreen /> },
      { path: "/docs/http", element: <HttpDocsScreen /> },
      { path: "/docs/ws/:item", element: <WsDocsScreen /> },
      { path: "/docs/ws", element: <WsDocsScreen /> },
      { path: "/docs", element: <DocsHomeScreen /> },
    );
  }
  for (const section of off) {
    if (section.path === "/") continue;
    const unavailable = (
      <SectionUnavailable
        section={section.label}
        Link={Link}
        to="/"
      />
    );
    routes.push(
      { path: `${section.path}/*`, element: unavailable },
      { path: section.path, element: unavailable },
    );
  }
  return routes;
}
