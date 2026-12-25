/** The bans list's messages, and its bulk lift's. */
import { defineMessages } from "../../../kit/i18n";

/** The bans list's messages (`/bans`). */
export const BANS_TEXT = defineMessages("security.bans", {
  /** The page's title; `scope` is the scope's name as the scope picker shows it. */
  title: "Bans: {scope}",
  /** The header's link to the automatic bans. */
  automatic: "Automatic bans",
  /** The header's button opening the bulk lift. */
  liftMatching: "Lift matching…",
  /** The header's link to the ban form, and the empty list's. */
  newBan: "New ban",
  /** The toolbar's name, and its button for the filters behind it. */
  filters: "Filters",
  /** The search field's label. */
  search: "Search",
  /** The search field's example. */
  searchPlaceholder: "Address, range or account key",
  /** The state filter's label. */
  state: "State",
  /** The state filter's choice of the bans in force. */
  stateActive: "In force",
  /** The state filter's choice of the bans no longer in force. */
  statePast: "Lifted or expired",
  /** The state filter's choice of every ban. */
  stateAll: "All",
  /** The source filter's label, and the table's column of each ban's source. */
  source: "Source",
  /** The empty choice of the source and subject filters: no filter. */
  any: "Any",
  /** The source filter's choice of the bans an operator wrote. */
  sourceManual: "Manual",
  /** The source filter's choice of the bans the engines made. */
  sourceAuto: "Automatic",
  /** The subject filter's label, and the table's column of each ban's subject. */
  subject: "Subject",
  /** The subject filter's choice of single addresses. */
  kindIp: "Address",
  /** The subject filter's choice of address ranges. */
  kindCidr: "Range",
  /** The subject filter's choice of user accounts, by their key. */
  kindUser: "User key",
  /** The subject filter's choice of API keys, by their key. */
  kindApiKey: "API key key",
  /** The rule filter's label, and the column a ban's rule shows in. */
  rule: "Rule",
  /** The rule filter's example. */
  rulePlaceholder: "e.g. ladder or counted:login",
  /** The order's label. */
  order: "Order",
  /** The order's choice of the newest bans first. */
  newestFirst: "Newest first",
  /** The order's choice of the oldest bans first. */
  oldestFirst: "Oldest first",
  /** The order's choice of the bans ending soonest first. */
  endingSoonest: "Ending soonest",
  /** The order's choice of the bans ending latest first. */
  endingLatest: "Ending latest",
  /** The chip counting the bans written since the page was read; `count` is how many. */
  fresh: "{count, number} new — show",
  /** The error's title when the list cannot be read. */
  readError: "The bans could not be read",
  /** The table's name. */
  table: "Bans",
  /** The empty list's title. */
  emptyTitle: "No ban matches.",
  /** The empty list's description when it shows the bans in force. */
  emptyActive: "Nothing is banned in force here with these filters.",
  /** The empty list's description when it shows lifted or expired bans too. */
  emptyAny: "No ban, lifted or not, matches these filters.",
  /** The table's column of what each ban does. */
  action: "Action",
  /** The table's column of why each ban was written. */
  reason: "Reason",
  /** The table's column of when each ban started. */
  started: "Started",
  /** The table's column of when each ban ends. */
  ends: "Ends",
  /** The table's column of each ban's state. */
  stateColumn: "State",
  /** The table's column of how many times each ban was written. */
  writes: "Writes",
  /** After a CAPTCHA ban's action, the route profiles it asks on; `profiles` is their names joined as a list (`login or otp`), `count` how many. */
  onlyOnProfiles:
    "{count, plural, one {only on the {profiles} profile} other {only on the {profiles} profiles}}",
  /** After a ban's source, the rule that made it; `rule` is the rule's name. */
  sourceRule: "({rule})",
  /** After a ban's source, the rule that made it and its step on the escalation ladder; `rule` is the rule's name, `step` the step's number. */
  sourceRuleStep: "({rule}, step {step})",
  /** A ban's end when it has none. */
  permanent: "Permanent",
  /** A ban in force with no end. */
  inForcePermanent: "In force, permanent",
  /** A ban in force. */
  inForce: "In force",
  /** A ban whose time ran out. */
  expired: "Expired",
  /** A ban an operator lifted. */
  lifted: "Lifted",
  /** The pager's name. */
  pages: "Bans pages",
});

/** The bulk lift's messages (the dialog the list's "Lift matching…" opens). */
export const BULK_LIFT_TEXT = defineMessages("security.bulkLift", {
  /** The dialog's title. */
  title: "Lift the matching bans",
  /** The error when the dry run failed without the API saying why. */
  countFailed: "The count failed.",
  /** The confirm button before the count is known. */
  lift: "Lift",
  /** The confirm button once the count is known; `count` is how many bans would be lifted. */
  liftCount: "Lift {count, plural, one {# ban} other {# bans}}",
  /** The confirm button while the lift runs. */
  lifting: "Lifting…",
  /** The outcome once the bans are lifted; `count` is how many were. */
  lifted: "Lifted {count, plural, one {# ban} other {# bans}}.",
  /** The outcome under two-person approvals. */
  approval:
    "Two-person approval is on: an approval was opened for another operator to decide.",
  /** While the dry run counts. */
  counting: "Counting the active bans the filter matches…",
  /** The count when nothing matches. */
  none: "No active ban matches the filter.",
  /** The count; `count` is how many bans in force the filter matches. */
  matched:
    "{count, plural, one {# active ban matches} other {# active bans match}} the filter: every one will be lifted, and the agents told.",
});
