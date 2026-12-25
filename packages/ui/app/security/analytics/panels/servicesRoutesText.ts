/** The services and routes panel's messages, and the decision latency's reading. */
import { defineMessages } from "../../../kit/i18n";

/** Per service and per route. */
export const SERVICES_ROUTES_TEXT = defineMessages(
  "security.analyticsServices",
  {
    /** The panel's title. */
    title: "Services and routes",
    /** The spinner's label while it loads. */
    loading: "Loading services and routes",
    /** A service or route the events did not name. */
    unknown: "(unknown)",
    /** A service's figure: `requests` and `blocked` are its counts, `p95` its p95 decision latency as read. */
    serviceText: "{requests, number} ({blocked, number} blocked), p95 {p95}",
    /** One service in the chart's text summary; `label` is the service, `text` its figure. */
    summaryItem: "{label}: {text}",
    /** The chart's title. */
    byService: "By service",
    /** The chart's summary when nothing was counted. */
    noRequests: "No requests.",
    /** The services table's service column. */
    serviceColumn: "Service",
    /** The requests columns. */
    requestsColumn: "Requests",
    /** The service selector's empty choice. */
    choose: "Choose a service",
    /** The service selector's accessible name. */
    chooseLabel: "Drill down to a service's routes",
    /** The service selector's first option. */
    chooseOption: "Choose a service for its routes",
    /** The routes table's accessible name; `service` is the service's id. */
    routesLabel: "Routes of {service}",
    /** The routes table's route column. */
    routeColumn: "Route",
    /** The routes table's blocked column. */
    blockedColumn: "Blocked",
    /** A latency with no decision counted. */
    latencyNone: "—",
    /** The p95 decision latency past the histogram's last edge. */
    latencyOver: "over the last edge",
    /** The p95 decision latency at or under a bucket's edge; `edge` is the edge in milliseconds, as the histogram names it. */
    latencyAtMost: "≤ {edge} ms",
  },
);
