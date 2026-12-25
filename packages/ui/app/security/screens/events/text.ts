/** The events screen's text: the list and the event detail drawer. */
import { defineMessages } from "../../../kit/i18n";

/** The events list's messages. */
export const EVENTS_TEXT = defineMessages("security.events", {
  /** The page's heading; `scope` is the scope on screen, as people read it. */
  title: "Events: {scope}",
  /** The error's title when the list could not be read. */
  readFailed: "The events could not be read",
  /** The spinner's label while the list loads. */
  loading: "Loading the events",
  /** The empty list's title. */
  emptyTitle: "No events",
  /** The empty list's description when filters are set. */
  emptyFiltered: "No stored event matches these filters.",
  /** The empty list's description when nothing is filtered. */
  emptyNone: "No event has been stored for this scope yet.",
  /** The table's name, read by screen readers. */
  table: "Events",
  /** The pager's name, read by screen readers. */
  pages: "Events pages",
});

/** The event detail drawer's messages. */
export const EVENT_DRAWER_TEXT = defineMessages("security.eventDrawer", {
  /** The drawer's title. */
  title: "Event",
  /** The link that closes the drawer and goes back to the list. */
  back: "Back to the events",
  /** The spinner's label while the event loads. */
  loading: "Loading the event",
  /** The heading when the operator may not read the event. */
  noAccessTitle: "No access",
  /** The text when the operator may not read the event; `events:read` is the permission's name. */
  noAccess:
    "You may not see this event: it needs the events:read permission on the service that recorded it.",
  /** The heading when the event does not exist. */
  notFoundTitle: "Not found",
  /** The text when the event does not exist; `id` is the event's id from the address. */
  notFound: "There is no event “{id}”: retention may have removed it.",
  /** The error's title when the event could not be read. */
  readFailed: "The event could not be read",
  /** The link that opens the ban form with the event's address. */
  banIp: "Ban this address",
  /** The link that opens the ban form with the event's user key. */
  banUser: "Ban this user key",
  /** The link that opens the ban form with the event's API key's key. */
  banApiKey: "Ban this API key key",
  /** The list of links that act on the event, read by screen readers. */
  actions: "Act on this event",
  /** The link that opens the list-entry form with the event's address. */
  listIp: "Allow / deny in lists",
  /** The heading above the event's request, as recorded with secrets removed. */
  redactedRequest: "Redacted request",
  /** The event's time. */
  time: "Time",
  /** The service that recorded the event. */
  service: "Service",
  /** The event's route. */
  route: "Route",
  /** The event's action. */
  action: "Action",
  /** The rule that decided the event. */
  rule: "Rule",
  /** Every rule the request matched. */
  rulesHit: "Rules hit",
  /** Whether the event was recorded in dry run. */
  dryRun: "Dry run",
  /** The answer "yes" (a dry-run event). */
  yes: "Yes",
  /** The answer "no" (an enforced event). */
  no: "No",
  /** The event's subjects (the address and the account keys). */
  subjects: "Subjects",
  /** The client's country. */
  country: "Country",
  /** The client's autonomous system number. */
  asn: "ASN",
  /** The answer's status. */
  status: "Status",
  /** The time the decision took. */
  latency: "Latency",
  /** A latency; `ms` is the latency in milliseconds. */
  latencyMs: "{ms, number} ms",
  /** The share of allowed requests that were kept. */
  sampleRate: "Sample rate",
  /** The share of allowed requests kept; `every` is how many allowed requests one kept event stands for. */
  sampleRateValue: "1 in {every, number} allows kept",
  /** The event's id. */
  id: "Id",
  /** The text when no request was recorded with the event. */
  noSample: "No request was sampled for this event.",
  /** The heading and viewer name of a recorded request of an unknown shape. */
  recordedSample: "Recorded sample",
  /** The heading of the request's method and path. */
  request: "Request",
  /** The heading of the request's headers. */
  headers: "Headers",
  /** The request headers' viewer name, read by screen readers. */
  requestHeaders: "Request headers",
  /** The heading of the request's query. */
  query: "Query",
  /** The request query's viewer name, read by screen readers. */
  requestQuery: "Request query",
  /** The heading of the request's body. */
  body: "Body",
  /** The body's content type. */
  type: "Type",
  /** The body's length. */
  length: "Length",
  /** The body's length; `length` is the number of bytes. */
  lengthBytes: "{length, plural, one {# byte} other {# bytes}}",
  /** Whether the body's fields were cut short. */
  cut: "Cut",
  /** The value when the body's recorded fields were cut short. */
  cutYes: "Yes: the recorded fields are partial",
  /** The request body's viewer name, read by screen readers. */
  requestBody: "Request body",
  /** The heading of the answer sent. */
  answer: "Answer",
  /** The answer headers' viewer name, read by screen readers. */
  answerHeaders: "Answer headers",
});
