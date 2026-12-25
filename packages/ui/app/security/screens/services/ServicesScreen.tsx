/**
 * `/services` (ui.md §3): the services a page at a time (the cursor trail in
 * the URL), each with its groups, environment and topology, its agents'
 * health (their states, the bundle version they enforce against the
 * latest, the signing key), its requests a minute and blocked share over
 * the last hour, and its policy's mode with how many items run in dry run.
 * The figures each need their own permission and are absent without it;
 * the per-service reads (the effective policy and the latest bundle) are
 * made for the first 50 rows of the page only. Links lead to a service's
 * form and its policy editor; **New service** with `services:write`.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import type { Text } from "../../../kit/i18n";
import { useFormat, useText } from "../../../kit/i18n";
import { ANALYTICS_KEY } from "../../analytics/usePanelQuery";
import { readAgents, readSeries } from "../../analytics/api";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { useSecurityClient } from "../../context";
import { useGlobalCanFn } from "../../meta/hooks";
import { Link } from "../../router";
import { SCOPE_PARAM } from "../../scope/scope";
import { agentSummary, modeSummary, trafficByService } from "./figures";
import { servicesKeys } from "./queries";
import { ServicesNav } from "./ServicesNav";
import { SERVICES_TEXT } from "./servicesText";

/** The most rows whose per-service figures are read. */
const FIGURE_ROWS = 50;

/** The formatters of the locale shown. */
type Formats = ReturnType<typeof useFormat>;

/** The messages of agents in a state this screen knows. */
type AgentStateKey = Exclude<
  Extract<keyof typeof SERVICES_TEXT.messages, `agents${string}`>,
  "agentsInState"
>;

/** The message of the agents in each state the API names. */
const STATE_KEYS: Readonly<Record<string, AgentStateKey | undefined>> = {
  ok: "agentsOk",
  late: "agentsLate",
  offline: "agentsOffline",
  "signature-failing": "agentsSignatureFailing",
  "never-seen": "agentsNeverSeen",
  unreadable: "agentsUnreadable",
};

/** A share as a percentage. */
function percent(f: Formats, share: number | null): string {
  const digits = share !== null && share < 0.1 ? 1 : 0;
  return share === null
    ? "—"
    : f.number(share, {
        style: "percent",
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
}

/**
 * The bundle versions a service's agents enforce, against the latest
 * published (`null` when unknown), with the signing keys they report.
 */
function bundleText(
  t: Text<typeof SERVICES_TEXT.messages>,
  bundles: readonly number[],
  latest: number | null,
  keys: readonly string[],
): string {
  const versions = bundles
    .map((version) => t("bundleVersion", { version }))
    .join(", ");
  if (keys.length === 0) {
    return latest === null
      ? t("bundles", { versions })
      : t("bundlesOfLatest", { versions, latest });
  }
  const keyList = keys.join(", ");
  return latest === null
    ? t("bundlesKeys", { versions, keys: keyList })
    : t("bundlesOfLatestKeys", { versions, latest, keys: keyList });
}

/** See the module's description. */
export function ServicesScreen() {
  const t = useText(SERVICES_TEXT);
  const f = useFormat();
  const { client } = useSecurityClient();
  const can = useGlobalCanFn();
  const position = useUrlCursor(50);
  const page = useQuery({
    queryKey: servicesKeys.page(position.cursor, position.limit),
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/services", {
          query: {
            limit: position.limit,
            ...(position.cursor === undefined
              ? {}
              : { cursor: position.cursor }),
          },
          signal,
        }),
      ),
  });
  const agents = useQuery({
    queryKey: [ANALYTICS_KEY, "agents"],
    enabled: can("agents:read"),
    queryFn: ({ signal }) => readAgents({ client, signal }),
  });
  const traffic = useQuery({
    queryKey: servicesKeys.traffic(),
    enabled: can("analytics:read"),
    queryFn: async ({ signal }) =>
      trafficByService(
        await readSeries(
          {
            client,
            scope: "global",
            range: { kind: "preset", seconds: 3_600 },
            signal,
          },
          "requests",
          {},
          { groupBy: "service", tier: "minute" },
        ),
        60,
      ),
  });
  const rows = page.data?.items ?? [];
  const figured = rows.slice(0, FIGURE_ROWS);
  const effective = useQueries({
    queries: figured.map((service) => ({
      queryKey: servicesKeys.effective(service.id),
      enabled: can("policy:read"),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        dataOf(
          client.get("/services/:id/effective", {
            params: { id: service.id },
            signal,
          }),
        ),
    })),
  });
  const bundles = useQueries({
    queries: figured.map((service) => ({
      queryKey: servicesKeys.bundle(service.id),
      enabled: can("bundles:read"),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        try {
          const bundle = await dataOf(
            client.get("/services/:id/bundle", {
              params: { id: service.id },
              signal,
            }),
          );
          return typeof bundle.version === "number" ? bundle.version : null;
        } catch (error) {
          // A service with nothing published has no bundle yet.
          if (isApiError(error) && error.status === 404) return null;
          throw error;
        }
      },
    })),
  });
  const canWrite = can("services:write");
  return (
    <div
      className="screen"
      data-testid="services"
    >
      <PageHeader
        title={t("title")}
        {...(canWrite
          ? {
              actions: (
                <Link
                  className="btn btn-primary btn-sm"
                  to="/services/new"
                  data-testid="new-service"
                >
                  {t("newService")}
                </Link>
              ),
            }
          : {})}
      />
      <ServicesNav current="services" />
      {page.isError ? (
        <ErrorView
          error={page.error}
          title={t("readFailed")}
          onRetry={() => void page.refetch()}
        />
      ) : (
        <>
          <div data-testid="services-table">
            <Table
              label={t("title")}
              empty={
                page.data !== undefined && rows.length === 0 ? (
                  <div data-testid="services-empty">
                    <EmptyState
                      title={t("emptyTitle")}
                      description={t("emptyDescription")}
                      {...(canWrite
                        ? {
                            action: (
                              <Link
                                className="btn btn-secondary btn-sm"
                                to="/services/new"
                              >
                                {t("newService")}
                              </Link>
                            ),
                          }
                        : {})}
                    />
                  </div>
                ) : undefined
              }
            >
              <thead>
                <tr>
                  <th scope="col">{t("colService")}</th>
                  <th
                    scope="col"
                    data-priority="2"
                  >
                    {t("colGroups")}
                  </th>
                  <th
                    scope="col"
                    data-priority="3"
                  >
                    {t("colEnvironment")}
                  </th>
                  <th
                    scope="col"
                    data-priority="3"
                  >
                    {t("colTopology")}
                  </th>
                  {can("agents:read") ? (
                    <th
                      scope="col"
                      data-priority="3"
                    >
                      {t("colAgents")}
                    </th>
                  ) : null}
                  {can("analytics:read") ? (
                    <>
                      <th
                        scope="col"
                        data-priority="2"
                      >
                        {t("colRate")}
                      </th>
                      <th scope="col">{t("colBlocked")}</th>
                    </>
                  ) : null}
                  {can("policy:read") ? (
                    <th scope="col">{t("colMode")}</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((service, index) => {
                  const summary =
                    agents.data === undefined
                      ? undefined
                      : agentSummary(agents.data.items, service.id);
                  const latest = bundles[index]?.data;
                  const figures = traffic.data?.get(service.id);
                  const policy = effective[index]?.data?.policy;
                  return (
                    <tr
                      key={service.id}
                      data-testid="service-row"
                    >
                      <th scope="row">
                        <Link
                          to={`/services/${encodeURIComponent(service.id)}`}
                        >
                          {service.name}
                        </Link>{" "}
                        <span className="muted">
                          (<code>{service.id}</code>)
                        </span>{" "}
                        <Link
                          to={`/policies?${SCOPE_PARAM}=${encodeURIComponent(`service:${service.id}`)}`}
                          data-testid="service-policy-link"
                        >
                          {t("policy")}
                        </Link>
                      </th>
                      <td>{service.groups.join(", ") || "—"}</td>
                      <td>{service.environment || "—"}</td>
                      <td>{service.topology}</td>
                      {can("agents:read") ? (
                        <td data-testid="service-agents">
                          {summary === undefined
                            ? "…"
                            : summary.count === 0
                              ? t("noAgent")
                              : Object.entries(summary.states)
                                  .map(([state, count]) => {
                                    const key = STATE_KEYS[state];
                                    return key === undefined
                                      ? t("agentsInState", { count, state })
                                      : t(key, { count });
                                  })
                                  .join(", ")}
                          {summary !== undefined &&
                          summary.bundles.length > 0 ? (
                            <span
                              className={
                                latest !== undefined &&
                                latest !== null &&
                                summary.bundles[0] !== latest
                                  ? "services-stale"
                                  : "muted"
                              }
                            >
                              {" "}
                              {bundleText(
                                t,
                                summary.bundles,
                                latest ?? null,
                                summary.keys,
                              )}
                            </span>
                          ) : null}
                        </td>
                      ) : null}
                      {can("analytics:read") ? (
                        <>
                          <td data-testid="service-rate">
                            {figures === undefined
                              ? traffic.data === undefined
                                ? "…"
                                : f.number(0)
                              : f.number(figures.perMinute, {
                                  maximumFractionDigits: 1,
                                })}
                          </td>
                          <td data-testid="service-blocked">
                            {percent(f, figures?.blockedShare ?? null)}
                          </td>
                        </>
                      ) : null}
                      {can("policy:read") ? (
                        <td data-testid="service-mode">
                          {index >= FIGURE_ROWS
                            ? "—"
                            : policy === undefined
                              ? effective[index]?.isError
                                ? t("doesNotCompile")
                                : "…"
                              : modeSummary(policy)}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
          <UrlPager
            position={position}
            page={page.data}
            label={t("pagerLabel")}
          />
        </>
      )}
    </div>
  );
}
