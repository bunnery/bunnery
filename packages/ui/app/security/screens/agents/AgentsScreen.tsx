/**
 * The agents (ui.md §8, control-plane.md §7): each agent's key and health,
 * a page at a time — its service, state (late after 3 missed heartbeats,
 * offline after 10), last heartbeat, the bundle version and signing key it
 * last verified, the bans it holds, and what it reported wrong (warnings,
 * ban reports dropped). With `agents:write`, **New agent** makes a key for
 * a service, its secret shown once.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "../../../kit/components/Badge";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import { useFormat, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { UrlPager } from "../../components/UrlPager";
import { useUrlCursor } from "../../components/urlCursor";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { agentKeys, notConfigured, STATUS } from "./agentQueries";
import { AGENTS_TEXT } from "./agentsText";
import { AGENT_STATUS_TEXT } from "./statusText";

/** The option's name in the "no agents" notice, as code. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Props of {@link AgentsScreen}. */
export interface AgentsScreenProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function AgentsScreen({ scope }: AgentsScreenProps) {
  const t = useText(AGENTS_TEXT);
  const tStatus = useText(AGENT_STATUS_TEXT);
  const f = useFormat();
  const { client } = useSecurityClient();
  const position = useUrlCursor(50);
  const canWrite = useCan("agents:write");
  const page = useQuery({
    queryKey: agentKeys.list(position.cursor, position.limit),
    refetchInterval: 15_000,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/agents", {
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
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  return (
    <div
      className="screen"
      data-testid="agents"
    >
      <PageHeader
        title={t("title")}
        {...(canWrite
          ? {
              actions: (
                <Link
                  className="btn btn-primary btn-sm"
                  to={`/agents/new?${scopeQuery}`}
                  data-testid="new-agent"
                >
                  {t("newAgent")}
                </Link>
              ),
            }
          : {})}
      />
      {page.isError ? (
        notConfigured(page.error) ? (
          <p data-testid="agents-off">{t.rich("off", { code: codeTag })}</p>
        ) : (
          <ErrorView
            error={page.error}
            title={t("readFailed")}
            onRetry={() => void page.refetch()}
          />
        )
      ) : (
        <>
          <Table
            label={t("title")}
            testId="agents-table"
            empty={
              page.data !== undefined && page.data.items.length === 0 ? (
                <div data-testid="agents-empty">
                  <EmptyState
                    title={t("emptyTitle")}
                    description={t("emptyDescription")}
                    {...(canWrite
                      ? {
                          action: (
                            <Link
                              className="btn btn-secondary btn-sm"
                              to={`/agents/new?${scopeQuery}`}
                            >
                              {t("newAgent")}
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
                <th scope="col">{t("colAgent")}</th>
                <th scope="col">{t("colService")}</th>
                <th scope="col">{t("colState")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colLastSeen")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("colBundle")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("colBans")}
                </th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("colReported")}
                </th>
              </tr>
            </thead>
            <tbody>
              {(page.data?.items ?? []).map((agent) => {
                const status = STATUS[agent.status];
                const reported = agent.reported;
                const warnings = reported?.warnings?.length ?? 0;
                const dropped = reported?.bansDropped ?? 0;
                return (
                  <tr
                    key={agent.id}
                    data-testid="agent-row"
                  >
                    <td>
                      <Link
                        to={`/agents/${encodeURIComponent(agent.id)}?${scopeQuery}`}
                      >
                        {agent.name}
                      </Link>
                      {agent.name === agent.id ? null : (
                        <span className="muted">
                          {" "}
                          {t("agentId", { id: agent.id })}
                        </span>
                      )}
                    </td>
                    <td>{agent.service}</td>
                    <td>
                      <Badge tone={status.tone}>{tStatus(status.label)}</Badge>
                    </td>
                    <td>{when(agent.lastSeen)}</td>
                    <td>
                      {reported?.bundleVersion == null
                        ? "—"
                        : t("bundle", {
                            version: reported.bundleVersion,
                            key: reported.bundleKeyId ?? "?",
                          })}
                      {reported?.bundleExpired === true ? (
                        <Badge tone="warning">{t("expired")}</Badge>
                      ) : null}
                    </td>
                    <td>
                      {reported === null ? "—" : f.number(reported.banCount)}
                    </td>
                    <td data-testid="agent-reported">
                      {warnings === 0 && dropped === 0
                        ? "—"
                        : dropped === 0
                          ? t("warnings", { count: warnings })
                          : warnings === 0
                            ? t("dropped", { count: dropped })
                            : t("warningsAndDropped", { warnings, dropped })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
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
