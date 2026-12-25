/** The screens loaded on demand (the kit's `onDemand`): the first load carries the shell and the analytics page's frame. */
import { onDemand } from "../../kit/onDemand";
import { loading } from "../loadingText";

/** `/api`, on demand: the reference viewer is the largest part of the app. */
export const ApiReferenceScreen = onDemand(
  async () => (await import("./ApiReference")).ApiReference,
  loading("apiReference"),
);

/** Props of a screen of a scope. */
interface ScopeProps {
  /** The scope on screen. */
  scope: string;
}

/** `/bans`, on demand. */
export const BansScreen = onDemand<ScopeProps>(
  async () => (await import("./bans/BansScreen")).BansScreen,
  loading("bans"),
);

/** `/bans/new`, on demand. */
export const BanNewScreen = onDemand<ScopeProps>(
  async () => (await import("./bans/BanNew")).BanNew,
  loading("banNew"),
);

/** `/bans/:id`, on demand. */
export const BanDetailScreen = onDemand<ScopeProps>(
  async () => (await import("./bans/BanDetail")).BanDetail,
  loading("banDetail"),
);

/** `/bans/auto`, on demand. */
export const AutoBansScreen = onDemand<ScopeProps>(
  async () => (await import("./bans/AutoBans")).AutoBans,
  loading("autoBans"),
);

/** `/lists`, on demand. */
export const ListsScreen = onDemand<ScopeProps>(
  async () => (await import("./lists/ListsScreen")).ListsScreen,
  loading("lists"),
);

/** `/lists/new`, on demand. */
export const ListEntryNewScreen = onDemand<ScopeProps>(
  async () => (await import("./lists/ListEntryNew")).ListEntryNew,
  loading("listEntryNew"),
);

/** `/events` and `/events/:id`, on demand. */
export const EventsScreen = onDemand<ScopeProps>(
  async () => (await import("./events/EventsScreen")).EventsScreen,
  loading("events"),
);

/** `/services`, on demand. */
export const ServicesScreen = onDemand<ScopeProps>(
  async () => (await import("./services/ServicesScreen")).ServicesScreen,
  loading("services"),
);

/** `/services/new` and `/services/:id`, on demand. */
export const ServiceFormScreen = onDemand<ScopeProps>(
  async () => (await import("./services/ServiceForm")).ServiceForm,
  loading("serviceForm"),
);

/** `/groups`, on demand. */
export const GroupsScreen = onDemand<ScopeProps>(
  async () => (await import("./services/GroupsScreen")).GroupsScreen,
  loading("groups"),
);

/** `/policies`, on demand. */
export const PolicyEditorScreen = onDemand<ScopeProps>(
  async () => (await import("./policies/PolicyEditor")).PolicyEditor,
  loading("policyEditor"),
);

/** The policy editor's CAPTCHA tab, a chunk of its own beside the editor's. */
export const CaptchaTabSection = onDemand(
  async () => (await import("./policies/captcha/CaptchaTab")).CaptchaTab,
  "Loading the CAPTCHA rules",
);
/** `/policies/versions`, on demand. */
export const VersionsScreen = onDemand<ScopeProps>(
  async () => (await import("./policies/VersionsScreen")).VersionsScreen,
  loading("versions"),
);

/** `/audit`, on demand. */
export const AuditScreen = onDemand<ScopeProps>(
  async () => (await import("./audit/AuditScreen")).AuditScreen,
  loading("audit"),
);

/** `/audit/:n`, on demand. */
export const AuditEntryScreen = onDemand<ScopeProps>(
  async () => (await import("./audit/AuditEntry")).AuditEntry,
  loading("auditEntry"),
);

/** `/agents`, on demand. */
export const AgentsScreen = onDemand<ScopeProps>(
  async () => (await import("./agents/AgentsScreen")).AgentsScreen,
  loading("agents"),
);

/** `/agents/new`, on demand. */
export const AgentNewScreen = onDemand<ScopeProps>(
  async () => (await import("./agents/AgentNew")).AgentNew,
  loading("agentNew"),
);

/** `/agents/:id`, on demand. */
export const AgentDetailScreen = onDemand<ScopeProps>(
  async () => (await import("./agents/AgentDetail")).AgentDetail,
  loading("agentDetail"),
);

/** `/partners`, on demand. */
export const PartnersScreen = onDemand<ScopeProps>(
  async () => (await import("./partners/PartnersScreen")).PartnersScreen,
  "Loading the partner clients",
);

/** `/partners/new` and `/partners/clients/:id/edit`, on demand. */
export const PartnerFormScreen = onDemand<ScopeProps>(
  async () => (await import("./partners/PartnerForm")).PartnerForm,
  "Loading the partner client form",
);

/** `/partners/clients/:id`, on demand. */
export const PartnerDetailScreen = onDemand<ScopeProps>(
  async () => (await import("./partners/PartnerDetail")).PartnerDetail,
  "Loading the partner client",
);

/** `/partners/settings`, on demand. */
export const PartnerSettingsScreen = onDemand<ScopeProps>(
  async () => (await import("./partners/PartnerSettings")).PartnerSettings,
  "Loading the gateway settings",
);

/** `/partners/signature-base`, on demand. */
export const SignatureBaseScreen = onDemand<ScopeProps>(
  async () => (await import("./partners/SignatureBaseTool")).SignatureBaseTool,
  "Loading the signature base tool",
);

/** `/alerts` and its tabs, on demand. */
export const AlertsScreen = onDemand<ScopeProps>(
  async () => (await import("./alerts/AlertsScreen")).AlertsScreen,
  loading("alerts"),
);

/** `/approvals`, on demand. */
export const ApprovalsScreen = onDemand<ScopeProps>(
  async () => (await import("./approvals/ApprovalsScreen")).ApprovalsScreen,
  loading("approvals"),
);

/** `/approvals/:id`, on demand. */
export const ApprovalDetailScreen = onDemand<ScopeProps>(
  async () => (await import("./approvals/ApprovalDetail")).ApprovalDetail,
  loading("approvalDetail"),
);

/** `/rules`, on demand. */
export const RulesScreen = onDemand<ScopeProps>(
  async () => (await import("./rules/RulesScreen")).RulesScreen,
  loading("rules"),
);

/** `/rules/new` and `/rules/edit/:id`, on demand. */
export const RuleEditScreen = onDemand<ScopeProps>(
  async () => (await import("./rules/RuleEdit")).RuleEdit,
  loading("ruleEdit"),
);

/** `/rules/test`, on demand. */
export const RuleTestScreen = onDemand<ScopeProps>(
  async () => (await import("./rules/RuleTest")).RuleTest,
  loading("ruleTest"),
);

/** `/sessions`, on demand: the idle timeout's setting. */
export const SessionsScreen = onDemand(
  async () => (await import("./sessions/SessionsScreen")).SessionsScreen,
  loading("sessions"),
);
