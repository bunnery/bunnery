/** The matcher builder's text: its controls, and the targets, comparisons and refusals of a rule's condition. */
import { defineMessages } from "../../../kit/i18n/define";

/** The matcher builder's messages. */
export const MATCHER_TEXT = defineMessages("security.matcher", {
  /** The button that takes a test or group out of its group. */
  remove: "Remove",
  /** The legend over a condition the builder cannot show, edited as JSON. */
  rawLegend: "Written as JSON (the builder cannot show it)",
  /** The example in the field of a condition edited as JSON. */
  rawPlaceholder: `'{' "path": '{' "prefix": "/admin" '}' '}'`,
  /** The legend over a negated part of the condition. */
  notLegend: "Not",
  /** The button that takes the negation off, keeping what it negated. */
  unnegate: "Remove the “not”",
  /** The name of the select choosing whether a group needs all or any of its tests. */
  group: "Group",
  /** The group select's option: every test must match. */
  allOf: "All of",
  /** The group select's option: one test is enough. */
  anyOf: "Any of",
  /** The button that adds a test to a group. */
  addTest: "Add a test",
  /** The button that adds a nested group to a group. */
  addGroup: "Add a group",
  /** The button that wraps a test or group in a negation. */
  negate: "Negate",
  /** The name of the select choosing what a test looks at. */
  target: "Target",
  /** A target select option for a target read only once the route and caller are known; `target` is the target's name. */
  targetOnceRouted: "{target} (once routed)",
  /** The example in the name field of a cookie test. */
  cookieNamePlaceholder: "cookie name",
  /** The example in the name field of a header or query parameter test. */
  namePlaceholder: "name",
  /** The name of a test's name field; `target` is the target's name ("Header", "Cookie sent"). */
  nameLabel: "{target} name",
  /** The name of the select choosing the comparison. */
  comparison: "Comparison",
  /** The name of the select choosing the comparison of a length. */
  lengthComparison: "Length comparison",
  /** The name of the yes-or-no select of a presence test. */
  present: "Present",
  /** The presence select's option: it is present. */
  yes: "yes",
  /** The presence select's option: it is absent. */
  no: "no",
  /** The example in a list value's field (one value a line). */
  listPlaceholder: "e.g. PUT (one per line)",
  /** The name of a list value's field. */
  values: "Values",
  /** The example in a single value's field. */
  valuePlaceholder: "e.g. /wp-login.php*",
  /** The name of a single value's field. */
  value: "Value",
  /** The checkbox beside a string test that folds case. */
  ignoreCase: "ignore case",
  /** The button that puts a test in a group with a new test beside it. */
  andAnother: "And another test",
  /** Shown under a regular expression the control plane's check accepts. */
  patternAccepted: "The pattern is accepted.",
  /** Shown under a regular expression the control plane's check refuses; `reason` is that check's reason, as it gives it. */
  patternRefused: "Refused: {reason}",
  /** A comparison option: equal to the value. */
  opEquals: "equals",
  /** A comparison option: one of the values, typed one a line. */
  opIn: "is one of (one per line)",
  /** A comparison option: starts with the value. */
  opPrefix: "starts with",
  /** A comparison option: ends with the value. */
  opSuffix: "ends with",
  /** A comparison option: contains the value. */
  opContains: "contains",
  /** A comparison option: matches a glob pattern. */
  opGlob: "matches the glob",
  /** A comparison option: matches a regular expression. */
  opRegex: "matches the regex",
  /** A comparison option: present or absent. */
  opExists: "is present",
  /** A comparison option: compares the value's length to a number. */
  opLength: "has a length",
  /** A number comparison option: greater than. */
  opGt: "'>'",
  /** A number comparison option: greater than or equal to. */
  opGte: "≥",
  /** A number comparison option: less than. */
  opLt: "'<'",
  /** A number comparison option: less than or equal to. */
  opLte: "≤",
  /** A comparison option: the client address is in one of the ranges, typed one a line. */
  opCidr: "is in the ranges (one per line)",
});

/** A condition's messages: the targets' names and why a test cannot be saved. */
export const CONDITIONS_TEXT = defineMessages("security.conditions", {
  /** A target: the request's method. */
  targetMethod: "Method",
  /** A target: the request's path. */
  targetPath: "Path",
  /** A target: the path as sent, before decoding. */
  targetRawPath: "Raw path",
  /** A target: the whole query string. */
  targetQuery: "Query string",
  /** A target: one named query parameter. */
  targetQueryParam: "Query parameter",
  /** A target: one named header. */
  targetHeader: "Header",
  /** A target: the value of any header. */
  targetAnyHeader: "Any header's value",
  /** A target: whether a named cookie is sent. */
  targetCookie: "Cookie sent",
  /** A target: the client's address. */
  targetClient: "Client address",
  /** A target: the request's content length. */
  targetContentLength: "Content length",
  /** A target: how many headers the request has. */
  targetHeaderCount: "Header count",
  /** A target: the client's country. */
  targetCountry: "Country",
  /** A target: the client's network's autonomous system number. */
  targetAsn: "ASN",
  /** A target: the client address's class (Tor, hosting, …). */
  targetClass: "Address class",
  /** A target: the route matched. */
  targetRouteKey: "Route",
  /** A target: the signed-in user. */
  targetUser: "User",
  /** A target: the session. */
  targetSession: "Session",
  /** A target: the tenant. */
  targetTenant: "Tenant",
  /** A target: the API key. */
  targetApiKey: "API key",
  /** A target: the user's hashed key. */
  targetUserHash: "User key",
  /** A target: the API key's hashed key. */
  targetApiKeyHash: "API key's key",
  /** Why a number test cannot be saved; `target` is the target's name. */
  notNumber: "{target} must be a number",
  /** Why a length test cannot be saved; `target` is the target's name. */
  lengthNotNumber: "{target}'s length must be a number",
  /** Why a regular expression test with no pattern cannot be saved. */
  typePattern: "Type a pattern",
  /** Why a regular expression test cannot be saved; `target` is the target's name, `reason` the check's reason. */
  regexRefused: "{target}: {reason}",
  /** Why a header, query parameter or cookie test with no name cannot be saved; `target` is the target's name. */
  nameIt: "{target}: name it",
  /** Why a cookie test cannot be saved; `target` is the target's name. */
  sayWhetherSent: "{target}: say whether it is sent",
  /** Why an address test with no range cannot be saved; `target` is the target's name. */
  giveRange: "{target}: give a range",
  /** Why an ASN list test cannot be saved; `target` is the target's name. */
  wholeNumberPerLine: "{target}: one whole number per line",
  /** Why a list test with no value cannot be saved; `target` is the target's name. */
  valuePerLine: "{target}: one value per line",
  /** Why a test with no value cannot be saved; `target` is the target's name. */
  typeValue: "{target}: type a value",
  /** Why an empty group cannot be saved; `kind` is the group's key in the policy, `all` or `any`. */
  groupNeedsTest: "An “{kind}” group needs a test",
  /** Why a condition edited as JSON cannot be saved. */
  rawDoesNotParse: "A condition written as JSON does not parse",
  /** Why a condition edited as JSON that parses to something other than an object (a list, a number, a string) cannot be saved. */
  rawNotAnObject: "A condition written as JSON must be an object",
});
