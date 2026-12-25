/** The text of the page that tests a request: its form, its refusals, a pasted request's refusals and the result. */
import { defineMessages } from "../../../kit/i18n";

/** The test page's messages. */
export const RULE_TEST_TEXT = defineMessages("security.ruleTest", {
  /** Why the test cannot run without a service. */
  chooseService: "Choose the service whose policy decides",
  /** Why the test cannot run with a path that does not start with a slash. */
  pathSlash: "The path starts with /",
  /** Why the test cannot run with a hop count that is not a whole number. */
  badHops: "The hop count is a whole number",
  /** Why the test cannot run with no trusted range. */
  noRanges: "Give the trusted ranges",
  /** Why the test cannot run with an ASN that is not a whole number. */
  badAsn: "The ASN is a whole number",
  /** Why the test cannot run with a negative or non-numeric score. */
  badScore: "The score is a number of 0 or more",
  /** Why the test cannot run with a limits line it cannot read; `line` is that line, as typed. */
  badLimit: "“{line}” is not limit=count",
  /** Why the pasted request could not fill the form; `reason` says why. */
  pasteRefused: "The pasted request: {reason}",
  /** The breadcrumb's crumb, linking to the rules list. */
  back: "Request rules",
  /** The page's title. */
  title: "Test a request",
  /** The page's description. */
  description:
    "Nothing is counted, banned or kept: the control plane runs the request through the policy and forgets it.",
  /** The card's title over the paste field. */
  pasteCard: "Paste a request",
  /** The paste field's label. */
  pasteLabel: "Paste a raw HTTP request or a curl command",
  /** The example in the paste field: a curl command. */
  pastePlaceholder:
    "curl -X POST 'https://shop.example/login' -H 'User-Agent: sqlmap'",
  /** The button that fills the form from the pasted request. */
  fillForm: "Fill the form from it",
  /** The form's name, read by screen readers, and the first card's title. */
  request: "The request",
  /** The service field's label. */
  service: "Service",
  /** The example in the service field. */
  servicePlaceholder: "e.g. checkout",
  /** The checkbox that tests with the scope's draft; `scope` is the scope's name. */
  useDraft: "With {scope}'s draft in place of its published policy",
  /** The method field's label. */
  method: "Method",
  /** The example in the method field. */
  methodPlaceholder: "e.g. GET",
  /** The path field's label. */
  path: "Path and query",
  /** The example in the path field. */
  pathPlaceholder: "e.g. /login?next=/",
  /** The headers field's label. */
  headers: "Headers (Name: value, one a line)",
  /** The example in the headers field: two header lines. */
  headersPlaceholder: "User-Agent: Mozilla/5.0\nX-Forwarded-For: 203.0.113.7",
  /** The second card's title. */
  whereFrom: "Where it comes from",
  /** The socket peer field's label. */
  peer: "Socket peer",
  /** The example in the socket peer field. */
  peerPlaceholder: "e.g. 10.0.0.2",
  /** The label of the select choosing the service's trust-proxy setting. */
  trust: "The service trusts proxies",
  /** A trust option: no proxy is trusted. */
  trustOff: "No (the default)",
  /** A trust option: every hop is trusted. */
  trustOn: "Yes, every hop",
  /** A trust option: a number of hops is trusted. */
  trustHops: "A number of hops",
  /** A trust option: proxies in some ranges are trusted. */
  trustRanges: "Proxies in these ranges",
  /** The hop count field's label. */
  hops: "Hops",
  /** The example in the hop count field. */
  hopsPlaceholder: "e.g. 1",
  /** The trusted ranges field's label. */
  ranges: "Ranges",
  /** The example in the trusted ranges field. */
  rangesPlaceholder: "e.g. 10.0.0.0/8, 172.16.0.0/12",
  /** The client-address header field's label. */
  clientIpHeader: "Client-IP header (optional)",
  /** The example in the client-address header field. */
  clientIpHeaderPlaceholder: "e.g. cf-connecting-ip",
  /** The third card's title. */
  whoCalls: "Who is calling",
  /** The user id field's label. */
  user: "User id",
  /** The example in the user id field. */
  userPlaceholder: "e.g. u_8812",
  /** The API key id field's label. */
  apiKey: "API key id",
  /** The example in the API key id field. */
  apiKeyPlaceholder: "e.g. key_live_42",
  /** The tenant field's label. */
  tenant: "Tenant",
  /** The example in the tenant field. */
  tenantPlaceholder: "e.g. acme",
  /** The session field's label. */
  session: "Session",
  /** The example in the session field. */
  sessionPlaceholder: "e.g. sess_1f2e",
  /** The route field's label. */
  route: "Route",
  /** The example in the route field. */
  routePlaceholder: "e.g. POST /login",
  /** The route profile field's label. */
  profile: "Profile",
  /** The example in the route profile field. */
  profilePlaceholder: "e.g. login",
  /** The fourth card's title. */
  assume: "What to assume",
  /** The country field's label. */
  country: "Assume country",
  /** The example in the country field. */
  countryPlaceholder: "e.g. DE",
  /** The ASN field's label. */
  asn: "Assume ASN",
  /** The example in the ASN field. */
  asnPlaceholder: "e.g. 64500",
  /** The address classes field's label. */
  classes: "Assume classes",
  /** The example in the address classes field. */
  classesPlaceholder: "e.g. tor, hosting",
  /** The offence score field's label. */
  score: "Assume offence score",
  /** The example in the offence score field. */
  scorePlaceholder: "e.g. 8",
  /** The limits field's label. */
  limits: "Assume limits have counted (limit=count, one a line)",
  /** The example in the limits field. */
  limitsPlaceholder: "per-ip=299",
  /** The action bar's note on what the test runs through; `draft` is `yes` with the draft, `scope` the scope's name. */
  runsThrough:
    "Runs through {draft, select, yes {{scope}'s draft} other {the published policy}}.",
  /** The run button while the test runs. */
  testing: "Testing…",
  /** The run button. */
  run: "Test",
  /** The error view's title when the test failed. */
  failed: "The test failed",
  /** The result's name, read by screen readers. */
  result: "The result",
  /**
   * The result's heading. `action` is the decision (`allow`, `block`, …),
   * in a badge (`badge`); `hasStatus` is `yes` when it carries a status,
   * `status` that status; `hasCode` is `yes` when it carries a problem
   * code, `code` that code.
   */
  decision:
    "Decision: <badge>{action}</badge>{hasStatus, select, yes { {status}} other {}}{hasCode, select, yes { ({code})} other {}}",
  /**
   * The line under the decision. `service` is the service tested;
   * `versions` the policy versions that applied, in order; `hasDraft` is
   * `yes` when a draft stood in, `draft` its scope; `risk` the risk score;
   * `hasDelay` is `yes` when the answer is delayed by `delayMs`
   * milliseconds; `hasRetry` is `yes` when it carries a Retry-After of
   * `retryAfter` seconds.
   */
  policyLine:
    "{service}'s policy: {versions}{hasDraft, select, yes { (with {draft}'s draft)} other {}}; risk {risk, number}{hasDelay, select, yes {; a delay of {delayMs, number} ms} other {}}{hasRetry, select, yes {; Retry-After {retryAfter, number} s} other {}}.",
  /** The heading over the rules that matched, and their table's name. */
  hits: "Rules that matched",
  /** Shown when no rule matched. */
  noHits: "None.",
  /** A column: the layer the rule belongs to. */
  columnLayer: "Layer",
  /** A column: the rule. */
  columnRule: "Rule",
  /** A column: what the rule did. */
  columnDid: "Did",
  /** A column: why it matched. */
  columnWhy: "Why",
  /** What a dry-run rule did; `action` is what it did, `wouldHaveBeen` what it would have done enforced. */
  didDryRun: "{action} (dry run: would have been {wouldHaveBeen})",
  /** The heading over how the client was resolved. */
  client: "The client",
  /**
   * How the client was resolved. `hasAddress` is `yes` with an address,
   * `address` that address; `hasKey` is `yes` when it is counted under
   * another key, `key` that key; `source` where the address came from;
   * `hasService` is `yes` when a service called, `service` its name.
   */
  clientLine:
    "{hasAddress, select, yes {{address}} other {no address}}{hasKey, select, yes { (counted as {key})} other {}}, from {source}{hasService, select, yes {; the calling service {service}} other {}}.",
  /** One hop of the forwarding chain; `address` is the hop's address, `source` where it was read, `trusted` is `yes` for a trusted proxy. */
  hop: "{address} ({source}): {trusted, select, yes {trusted proxy} other {not trusted}}",
  /** The heading over the keys the request counts against. */
  keys: "Keys it counts against",
  /** One key the request counts against; `kind` is its kind, `key` the key, shown as code. */
  subjectKey: "{kind}: <code>{key}</code>",
  /**
   * The crawler verdict. `id` is the crawler the request claims to be;
   * `verdict` is `spoofed` (the claim is false), `verified` (by `by`) or
   * anything else when it was not verified.
   */
  crawler:
    "Claims to be {id}: {verdict, select, spoofed {the claim is false} verified {verified by {by}} other {not verified}}.",
  /** The heading over every step of the decision. */
  steps: "Every step",
  /**
   * One step. `layer` is the layer, `check` what it checked; `hasRule` is
   * `yes` when a rule decided it, `rule` that rule; `outcome` the outcome;
   * `decided` is `yes` for the step that decided.
   */
  step: "{layer}: {check}{hasRule, select, yes { ({rule})} other {}} → {outcome}{decided, select, yes { — decided} other {}}",
  /** What the test could not evaluate; `list` is those parts, listed. */
  notEvaluated: "Not evaluated as an enforcement point would: {list}.",
});

/** Why a pasted request cannot be read. */
export const REQUEST_PARSE_TEXT = defineMessages("security.requestParse", {
  /** A header line without a colon; `line` is that line. */
  notHeader: "“{line}” is not Name: value",
  /** A raw request whose first line is not a request line. */
  badRequestLine: "The first line is not METHOD /path HTTP/1.1",
  /** A raw request whose target is neither a path nor a URL. */
  badTarget: "The request line's target is not a path or URL",
  /** A command line with an open quote. */
  openQuote: "A quote is not closed",
  /** A command line that is not a curl command. */
  notCurl: "It does not start with curl",
  /** A curl command with no URL. */
  noUrl: "No URL",
  /** A curl command whose URL does not parse. */
  badUrl: "The URL does not parse",
});
