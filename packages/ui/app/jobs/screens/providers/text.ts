/** The providers screen's text, a provider's readiness, and what "Test connection" found. */
import { defineMessages } from "../../../kit/i18n";

/** The providers screen's messages, and how a provider's readiness reads. */
export const PROVIDERS_TEXT = defineMessages("jobs.providers", {
  /** The screen's heading. */
  title: "Providers",
  /** The empty state's title when the caller may not read providers. */
  forbiddenTitle: "Nothing to show",
  /** The empty state's description when the caller may not read providers. */
  forbiddenDescription: "You may not read providers on this API.",
  /** The spinner's label while the list loads. */
  loading: "Loading providers",
  /** The error's heading when the list could not be read. */
  loadFailed: "Could not load providers",
  /** The empty state's title when the API's process configures no provider. */
  emptyTitle: "No providers configured",
  /** The empty state's description when the API's process configures no provider. */
  emptyDescription:
    "Compute providers appear here once the API's process configures one, e.g. for a queue's summoning.",
  /**
   * The line above the list: `core` is the provider API's version, `summon`
   * the summon facet's version and `execute` the execute facet's, all as the
   * API reports them.
   */
  apiVersions:
    "Provider API {core}, summon facet {summon}, execute facet {execute}. Ids are stable for this process's life only.",
  /** A provider card's row label: its readiness. */
  readiness: "Readiness",
  /** A provider card's row label: its facets, what it does for the app. */
  facets: "Facets",
  /** What the facets row means. */
  facetsHint:
    "What it does for this app: summon starts compute for a queue, execute carries a remote worker's requests.",
  /** The facets row when the provider carries none. */
  facetsNone: "None",
  /** A facet: the provider starts compute on a platform. */
  facetSummonLabel: "Summon",
  /** What the summon facet means. */
  facetSummonHint: "Starts compute on a platform when a queue has work.",
  /** A facet: the provider carries a remote worker's requests. */
  facetExecuteLabel: "Execute",
  /** What the execute facet means. */
  facetExecuteHint: "Carries a remote worker's requests to its executor.",
  /** What a facet this version of the UI does not know means (the facet itself shows as the API sent it). */
  facetUnknownHint: "A facet this version of the UI does not know.",
  /** A provider card's row label: its id. */
  id: "Id",
  /** A provider card's row label: its package name and version. */
  package: "Package",
  /** The button that shows the provider's config schema. */
  schemaShow: "Config schema",
  /** The button that hides the provider's config schema. */
  schemaHide: "Hide config schema",
  /** The spinner's label while the config schema loads. */
  schemaLoading: "Loading the config schema",
  /** The error's heading when the config schema could not be read. */
  schemaLoadFailed: "Could not load the config schema",
  /** The schema viewer's name, read by screen readers; `id` is the provider's id. */
  schemaLabel: "Config schema of {id}",
  /** A readiness: the provider is ready. */
  readyLabel: "Ready",
  /** What the ready readiness means. */
  readyHint: "Its config is validated and its facets are built.",
  /** A readiness: the provider's config is still being validated. */
  pendingLabel: "Pending",
  /** What the pending readiness means. */
  pendingHint:
    "Its config is still being validated. It can't be used yet, and what it declares appears once it's ready.",
  /** A readiness: the provider's config was rejected. */
  failedLabel: "Failed",
  /** What the failed readiness means. */
  failedHint:
    "Its config was rejected, or building it threw. It can't be used until it's reconfigured; Test connection says why, where the provider has one.",
  /** What a readiness this version of the UI does not know means (the readiness itself shows as the API sent it). */
  unknownHint: "A readiness this version of the UI does not know.",
});

/** "Test connection"'s messages: the button, and what the provider's preflight found. */
export const TEST_CONNECTION_TEXT = defineMessages("jobs.testConnection", {
  /** The button. */
  button: "Test connection",
  /** The button while the test runs. */
  testing: "Testing…",
  /** The button's name for screen readers; `name` is what it tests, the provider's name. */
  buttonLabel: "Test connection: {name}",
  /** The banner's heading when the test could not be run at all. */
  runFailed: "Could not run the test",
  /** A failed preflight's cause: the provider's config. */
  kindMisconfigured: "Configuration problem: fix the provider's config.",
  /** A failed preflight's cause: the platform refused the credentials. */
  kindAuth: "Credentials problem: the platform refused them.",
  /** A failed preflight's cause: passing trouble on the platform. */
  kindTransient: "Platform trouble, for now: try again.",
  /** A failed preflight's cause: the platform throttles calls. */
  kindThrottled: "The platform is throttling calls: try again later.",
  /** A failed preflight's cause: the platform's quota. */
  kindQuota: "The platform's quota is used up.",
  /** A failed preflight's cause: a bug in the provider. */
  kindConflict: "A bug in the provider: it gave conflicting answers.",
  /** A failed preflight whose cause this version of the UI does not know; `kind` is the cause as the API sent it. */
  kindUnknown: "The preflight failed ({kind}).",
  /** A check's status: it passed. */
  checkPass: "Pass",
  /** A check's status: it passed with a warning. */
  checkWarn: "Warn",
  /** A check's status: it failed. */
  checkFail: "Fail",
  /** The summary when the preflight did not answer in time. */
  timedOut: "No answer: the preflight timed out.",
  /** The summary when the config is invalid; `paths` lists the invalid settings, as the provider names them. */
  invalidConfig: "Configuration problem: invalid {paths}.",
  /**
   * The summary of any other failed preflight: `problem` is the cause's
   * sentence (one of the `kind…` messages), `detail` the provider's own
   * words, shown as they are.
   */
  failedWithDetail: "{problem} ({detail})",
  /** The summary when checks failed; `failed` is how many failed, `total` how many ran. */
  connectionFailed:
    "Connection failed: {failed, number} of {total, plural, other {# checks}} failed.",
  /** The summary when every check passed but some warned; `count` is the number of warnings. */
  connectedWarnings:
    "Connected, with {count, plural, one {# warning} other {# warnings}}.",
  /** The summary when the preflight passed and ran no check. */
  connected: "Connected.",
  /** The summary when every check passed; `count` is the number of checks. */
  allPassed: "Connected: all {count, plural, other {# checks}} passed.",
});
