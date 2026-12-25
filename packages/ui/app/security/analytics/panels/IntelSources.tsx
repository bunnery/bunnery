/**
 * IP-intel sources (ui.md §7, PR-AN's heartbeat, PR-U2; `agents:read`):
 * each feed the agents report, its size, its last refresh and its last
 * failure, the newest any agent saw.
 */
import { Table } from "../../../kit/components/Table";
import { formatCount, formatTime } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import { readAgents } from "../api";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { INTEL_SOURCES_TEXT } from "./intelSourcesText";

/** A feed across the agents. */
interface Feed {
  size: number;
  refreshedAt: number | null;
  attemptedAt: number | null;
  error: string | undefined;
  agents: number;
}

/** See the module's description. */
export function IntelSources() {
  const t = useText(INTEL_SOURCES_TEXT);
  const f = useFormat();
  const agents = usePanelQuery("intel.agents", readAgents, { liveMs: 60_000 });
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-intel"
      states={[agents]}
    >
      {() => {
        const feeds = new Map<string, Feed>();
        for (const agent of agents.data!.items) {
          for (const feed of agent.reported?.intel?.feeds ?? []) {
            const known = feeds.get(feed.id);
            const newer =
              known === undefined ||
              (feed.attemptedAt ?? 0) >= (known.attemptedAt ?? 0);
            feeds.set(feed.id, {
              size: newer ? feed.size : known!.size,
              refreshedAt:
                Math.max(feed.refreshedAt ?? 0, known?.refreshedAt ?? 0) ||
                null,
              attemptedAt: newer ? feed.attemptedAt : known!.attemptedAt,
              error: newer ? feed.error : known!.error,
              agents: (known?.agents ?? 0) + 1,
            });
          }
        }
        if (feeds.size === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        return (
          <Table label={t("tableLabel")}>
            <thead>
              <tr>
                <th scope="col">{t("feedColumn")}</th>
                <th scope="col">{t("sizeColumn")}</th>
                <th scope="col">{t("lastRefreshColumn")}</th>
                <th scope="col">{t("lastFailureColumn")}</th>
                <th scope="col">{t("agentsColumn")}</th>
              </tr>
            </thead>
            <tbody>
              {[...feeds].map(([id, feed]) => (
                <tr key={id}>
                  <td className="mono">{id}</td>
                  <td>{formatCount(feed.size, f.locale)}</td>
                  <td>
                    {feed.refreshedAt === null
                      ? t("never")
                      : formatTime(feed.refreshedAt, f.locale)}
                  </td>
                  <td data-testid={`intel-error-${id}`}>
                    {feed.error ?? t("none")}
                  </td>
                  <td>{f.number(feed.agents)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        );
      }}
    </Panel>
  );
}
