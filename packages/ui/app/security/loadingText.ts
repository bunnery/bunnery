/**
 * The labels of the spinners shown while a screen's or an analytics panel's
 * code loads (the kit's `onDemand`): in the first load, so each is read at
 * render in the locale shown.
 */
import type { LabelKeys, OnDemandMessage } from "../kit/onDemand";
import { defineMessages } from "../kit/i18n";

/** The loading labels' messages. */
export const LOADING_TEXT = defineMessages("security.loading", {
  /** The spinner's label while the code of the `/api` screen loads. */
  apiReference: "Loading the API reference",
  /** The spinner's label while the code of the `/bans` screen loads. */
  bans: "Loading the bans",
  /** The spinner's label while the code of the `/bans/new` screen loads. */
  banNew: "Loading the ban form",
  /** The spinner's label while the code of the `/bans/:id` screen loads. */
  banDetail: "Loading the ban",
  /** The spinner's label while the code of the `/bans/auto` screen loads. */
  autoBans: "Loading the automatic bans",
  /** The spinner's label while the code of the `/lists` screen loads. */
  lists: "Loading the lists",
  /** The spinner's label while the code of the `/lists/new` screen loads. */
  listEntryNew: "Loading the list-entry form",
  /** The spinner's label while the code of the `/events` screen loads. */
  events: "Loading the events",
  /** The spinner's label while the code of the `/services` screen loads. */
  services: "Loading the services",
  /** The spinner's label while the code of the `/services/new` screen loads. */
  serviceForm: "Loading the service",
  /** The spinner's label while the code of the `/groups` screen loads. */
  groups: "Loading the groups",
  /** The spinner's label while the code of the `/policies` screen loads. */
  policyEditor: "Loading the policy",
  /** The spinner's label while the code of the `/policies/versions` screen loads. */
  versions: "Loading the versions",
  /** The spinner's label while the code of the `/audit` screen loads. */
  audit: "Loading the audit log",
  /** The spinner's label while the code of the `/audit/:n` screen loads. */
  auditEntry: "Loading the audit entry",
  /** The spinner's label while the code of the `/agents` screen loads. */
  agents: "Loading the agents",
  /** The spinner's label while the code of the `/agents/new` screen loads. */
  agentNew: "Loading the agent form",
  /** The spinner's label while the code of the `/agents/:id` screen loads. */
  agentDetail: "Loading the agent",
  /** The spinner's label while the code of the `/alerts` screen loads. */
  alerts: "Loading the alerts",
  /** The spinner's label while the code of the `/approvals` screen loads. */
  approvals: "Loading the approvals",
  /** The spinner's label while the code of the `/approvals/:id` screen loads. */
  approvalDetail: "Loading the approval",
  /** The spinner's label while the code of the `/rules` screen loads. */
  rules: "Loading the request rules",
  /** The spinner's label while the code of the `/rules/new` screen loads. */
  ruleEdit: "Loading the rule editor",
  /** The spinner's label while the code of the `/rules/test` screen loads. */
  ruleTest: "Loading test a request",
  /** The spinner's label while the code of the `/sessions` screen loads. */
  sessions: "Loading the session setting",
  /** The spinner's label while the analytics panel of headline totals loads. */
  headline: "Loading the headline",
  /** The spinner's label while the analytics panel of traffic over time loads. */
  traffic: "Loading traffic",
  /** The spinner's label while the analytics panel of the outcome mix loads. */
  outcomeMix: "Loading the outcome mix",
  /** The spinner's label while the analytics panel of top offenders loads. */
  topOffenders: "Loading top offenders",
  /** The spinner's label while the analytics panel of per-rule hits loads. */
  ruleHits: "Loading rule hits",
  /** The spinner's label while the analytics panel of services and routes loads. */
  servicesRoutes: "Loading services",
  /** The spinner's label while the analytics panel of geography and ASN loads. */
  geography: "Loading geography",
  /** The spinner's label while the analytics panel of the ban timeline loads. */
  banTimeline: "Loading the ban timeline",
  /** The spinner's label while the analytics panel of the activity feed loads. */
  activityFeed: "Loading the activity feed",
  /** The spinner's label while the analytics panel of credential stuffing loads. */
  credentialStuffing: "Loading sign-in figures",
  /** The spinner's label while the analytics panel of agent health loads. */
  agentHealth: "Loading agent health",
  /** The spinner's label while the analytics panel of identifier patterns loads. */
  patterns: "Loading patterns",
  /** The spinner's label while the analytics panel of iP-intel sources loads. */
  intelSources: "Loading IP-intel sources",
  /** The spinner's label while the code of the analytics page's CAPTCHA panel loads. */
  captchaFigures: "Loading CAPTCHA figures",
  /** The spinner's label while the code of the policy editor's CAPTCHA tab loads. */
  captchaRules: "Loading the CAPTCHA rules",
  /** The spinner's label while the code of the `/partners` screen loads. */
  partners: "Loading the partner clients",
  /** The spinner's label while the code of the `/partners/new` screen loads. */
  partnerForm: "Loading the partner client form",
  /** The spinner's label while the code of the `/partners/clients/:id` screen loads. */
  partnerDetail: "Loading the partner client",
  /** The spinner's label while the code of the `/partners/settings` screen loads. */
  partnerSettings: "Loading the gateway settings",
  /** The spinner's label while the code of the `/partners/signature-base` screen loads. */
  signatureBase: "Loading the signature base tool",
});

/** The messages of {@link LOADING_TEXT}. */
type LoadingMessages = (typeof LOADING_TEXT)["messages"];

/** The loading label of the message at `key`, for `onDemand`. */
export function loading(
  key: LabelKeys<LoadingMessages>,
): OnDemandMessage<LoadingMessages> {
  return { text: LOADING_TEXT, key };
}
