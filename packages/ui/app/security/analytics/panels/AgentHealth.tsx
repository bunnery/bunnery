/**
 * Agent health (ui.md §7, PR-U2; `agents:read`): each agent's service, state,
 * last heartbeat and bundle version, the events its service dropped in the
 * range, its store warnings, and whether it runs on its local fallback.
 */
import { Table } from "../../../kit/components/Table";
import { formatCount, formatTime } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import { readAgents, readSeries } from "../api";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { AGENT_HEALTH_TEXT } from "./agentHealthText";

/** See the module's description. */
export function AgentHealth() {
  const t = useText(AGENT_HEALTH_TEXT);
  const f = useFormat();
  const agents = usePanelQuery("agents.list", readAgents);
  const drops = usePanelQuery("agents.drops", (c) =>
    readSeries(c, "events.dropped", {}, { groupBy: "service" }),
  );
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-agents"
      states={[agents, drops]}
    >
      {() => {
        const dropped = new Map<string, number>();
        for (const point of drops.data!.points) {
          const service = point.service ?? "";
          dropped.set(service, (dropped.get(service) ?? 0) + point.value);
        }
        const items = agents.data!.items;
        if (items.length === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        return (
          <Table label={t("tableLabel")}>
            <thead>
              <tr>
                <th scope="col">{t("agentColumn")}</th>
                <th scope="col">{t("serviceColumn")}</th>
                <th scope="col">{t("stateColumn")}</th>
                <th
                  scope="col"
                  data-priority="2"
                >
                  {t("lastSeenColumn")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("bundleColumn")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("droppedColumn")}
                </th>
                <th
                  scope="col"
                  data-priority="3"
                >
                  {t("storeColumn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((agent) => {
                const warnings = agent.reported?.warnings ?? [];
                const store = warnings.filter((warning) =>
                  warning.kind.startsWith("store."),
                );
                const fallback = store.some(
                  (warning) => warning.kind === "store.unavailable",
                );
                return (
                  <tr key={agent.id}>
                    <td className="mono">{agent.id}</td>
                    <td>{agent.service}</td>
                    <td>{agent.status}</td>
                    <td>
                      {agent.lastSeen === null
                        ? t("never")
                        : formatTime(agent.lastSeen, f.locale)}
                    </td>
                    <td>{agent.reported?.bundleVersion ?? t("none")}</td>
                    <td>
                      {formatCount(dropped.get(agent.service) ?? 0, f.locale)}
                    </td>
                    <td data-testid={`agent-store-${agent.id}`}>
                      {fallback
                        ? t("storeFallback")
                        : store.length > 0
                          ? store.map((warning) => warning.kind).join(", ")
                          : t("storeOk")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        );
      }}
    </Panel>
  );
}
