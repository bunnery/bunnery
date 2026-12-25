/** The services list's text. */
import { defineMessages } from "../../../kit/i18n";

/** The services list's messages. */
export const SERVICES_TEXT = defineMessages("security.services", {
  /** The screen's title, and the table's name read by screen readers. */
  title: "Services",
  /** The button that opens a new service's form, in the header and in the empty state. */
  newService: "New service",
  /** The error shown when the list could not be read. */
  readFailed: "The services could not be read",
  /** The empty list's title. */
  emptyTitle: "No service yet.",
  /** The empty list's explanation. */
  emptyDescription:
    "A service is an application whose agents report here and take its policy.",
  /** The column of each service's name. */
  colService: "Service",
  /** The column of the groups each service belongs to. */
  colGroups: "Groups",
  /** The column of each service's environment. */
  colEnvironment: "Environment",
  /** The column of each service's topology (a, b or c). */
  colTopology: "Topology",
  /** The column of each service's agents' health. */
  colAgents: "Agents",
  /** The column of each service's requests a minute over the last hour. */
  colRate: "Requests/min",
  /** The column of the share of each service's requests refused over the last hour. */
  colBlocked: "Blocked",
  /** The column of each service's policy mode. */
  colMode: "Mode",
  /** The link from a service's row to its policy. */
  policy: "Policy",
  /** A service with no agent. */
  noAgent: "No agent",
  /** Agents in the `ok` state; `count` is how many. */
  agentsOk: "{count, number} ok",
  /** Agents in the `late` state (3 missed heartbeats); `count` is how many. */
  agentsLate: "{count, number} late",
  /** Agents in the `offline` state (10 missed heartbeats); `count` is how many. */
  agentsOffline: "{count, number} offline",
  /** Agents whose signatures fail; `count` is how many. */
  agentsSignatureFailing: "{count, number} signature-failing",
  /** Agents that never sent a heartbeat; `count` is how many. */
  agentsNeverSeen: "{count, number} never-seen",
  /** Agents whose key could not be read; `count` is how many. */
  agentsUnreadable: "{count, number} unreadable",
  /** Agents in a state this screen does not know; `count` is how many, `state` the state as the API names it. */
  agentsInState: "{count, number} {state}",
  /** A bundle version the agents enforce; `version` is its number. */
  bundleVersion: "v{version}",
  /** The bundle versions a service's agents enforce; `versions` is the list of versions, joined with commas ("v7, v6"). */
  bundles: "bundle {versions}",
  /** The same, with the latest version published; `latest` is its number. */
  bundlesOfLatest: "bundle {versions} of v{latest}",
  /** The same, with the signing keys the agents report; `keys` is the list of key ids. */
  bundlesKeys: "bundle {versions}, key {keys}",
  /** The same, with the latest version published and the signing keys; `latest` is its number, `keys` the list of key ids. */
  bundlesOfLatestKeys: "bundle {versions} of v{latest}, key {keys}",
  /** A service whose effective policy does not compile, in the mode column. */
  doesNotCompile: "Does not compile",
  /** The pager's name, read by screen readers. */
  pagerLabel: "Services pages",
});
