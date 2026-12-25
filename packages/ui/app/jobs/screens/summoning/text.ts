/** The Summoning screen's text: the summon controllers and the summon groups. */
import { defineMessages } from "../../../kit/i18n";

/** The Summoning screen's messages (`/summon`). */
export const SUMMONING_TEXT = defineMessages("jobs.summoning", {
  /** The page's heading. */
  title: "Summoning",
  /** The empty state's title when the caller may not list queues. */
  deniedTitle: "Nothing to show",
  /** The empty state's description when the caller may not list queues. */
  deniedDescription: "You may not list queues on this API.",
  /** The spinner's label while the controllers load. */
  loading: "Loading the summon controllers",
  /** The error view's title when the controllers could not be read. */
  loadError: "Could not load the summon controllers",
  /** The empty state's title when no controller is listed. */
  emptyTitle: "No summon controllers here",
  /** The empty state's description where the API also reads summon state from storage. */
  emptyStored:
    "No queue summons here: none has a controller in the API's own process, or summon state in the store that you may read.",
  /** The empty state's description where the API lists its own process's controllers alone. */
  emptyLocal:
    "Summon controllers run in the API's own process, from its BunJobs context's summon option or jobs.summonController(). None runs in this one, so there is nothing to list. A controller running in another process is not listed.",
  /** The controllers table's name for screen readers. */
  table: "Summon controllers",
  /** A column header. */
  queue: "Queue",
  /** A column header: the summoner's kind. */
  summoner: "Summoner",
  /** A column header. */
  readiness: "Readiness",
  /** A column header. */
  lastOutcome: "Last outcome",
  /** A column header. */
  budgetLeft: "Budget left",
  /** Before a shared unit's queues; `group` is the summon group's name. */
  sharedUnit: "Shared unit of {group}:",
  /** A queue link's tooltip; `queue` is the queue's name. */
  summonTab: "The Summon tab of {queue}",
  /** The tooltip of a dash for a summoner kind not recorded yet. */
  kindUnknown: "Not recorded yet: its controller runs in another process",
  /** The readiness cell for a controller in another process. */
  elsewhere: "Elsewhere",
  /** The tooltip of the readiness cell for a controller in another process. */
  elsewhereHint: "Its controller runs in another process",
  /** The badge of a controller that summons nothing. */
  inert: "Inert",
  /** The open circuit's tooltip; `until` is when it closes. */
  circuitHint:
    "Circuit open until {until}: after repeated failures nothing is summoned until then, apart from one trial attempt.",
  /** The badge of an open circuit. */
  circuitOpen: "Circuit open",
  /** The last-outcome cell before any attempt. */
  noneYet: "None yet",
  /** The summon groups section's heading and table name. */
  groups: "Summon groups",
  /** The spinner's label while the groups load. */
  groupsLoading: "Loading the summon groups",
  /** The error view's title when the groups could not be read. */
  groupsError: "Could not load the summon groups",
  /** When the namespace has no summon group. */
  groupsEmpty: "No summon groups in this namespace.",
  /** A column header: the group's name. */
  group: "Group",
  /** A column header: one shared unit or per-queue controllers. */
  unit: "Unit",
  /** A column header: the group's shared circuits. */
  sharedCircuit: "Shared circuit",
  /** The tooltip of a dash for a group with no counting circuit. */
  noCircuit: "The group shares no circuit, or none has counted a failure",
  /** The today column when no member charged the group today. */
  noneToday: "None today",
});
