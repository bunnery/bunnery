/** The agent health panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Agent health. */
export const AGENT_HEALTH_TEXT = defineMessages("security.analyticsAgents", {
  /** The panel's title. */
  title: "Agent health",
  /** The spinner's label while it loads. */
  loading: "Loading agent health",
  /** Shown when there is no agent. */
  empty: "No agent.",
  /** The table's accessible name. */
  tableLabel: "Agents",
  /** The agent column. */
  agentColumn: "Agent",
  /** The service column. */
  serviceColumn: "Service",
  /** The state column. */
  stateColumn: "State",
  /** The last heartbeat column. */
  lastSeenColumn: "Last seen",
  /** The bundle version column. */
  bundleColumn: "Bundle",
  /** The events dropped column. */
  droppedColumn: "Events dropped",
  /** The store column. */
  storeColumn: "Store",
  /** The last seen cell of an agent never seen. */
  never: "never",
  /** A cell with no value. */
  none: "—",
  /** The store cell of an agent whose store is down, running on its local fallback. */
  storeFallback: "Down: on its local fallback",
  /** The store cell of an agent with no store warning. */
  storeOk: "OK",
});
