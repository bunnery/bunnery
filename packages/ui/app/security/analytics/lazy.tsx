/** The analytics panels, each a chunk loaded on demand (ui.md §7: "each component a lazy chunk", PR-U2). */
import { onDemand } from "../../kit/onDemand";
import { loading } from "../loadingText";
import type { TopOffendersProps } from "./panels/TopOffenders";
import type { HeadlineProps } from "./panels/Headline";

/** Headline totals. */
export const HeadlinePanel = onDemand<HeadlineProps>(
  async () => (await import("./panels/Headline")).Headline,
  loading("headline"),
);
/** Traffic over time. */
export const TrafficPanel = onDemand(
  async () => (await import("./panels/Traffic")).Traffic,
  loading("traffic"),
);
/** The outcome mix. */
export const OutcomeMixPanel = onDemand(
  async () => (await import("./panels/OutcomeMix")).OutcomeMix,
  loading("outcomeMix"),
);
/** Top offenders. */
export const TopOffendersPanel = onDemand<TopOffendersProps>(
  async () => (await import("./panels/TopOffenders")).TopOffenders,
  loading("topOffenders"),
);
/** Per-rule hits. */
export const RuleHitsPanel = onDemand(
  async () => (await import("./panels/RuleHits")).RuleHits,
  loading("ruleHits"),
);
/** Services and routes. */
export const ServicesRoutesPanel = onDemand(
  async () => (await import("./panels/ServicesRoutes")).ServicesRoutes,
  loading("servicesRoutes"),
);
/** Geography and ASN. */
export const GeographyPanel = onDemand(
  async () => (await import("./panels/Geography")).Geography,
  loading("geography"),
);
/** The ban timeline. */
export const BanTimelinePanel = onDemand(
  async () => (await import("./panels/BanTimeline")).BanTimeline,
  loading("banTimeline"),
);
/** The activity feed. */
export const ActivityFeedPanel = onDemand(
  async () => (await import("./panels/ActivityFeed")).ActivityFeed,
  loading("activityFeed"),
);
/** Credential stuffing. */
export const CredentialStuffingPanel = onDemand(
  async () => (await import("./panels/CredentialStuffing")).CredentialStuffing,
  loading("credentialStuffing"),
);
/** Agent health. */
export const AgentHealthPanel = onDemand(
  async () => (await import("./panels/AgentHealth")).AgentHealth,
  loading("agentHealth"),
);
/** Identifier patterns. */
export const PatternsPanel = onDemand(
  async () => (await import("./panels/Patterns")).Patterns,
  loading("patterns"),
);
/** IP-intel sources. */
export const IntelSourcesPanel = onDemand(
  async () => (await import("./panels/IntelSources")).IntelSources,
  loading("intelSources"),
);

/** CAPTCHA checks, failures and scores. */
export const CaptchaPanel = onDemand(
  async () => (await import("./panels/Captcha")).Captcha,
  "Loading CAPTCHA figures",
);

/** Every panel's loader, for the tests' preload. */
export const PANEL_LOADERS = [
  () => import("./panels/Headline"),
  () => import("./panels/Traffic"),
  () => import("./panels/OutcomeMix"),
  () => import("./panels/TopOffenders"),
  () => import("./panels/RuleHits"),
  () => import("./panels/ServicesRoutes"),
  () => import("./panels/Geography"),
  () => import("./panels/BanTimeline"),
  () => import("./panels/ActivityFeed"),
  () => import("./panels/CredentialStuffing"),
  () => import("./panels/AgentHealth"),
  () => import("./panels/Patterns"),
  () => import("./panels/IntelSources"),
  () => import("./panels/Captcha"),
] as const;
