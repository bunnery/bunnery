/**
 * The text of the events list's parts that the automatic bans share: the
 * table of events, the filters and the "N new — show" chip.
 */
import { defineMessages } from "../../../kit/i18n";

/** The events table's messages. */
export const EVENTS_TABLE_TEXT = defineMessages("security.eventsTable", {
  /** The time column's header. */
  columnTime: "Time",
  /** The service column's header. */
  columnService: "Service",
  /** The route column's header. */
  columnRoute: "Route",
  /** The action column's header. */
  columnAction: "Action",
  /** The deciding rule column's header. */
  columnRule: "Rule",
  /** The subjects column's header (the address and the account keys). */
  columnSubjects: "Subjects",
  /** The country and autonomous system column's header. */
  columnCountryAsn: "Country / ASN",
  /** The answer's status column's header. */
  columnStatus: "Status",
  /** The latency column's header. */
  columnLatency: "Latency",
  /** The dry-run column's header. */
  columnDryRun: "Dry run",
  /** The tooltip of a row's link to the event's detail; `id` is the event's id. */
  open: "Event {id}",
  /** A latency in the table; `ms` is the latency in milliseconds. */
  latency: "{ms, number} ms",
  /** The dry-run cell of an event recorded in dry run. */
  yes: "Yes",
  /** The dry-run cell of an enforced event. */
  no: "No",
});

/** The events filters' messages. */
export const EVENT_FILTERS_TEXT = defineMessages("security.eventFilters", {
  /** The filters toolbar's name, read by screen readers. */
  label: "Filters",
  /** The action select's option that filters on no action. */
  anyAction: "Any",
  /** The label of the start of the time range. */
  from: "From",
  /** The label of the end of the time range. */
  to: "To",
  /** The error under the end of the time range when it is not after the start. */
  rangeWrong: "The end must be after the start",
  /** The action select's label. */
  action: "Action",
  /** The action select's empty first option. */
  chooseAction: "Choose an action",
  /** The rule field's label. */
  rule: "Rule",
  /** The rule field's placeholder: an example rule id. */
  ruleExample: "e.g. rule:no-admin",
  /** The route field's label. */
  route: "Route",
  /** The route field's placeholder: an example route key, a method and a path. */
  routeExample: "POST /login",
  /** The address field's label. */
  address: "Address",
  /** The address field's placeholder: an example address and range. */
  addressExample: "e.g. 203.0.113.7 or 198.51.100.0/24",
  /** The country field's label. */
  country: "Country",
  /** The country field's placeholder: an example two-letter country code. */
  countryExample: "NG",
  /** The autonomous system number field's label. */
  asn: "ASN",
  /** The autonomous system number field's placeholder: an example number. */
  asnExample: "e.g. 64500",
  /** The dry-run select's label. */
  dryRun: "Dry run",
  /** The dry-run select's empty first option. */
  chooseDryRun: "Choose dry run or enforced",
  /** The dry-run select's option for dry-run and enforced events alike. */
  both: "Both",
  /** The dry-run select's option for dry-run events only. */
  dryRunOnly: "Dry run only",
  /** The dry-run select's option for enforced events only. */
  enforcedOnly: "Enforced only",
  /** The user key field's label (a user's key as the API reports it). */
  userKey: "User key",
  /** The API key's key field's label (an API key's key as the API reports it). */
  apiKeyKey: "API key key",
  /** The attempted username's key field's label. */
  usernameKey: "Username key",
  /** The account key fields' placeholder: an example key. */
  keyExample: "e.g. 9f86d081884c7d659a2feaa0c55ad015",
  /** The button that applies the filters. */
  apply: "Apply",
  /** The link that removes every filter. */
  clear: "Clear filters",
});

/** The "N new — show" chip's messages. */
export const NEW_EVENTS_TEXT = defineMessages("security.eventsNew", {
  /** The chip when messages were lost and none was counted. */
  mayHaveArrived: "New events may have arrived — show",
  /** The chip; `count` is the number of new events that match the list. */
  count: "{count, plural, other {# new — show}}",
  /** The chip when messages were lost too; `count` is the number counted, at least. */
  countOrMore: "{count, plural, other {# new or more — show}}",
});
