/**
 * The try-it panel's messages, shared by its logic (`tryIt.ts`, outside
 * React) and its screen. A module of its own, so the embedding surface's
 * `httpTryIt` namespace gains no name.
 */
import { defineMessages } from "../../../../kit/i18n/define";

/** The try-it panel's words, the form's checks among them. */
export const TRY_IT_TEXT = defineMessages("docs.http.tryIt", {
  /** A required parameter left empty. */
  required: "{name} is required",
  /** A parameter that must be a whole number. */
  notInteger: "{name} must be an integer",
  /** A parameter that must be a number. */
  notNumber: "{name} must be a number",
  /** A parameter that must be `true` or `false`, kept as they are. */
  notBoolean: "{name} must be true or false",
  /** One value of a list parameter that is not a whole number. */
  itemNotInteger: '{name}: "{item}" is not an integer',
  /** One value of a list parameter that is not a number. */
  itemNotNumber: '{name}: "{item}" is not a number',
  /** A method the viewer's client cannot send. */
  methodRefused: "{method} cannot be sent from here",
  /** A required body left empty. */
  bodyRequired: "A body is required",
  /** Why the panel is off: the method. */
  offMethod: "The viewer's client does not send {method}.",
  /** Why the panel is off: the API takes no changes. */
  offReadOnly: "This API is read-only: it refuses every change.",
  /** Why the panel is off: the caller lacks the permission. */
  offPermission: "You do not have the {action} permission.",
  /** A status the operation does not document, naming those it does (joined with " / "). */
  undocumented: "Not a documented status. Documented success: {statuses}.",
  /** The hint under a list parameter; the example is literal. */
  hintList:
    "Comma-separated; each value is sent as a repeated key (name=a&name=b).",
  /** The hint under a multiple-choice parameter. */
  hintEnumList: "Each ticked value is sent as a repeated key.",
  /** The hint under a number parameter: `yes` for a whole number. */
  hintNumber: "{integer, select, yes {An integer} other {A number}}",
  /** That hint with the number's lowest value. */
  hintMin: "{hint}, min {min}",
  /** That hint with the number's highest value. */
  hintMax: "{hint}, max {max}",
  /** That hint with both bounds. */
  hintRange: "{hint}, min {min}, max {max}",
  /** The hint under a path parameter. */
  hintPath: "Percent-encoded as one path segment.",
  /** A parameter's placeholder, from the document's example. */
  example: "e.g. {value}",
  /** A list parameter's placeholder. */
  exampleList: "e.g. a, b, c",
  /** A number parameter's placeholder. */
  exampleNumber: "e.g. 10",
  /** A text parameter's placeholder, naming it. */
  exampleNamed: "e.g. a {name}",
  /** The placeholder of a choice parameter's select. */
  chooseValue: "Choose a value",
  /** A required choice's empty first option. */
  choose: "Choose…",
  /** An optional choice's empty first option: leave it and nothing is sent. */
  notSent: "(not sent)",
  /** The summary of the response headers, with their count. */
  headers: "Headers ({count, number})",
  /** In place of the headers when the browser shows the page none. */
  noHeaders: "No headers visible to the page.",
  /** In place of the body of a response without one. */
  noBody: "No body.",
  /** The accessible name of the response section. */
  response: "Response",
  /** The status badge when no response arrived. */
  noResponse: "No response",
  /** The status badge when sending failed some other way. */
  error: "Error",
  /** How long the request took. */
  timing: "{ms, number} ms",
  /** The accessible name of a response's body. */
  responseBody: "Response body",
  /** The accessible name of a problem answer's body. */
  problemBody: "Problem body",
  /** The accessible name of the snippet tabs. */
  snippets: "Snippets",
  /** In place of a snippet while the form is incomplete. */
  snippetIncomplete: "Fill in the required fields to see the snippet.",
  /** The copy button on the curl snippet. */
  copyCurl: "Copy the curl command",
  /** The copy button on the fetch() snippet. */
  copyFetch: "Copy the fetch() call",
  /** The panel's heading. */
  title: "Try it",
  /** In place of the form for an operation without parameters. */
  noParameters: "No parameters.",
  /** The CSRF header parameter, when this UI sends it. */
  csrfAdded: "The {header} header is added by the app's client.",
  /** The CSRF header parameter, when this UI sends another header. */
  csrfOther:
    "The API asks for {header}, but this UI sends {sent}: the API will refuse this with 403 CSRF_REJECTED.",
  /** The CSRF header parameter, when this UI sends none. */
  csrfNone:
    "The API asks for {header}, but this UI is configured with no CSRF header: the API will refuse this with 403 CSRF_REJECTED.",
  /** The body editor's label; the media type is kept as it is. */
  body: "Body (application/json)",
  /** The hint under an optional body. */
  bodyOptionalHint: "Optional: leave it empty to send none.",
  /** The hint under a required body. */
  bodyPrefilled: "Prefilled with the schema's required fields.",
  /** The body editor's example; JSON, kept valid (the apostrophes quote the braces and do not show). */
  bodyPlaceholder: '\'{ "name": "nightly-report", "enabled": true }\'',
  /** A body that does not parse, with the parser's message. */
  bodyLine: "Line {line, number}: {message}",
  /** A body that does not parse, without a line. */
  bodyInvalid: "The body is not valid JSON",
  /** The send button while a request is in flight. */
  sending: "Sending…",
  /** The send button, and the confirmation's button. */
  send: "Send {method}",
  /** The button that clears the last response. */
  clear: "Clear response",
  /** The confirmation's heading before a mutation. */
  confirmTitle: "Send {method} {path}?",
  /** The confirmation's text before a destructive mutation. */
  confirmDestructive: "This changes the real API and cannot be undone.",
  /** The confirmation's text before another mutation. */
  confirmMutation: "This changes the real API, as the app's own buttons would.",
});
