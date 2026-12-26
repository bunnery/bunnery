/** One ban's screen's messages (`/bans/:id`). */
import { defineMessages } from "../../../kit/i18n";

/** One ban's screen's messages. */
export const BAN_DETAIL_TEXT = defineMessages("security.banDetail", {
  /** The spinner's label while the ban loads. */
  loading: "Loading the ban",
  /** The error's title when the ban cannot be read. */
  readError: "The ban could not be read",
  /** The message when an action failed without the API saying why. */
  actionFailed: "The action failed.",
  /** The breadcrumb's link back to the list. */
  bans: "Bans",
  /** The ban's state, in its badge and its facts: in force. */
  inForce: "In force",
  /** The ban's state: its time ran out. */
  expired: "Expired",
  /** The ban's state: an operator lifted it. */
  lifted: "Lifted",
  /** The actions card's title. */
  actions: "Actions",
  /** The label of the choice of how long to extend the ban. */
  extendTo: "Extend to",
  /** The extension of 24 hours. */
  extend24h: "24h from now",
  /** The extension of 7 days. */
  extend7d: "7d from now",
  /** The extension of 30 days. */
  extend30d: "30d from now",
  /** The extension of 90 days. */
  extend90d: "90d from now",
  /** The button extending the ban. */
  extend: "Extend",
  /** The message once the ban is extended. */
  extended: "Extended.",
  /** The button making the ban permanent. */
  makePermanent: "Make permanent",
  /** The message once the ban is permanent. */
  madePermanent: "Made permanent.",
  /** The button widening an address's ban to its range; `prefix` is the range's size, `/24` or `/64`. */
  widen: "Widen to the {prefix}",
  /** The message once the ban is widened. */
  widened: "Widened.",
  /** The button lifting the ban. */
  lift: "Lift",
  /** The message once the ban is lifted. */
  liftedDone: "Lifted.",
  /** The card listing the subject's bans in other scopes. */
  otherScopes: "Bans in other scopes",
  /** One of those bans, in force; `scope` is its scope's name. */
  otherActive: "{scope}: in force",
  /** One of those bans, no longer in force; `scope` is its scope's name. */
  otherInactive: "{scope}: not in force",
  /** The facts card's title. */
  facts: "Facts",
  /** The fact: the ban's scope. */
  scope: "Scope",
  /** The fact: the ban's state. */
  state: "State",
  /** The fact: what the ban does; also the events table's column of what each event did. */
  action: "Action",
  /** The fact, on a CAPTCHA ban: which of the subject's requests it asks for a CAPTCHA. */
  asksOn: "Asks on",
  /** A CAPTCHA ban that asks on every request of its subject. */
  everyRequest: "Every request",
  /** A CAPTCHA ban that asks only on routes with some profiles; `profiles` is their names joined as a list (`login or otp`), `count` how many. */
  profileRequests:
    "{count, plural, one {Requests to routes with the {profiles} profile} other {Requests to routes with the {profiles} profiles}}",
  /** The fact: why the ban was written. */
  reason: "Reason",
  /** The fact: where the ban came from. */
  source: "Source",
  /** The source, with the rule that made the ban; `source` is the source as the API names it, `rule` the rule's name. */
  sourceWithRule: "{source} (rule {rule})",
  /** The fact: when the ban started. */
  started: "Started",
  /** A time with who acted then; `at` is the time, and the `actor` tag holds the operator (their name, else their id). */
  atBy: "{at} by <actor></actor>",
  /** The fact: when the ban ends. */
  ends: "Ends",
  /** The ban's end when it has none. */
  permanent: "Permanent",
  /** The fact: when the ban was lifted. */
  liftedAt: "Lifted",
  /** The fact: how many times the ban was written. */
  writes: "Writes",
  /** The fact: the ban's step on the escalation ladder. */
  ladderStep: "Ladder step",
  /** The fact: how many requests the ban stopped since it started. */
  hitsSince: "Hits since",
  /** That count when it reached its cap; `count` is the cap. */
  hitsCapped: "{count, number}+",
  /** The history card's title. */
  history: "History",
  /** The history when nothing has changed. */
  noChanges: "No changes yet.",
  /** One change in the history; `at` is its time, `action` what was done, `actor` who did it. */
  historyEntry: "{at}: {action} by {actor}",
  /** One change in the history, with its outcome; `status` is the outcome as the audit log records it. */
  historyEntryStatus: "{at}: {action} by {actor} ({status})",
  /** Under a cut history. */
  historyTruncated: "Older entries are in the audit log.",
  /** The card and table of the subject's events before the ban. */
  ledToIt: "What led to it",
  /** The card's link to all of the subject's events before the ban. */
  allEvents: "All the subject's events before it",
  /** The table when no event of the subject is stored. */
  noEvents: "No stored event of the subject before it.",
  /** The events table's column of each event's time. */
  when: "When",
  /** The events table's column of each event's service. */
  service: "Service",
  /** The events table's column of each event's route. */
  route: "Route",
  /** The events table's column of each event's rule. */
  rule: "Rule",
});
