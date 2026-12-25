/**
 * The app: the scope on screen, its permissions and live stream, the frame
 * and nav (only the sections the operator may use there), and the routes —
 * a section the operator may not use shows "No access".
 */
import type { ComponentType, ReactNode } from "react";
import type { SecurityUiSectionId } from "../../lib/security/browser/sections";
import { useCanFn } from "./meta/hooks";
import { LiveProvider } from "./live/LiveProvider";
import { Layout } from "./layout/Layout";
import { navSections, SECTIONS } from "./layout/nav";
import { useSectionLabel } from "./layout/sectionLabel";
import { Link, Navigate, Routes } from "./router";
import { useUiConfig } from "./context";
import { SectionUnavailable } from "../kit/components/SectionUnavailable";
import { useLocation } from "./routing";
import { ScopePermissions } from "./scope/ScopePermissions";
import { SCOPE_PARAM } from "./scope/scope";
import { useScope } from "./scope/useScope";
import {
  AgentDetailScreen,
  AgentNewScreen,
  AgentsScreen,
  AlertsScreen,
  ApiReferenceScreen,
  ApprovalDetailScreen,
  ApprovalsScreen,
  AuditEntryScreen,
  AuditScreen,
  AutoBansScreen,
  BanDetailScreen,
  BanNewScreen,
  BansScreen,
  EventsScreen,
  GroupsScreen,
  ListEntryNewScreen,
  ListsScreen,
  PolicyEditorScreen,
  ServiceFormScreen,
  ServicesScreen,
  VersionsScreen,
  RuleEditScreen,
  RulesScreen,
  RuleTestScreen,
  PartnerDetailScreen,
  PartnerFormScreen,
  PartnerSettingsScreen,
  PartnersScreen,
  SessionsScreen,
  SignatureBaseScreen,
} from "./screens/lazy";
import { NoAccess } from "./screens/NoAccess";
import { NotFound } from "./screens/NotFound";
import { AnalyticsScreen } from "./analytics/AnalyticsScreen";

/** The routes and nav for the scope on screen (inside its permissions). */
function Sections({ scope }: { scope: string | null }) {
  const can = useCanFn();
  const { search } = useLocation();
  const shown: Readonly<Partial<Record<SecurityUiSectionId, boolean>>> =
    useUiConfig().sections ?? {};
  const nav = navSections(scope, can, shown);
  const label = useSectionLabel();
  const named = new URLSearchParams(search).get(SCOPE_PARAM);
  const query =
    named === null ? "" : `?${SCOPE_PARAM}=${encodeURIComponent(named)}`;
  const guard = (id: string, element: ReactNode) => {
    const section = SECTIONS.find((item) => item.id === id)!;
    if (shown[section.id] === false) {
      // The host's choice, whoever is signed in: no permission is named.
      return (
        <SectionUnavailable
          section={label(section)}
          Link={Link}
          to={`/${query}`}
        />
      );
    }
    return nav.includes(section) ? (
      element
    ) : (
      <NoAccess
        section={label(section)}
        scope={scope}
        needs={section.needs ?? ""}
      />
    );
  };
  /** A section's routes, each screen given the scope (none without one). */
  const scoped = (
    id: string,
    routes: readonly (readonly [string, ComponentType<{ scope: string }>])[],
  ) =>
    routes.map(([path, Screen]) => ({
      path,
      element: guard(id, scope === null ? null : <Screen scope={scope} />),
    }));
  return (
    <Layout
      nav={nav}
      query={query}
    >
      <Routes
        routes={[
          {
            path: "/",
            // With Analytics off, the start page is the first section left.
            element:
              shown.analytics === false && nav[0] !== undefined ? (
                <Navigate to={`${nav[0].path}${query}`} />
              ) : (
                guard(
                  "analytics",
                  scope === null ? null : <AnalyticsScreen scope={scope} />,
                )
              ),
          },
          ...scoped("services", [
            ["/services/new", ServiceFormScreen],
            ["/services/:id", ServiceFormScreen],
            ["/services", ServicesScreen],
            ["/groups", GroupsScreen],
          ]),
          ...scoped("policies", [
            ["/policies/versions", VersionsScreen],
            ["/policies", PolicyEditorScreen],
          ]),
          ...scoped("rules", [
            ["/rules/test", RuleTestScreen],
            ["/rules/new", RuleEditScreen],
            ["/rules/edit/:id", RuleEditScreen],
            ["/rules", RulesScreen],
          ]),
          ...scoped("lists", [
            ["/lists/new", ListEntryNewScreen],
            ["/lists", ListsScreen],
          ]),
          ...scoped("bans", [
            ["/bans/new", BanNewScreen],
            ["/bans/auto", AutoBansScreen],
            ["/bans/:id", BanDetailScreen],
            ["/bans", BansScreen],
          ]),
          // One route, so opening an event's drawer keeps the list mounted.
          ...scoped("events", [["/events/*", EventsScreen]]),
          ...scoped("audit", [
            ["/audit/:n", AuditEntryScreen],
            ["/audit", AuditScreen],
          ]),
          ...scoped("approvals", [
            ["/approvals/:id", ApprovalDetailScreen],
            ["/approvals", ApprovalsScreen],
          ]),
          ...scoped("agents", [
            ["/agents/new", AgentNewScreen],
            ["/agents/:id", AgentDetailScreen],
            ["/agents", AgentsScreen],
          ]),
          ...scoped("partners", [
            ["/partners/new", PartnerFormScreen],
            ["/partners/settings", PartnerSettingsScreen],
            ["/partners/signature-base", SignatureBaseScreen],
            ["/partners/clients/:id/edit", PartnerFormScreen],
            ["/partners/clients/:id", PartnerDetailScreen],
            ["/partners", PartnersScreen],
          ]),
          // One route: the tabs and their forms read the rest of the path.
          ...scoped("alerts", [
            ["/alerts/*", AlertsScreen],
            ["/alerts", AlertsScreen],
          ]),
          // The setting is the control plane's, whatever scope is on screen.
          { path: "/sessions", element: guard("sessions", <SessionsScreen />) },
          { path: "/api/*", element: guard("api", <ApiReferenceScreen />) },
          { path: "/api", element: guard("api", <ApiReferenceScreen />) },
        ]}
        notFound={<NotFound />}
      />
    </Layout>
  );
}

/** See the module's description. */
export function App() {
  const { scope } = useScope();
  const sections = <Sections scope={scope} />;
  return (
    <LiveProvider scope={scope}>
      {scope === null ? (
        sections
      ) : (
        <ScopePermissions scope={scope}>{sections}</ScopePermissions>
      )}
    </LiveProvider>
  );
}
