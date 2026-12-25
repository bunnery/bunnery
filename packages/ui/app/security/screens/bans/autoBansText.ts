/** The automatic bans' messages (`/bans/auto`). */
import { defineMessages } from "../../../kit/i18n";

/** The automatic bans' messages. */
export const AUTO_BANS_TEXT = defineMessages("security.autoBans", {
  /** The link making an event's subject a ban on the whole fleet. */
  fleetBan: "Make a fleet ban",
  /** That link when the event has an address among several subjects. */
  fleetBanIp: "Make a fleet ban (address)",
  /** That link when the event has a user among several subjects. */
  fleetBanUser: "Make a fleet ban (user key)",
  /** That link when the event has an API key among several subjects. */
  fleetBanApiKey: "Make a fleet ban (API key key)",
  /** The page's title; `scope` is the scope's name. */
  title: "Automatic bans: {scope}",
  /** The page's description. */
  description:
    "The bans the engines made by themselves, as their events report them.",
  /** The error's title when the bans cannot be read. */
  readError: "The automatic bans could not be read",
  /** The spinner's label while the bans load. */
  loading: "Loading the automatic bans",
  /** The empty page's title. */
  emptyTitle: "No automatic bans",
  /** The empty page's description when filters are set. */
  emptyFiltered: "No ban event matches these filters.",
  /** The empty page's description without filters. */
  emptyNone: "No engine has reported a ban for this scope.",
  /** The heading of the counts per rule. */
  byRule: "By rule, on this page",
  /** The group of the ban events no rule made. */
  noRule: "(no rule)",
  /** A rule's link to its bans alone; `rule` is the rule's name. */
  onlyRule: "Only the bans by {rule}",
  /** The table's name, the section's name on the no-access page. */
  table: "Automatic bans",
  /** The table's column of the fleet-ban links. */
  fleetColumn: "Fleet ban",
  /** The pager's name. */
  pages: "Automatic bans pages",
  /** The spinner's label while the operator's permissions load. */
  loadingPermissions: "Loading the permissions",
});
