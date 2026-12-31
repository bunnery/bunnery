/**
 * The summon words the queue's Summon tab shares with the Summoning and
 * Events screens: attempt outcomes and why a check ran or held back, a
 * summon budget, and a summon group. Apart from the panels' own text, so
 * those screens load only these.
 */
import { defineMessages } from "../../../../../kit/i18n";

/** A queue's summoning in plain words: outcomes, reasons, events and the "summon now" answer. */
export const SUMMON_TEXT = defineMessages("jobs.summon", {
  /** The badge of a `started` attempt outcome. */
  outcomeStarted: "Started",
  /** What a `started` outcome means, for a tooltip. */
  outcomeStartedHint:
    "The summoner started compute. It counts as a worker on its way until one registers or the boot budget runs out.",
  /** The badge of a `deduped` attempt outcome. */
  outcomeDeduped: "Deduplicated",
  /** What a `deduped` outcome means, for a tooltip. */
  outcomeDedupedHint:
    "The platform recognised a retried call and started nothing new.",
  /** The badge of an `already-running` attempt outcome. */
  outcomeAlreadyRunning: "Already running",
  /** What an `already-running` outcome means, for a tooltip. */
  outcomeAlreadyRunningHint:
    "The platform reported the compute already running.",
  /** The badge of a `registered` attempt outcome. */
  outcomeRegistered: "Registered",
  /** What a `registered` outcome means, for a tooltip. */
  outcomeRegisteredHint:
    "A summoned worker registered: the attempt did its job.",
  /** The badge of an `unavailable` attempt outcome. */
  outcomeUnavailable: "Unavailable",
  /** What an `unavailable` outcome means, for a tooltip. */
  outcomeUnavailableHint:
    "The platform could not start one now: no capacity, a throttled call or a spent quota. It counts towards the backoff and the circuit, except a throttle, which only waits the platform's retry time.",
  /** The badge of an `at-capacity` attempt outcome. */
  outcomeAtCapacity: "At capacity",
  /** What an `at-capacity` outcome means, for a tooltip. */
  outcomeAtCapacityHint:
    "The provider is at its own ceiling, such as a pool at its most instances: nothing started and nothing failed. Its budget is given back, and the next attempt waits until the time shown, unless you summon now.",
  /** The badge of a `failed` attempt outcome. */
  outcomeFailed: "Failed",
  /** What a `failed` outcome means, for a tooltip. */
  outcomeFailedHint:
    "A summon or a release to zero failed. Counts towards the backoff and the circuit, and an auth or misconfiguration error opens the circuit at once. A call that timed out stays on its way, and counts only if no worker registers in time.",
  /** The badge of a `lost` attempt outcome. */
  outcomeLost: "Lost",
  /** What a `lost` outcome means, for a tooltip. */
  outcomeLostHint:
    "No worker registered within the boot budget. Counts towards the backoff and the circuit.",
  /** The badge of a `budget-exhausted` attempt outcome. */
  outcomeBudgetExhausted: "Budget exhausted",
  /** What a `budget-exhausted` outcome means, for a tooltip. */
  outcomeBudgetExhaustedHint:
    "The hourly or daily attempt budget is used up: nothing is summoned until it resets.",
  /** The badge of a `released` attempt outcome. */
  outcomeReleased: "Released",
  /** What a `released` outcome means, for a tooltip. */
  outcomeReleasedHint: "A scale-style summoner was set back to zero.",
  /** The tooltip of an outcome a newer server sent that this UI does not know (its badge shows the raw value). */
  outcomeUnknownHint: "An outcome this version of the UI does not know.",
  /** Why a check ran: `add`. Read after "because". */
  reasonAdd: "a job was added",
  /** Why a check ran: `event`. Read after "because". */
  reasonEvent: "another process's event",
  /** Why a check ran: `poll`. Read after "because". */
  reasonPoll: "the periodic check",
  /** Why a check ran: `schedule`. Read after "because". */
  reasonSchedule: "a schedule",
  /** Why a check ran: `manual`. Read after "because". */
  reasonManual: "a manual summon",
  /** Why a check ran: `timer`. Read after "because". */
  reasonTimer: "a delayed job coming due",
  /** Why a check did not summon: `served`. Read after "Nothing summoned:". */
  skipServed: "enough workers are running or on their way",
  /** Why a check did not summon: `pending`. */
  skipPending: "attempts already on their way cover the demand",
  /** Why a check did not summon: `cooldown`. */
  skipCooldown: "the cooldown since the last attempt has not passed",
  /** Why a check did not summon: `backoff`. */
  skipBackoff: "it is backing off after a failure",
  /** Why a check did not summon: `circuit-open`. */
  skipCircuitOpen: "the circuit is open after repeated failures",
  /** Why a check did not summon: `budget`. */
  skipBudget: "the attempt budget is used up",
  /** Why a check did not summon: `at-capacity`. */
  skipAtCapacity: "the provider is at its own ceiling",
  /** Why a check did not summon: `contended`. */
  skipContended: "another controller summoned at the same moment",
  /** Why a check did not summon: `closed`. */
  skipClosed: "the controller is closing",
  /** Why a check did not summon: `inert`. */
  skipInert: "the controller is inert",
  /** Why a controller is inert: the API's process was itself summoned. */
  inertSummonedProcess:
    "The API's own process was summoned (or is a runner child), and the policy does not allow summoning from one, so this controller summons nothing.",
  /** Why a controller is inert: a newer version wrote the queue's summon state. */
  inertNewerMarker:
    "A newer version of @bunnery/jobs wrote this queue's summon state: this version leaves it alone, summons nothing for it and cannot read its budget.",
  /** Why a controller is inert: its summon state cannot be read. */
  inertUnreadableMarker:
    "This queue's summon state cannot be read: it is not in a shape any version of @bunnery/jobs writes, so its attempts, failures and budget are unknown here.",
  /** A controller inert for no reason given. */
  inert: "This controller is inert: it summons nothing.",
  /** A controller inert for a reason this UI does not know; `reason` is the raw value. */
  inertUnknown: 'This controller is inert ("{reason}"): it summons nothing.',
  /** The launch summoner style. */
  styleLaunch: "Launch: starts new units",
  /** The scale summoner style. */
  styleScale: "Scale: sets a count",
  /** The wake summoner style. */
  styleWake: "Wake: starts one of a fixed pool",
  /**
   * A summon event in one line, e.g. "Started 1 worker (ecs), because a job
   * was added". `outcome` is the outcome's badge text; each `has…` is `yes`
   * when its part is shown: `count` workers, the provider `kind`, the
   * `reason` (one of the reason messages), the `queues` a shared unit serves
   * and the `missing` ones it registered no worker on (each a list of
   * names), and the raw `detail`.
   */
  eventSummary:
    "{outcome}{hasCount, select, yes { {count, plural, one {# worker} other {# workers}}} other {}}{hasKind, select, yes { ({kind})} other {}}{hasReason, select, yes {, because {reason}} other {}}{hasQueues, select, yes {, for {queues}} other {}}{hasMissing, select, yes {; missing {missing}} other {}}{hasDetail, select, yes {: {detail}} other {}}",
  /** A partial attempt, under the "Last outcome" row; `queues` lists the queues it missed. */
  partial: "Partial: no worker registered on {queues}",
  /** What a partial attempt means for the controller, under the "Last outcome" row. */
  partialHint:
    "A shared unit that registers on only some of its queues counts as a failed attempt, so the controller backs off rather than summoning again and again.",
  /** The tooltip of a queue an attempt's unit registered no worker on in time. */
  coverageMissingHint:
    "No worker registered on this queue before the attempt's boot budget ran out.",
  /** The "On their way" table's Coverage header. */
  coverageHeader: "Coverage",
  /** A queue's coverage badge: a worker registered on it. */
  coverageRegistered: "✓ {queue}",
  /** A queue's coverage badge: no worker on it yet. */
  coveragePending: "{queue} pending",
  /** A queue's coverage badge: no worker registered on it in time. */
  coverageMissing: "✗ {queue} missing",
  /** A queue's coverage badge in a state this UI does not know; `state` is the raw value. */
  coverageOther: "{queue} {state}",
  /** The "summon now" toast for a summoned attempt; `outcome` is its badge text, `id` the attempt's id. */
  checkSummoned: "{outcome}: attempt {id}",
  /** The outcome of a summoned attempt when the answer names none. */
  checkSummonedOutcome: "Summoned",
  /** The "summon now" toast when a guard held the summon back; `reason` is one of the skip messages. */
  checkSkipped: "Nothing summoned: {reason}",
  /** The "summon now" toast when a guard held the summon back for no reason given. */
  checkSkippedNoReason: "Nothing summoned: a guard held it back",
  /** The "summon now" toast of a scale-style summoner set back to zero. */
  checkReleased: "Released: the summoner was set back to zero",
  /** The "summon now" toast when there was nothing to summon. */
  checkNone: "Nothing to summon",
  /** The "summon now" toast when there was nothing to summon, with the reading: `queue` it was of and its `demand`. */
  checkNoneDemand: "Nothing to summon: demand on {queue} is {demand, number}",
  /** The "summon now" toast of an answer this UI does not know; `action` is the raw value. */
  checkOther: "Summon check: {action}",
  /** The error toast of a 403 on "summon now" or reset of a shared unit. */
  sharedUnitForbidden:
    "This needs queues.summon on every queue of the shared unit, including any you cannot see.",
});

/** A summon budget in plain words, as the Summon tab and the Summoning screen show it. */
export const SUMMON_BUDGET_TEXT = defineMessages("jobs.summonBudget", {
  /** A reset more than a day away: its UTC `date` (2026-01-02) and `time` (14:00). */
  resetDated: "{date} {time} UTC",
  /** A reset at the start of a UTC day. */
  resetMidnight: "midnight UTC",
  /** A reset within a day: its UTC `time` (14:00). */
  resetTime: "{time} UTC",
  /** The attempts left in one window: `remaining` of `limit`, in the `window` (`hour` or `day`). */
  windowLeft:
    "{remaining, number} of {limit, number} left {window, select, hour {this hour} other {today}}",
  /** The attempts used in one window: `used` of `limit`, in the `window` (`hour` or `day`). */
  windowUsed:
    "{used, number} of {limit, number} used {window, select, hour {this hour} other {today}}",
  /** Both windows' used counts in one line. */
  used: "Used {hour, number} of {perHour, number} this hour, {day, number} of {perDay, number} today (UTC)",
  /** When the counts reset: `hour` and `day` are reset times ("14:00 UTC", "midnight UTC"). */
  resets: "Counts reset at {hour} and at {day}",
  /** A budget whose limits are not known here: its counts this hour and today. */
  unknown:
    "{hour, number} this hour, {day, number} today (UTC), limits unknown",
  /** Why its limits are unknown; `resets` is the "Counts reset at…" sentence. */
  unknownHint:
    "Its limits are set where its controller runs, and show here after its next summon attempt. {resets}",
  /** A queue budget the policy turned off, in a summon group whose budget applies. */
  groupOff: "Off: the group's budget applies",
  /** That budget's tooltip: the queue's own counts; `resets` is the "Counts reset at…" sentence. */
  groupOffResets:
    "This queue's own count: {hour, number} this hour, {day, number} today (UTC). {resets}",
  /** A budget the policy turned off: its counts this hour and today. */
  off: "Off: {hour, number} this hour, {day, number} today (UTC), no limit",
  /** The badge of a window at its limit. */
  exhausted: "Exhausted",
  /** That badge's tooltip. */
  exhaustedHint: "Nothing is summoned until this window resets.",
  /** One window's line: `left` is the attempts-left text, `resetAt` the reset time; `<relative>` shows how far off it is. */
  windowLine: "{left}, resets at {resetAt} (<relative></relative>)",
});

/** A summon group, on the Summon tab's group card and the Summoning screen. */
export const SUMMON_GROUP_TEXT = defineMessages("jobs.summonGroup", {
  /** A circuit's kind when the summoner's kind is not known here. */
  thisSummoner: "this summoner",
  /** The tooltip of a shared unit's mark. */
  sharedUnitTitle: "One summoned process serves every queue of this group.",
  /** A shared unit's Unit cell on the Summoning screen. */
  unitShared: "Shared",
  /** A per-queue group's Unit cell on the Summoning screen. */
  unitPerQueue: "Per queue",
  /** A shared unit's shares subheading. */
  sharedSharesHeading: "Attempts serving each queue today",
  /** The note under a shared unit's shares subheading. */
  sharedSharesNote:
    "One attempt serves every queue of the unit, so each counts it: these do not add up to the group's budget.",
  /** A shared unit's line when no queue has a share today. */
  sharedSharesEmpty: "No attempts served the unit's queues today.",
  /** A shared unit's share table's accessible name; `group` is its name. */
  sharedSharesTable: "Attempts serving each queue of the group {group} today",
  /** A per-queue group's shares subheading. */
  sharesHeading: "Charged today",
  /** A per-queue group's line when no queue has a share today. */
  sharesEmpty: "No attempts charged to the group today.",
  /** A per-queue group's share table's accessible name; `group` is its name. */
  sharesTable: "Attempts charged to the group {group} today",
  /** The Summoning screen's groups list: the header of each group's shares of today's attempts. */
  todayHeader: "Today, per queue",
  /** That header's tooltip. */
  todayTitle:
    "For a per-queue group, each count is the attempts that queue charged to the group today. For a shared unit, each attempt is counted on every queue it served, so the counts do not add up to the group's.",
  /** The muted note in a shared unit's "Today, per queue" cell. */
  sharedRowNote: "each attempt serves every queue",
  /** The group card's accessible name; `group` is its name. */
  cardLabel: "Summon group {group}",
  /** The group card's heading; `<name>` is the group's name, linked where the Summoning screen lists it. */
  cardHeading: "Summon group <name></name>",
  /** The shared unit's mark on the group card. */
  sharedUnit: "Shared unit",
  /** The group budget's label. */
  groupBudget: "Group budget",
  /** A shared circuit's label; `kind` is its provider kind, or "this summoner". */
  sharedCircuit: "Shared circuit, {kind}",
  /** The tooltip of the group's name linked to the Summoning screen; `group` is its name. */
  groupLinkTitle: "The group {group} on the Summoning screen",
  /** The share table's Queue header. */
  queueHeader: "Queue",
  /** The share table's attempts header. */
  attemptsTodayHeader: "Attempts today",
  /** The share table's last-attempt header. */
  lastHeader: "Last",
  /** The tooltip of a link to a queue's Summon tab; `queue` is its name. */
  summonTabTitle: "The Summon tab of {queue}",
  /** The mark beside the queue whose Summon tab this is. */
  thisQueue: "(this queue)",
  /** A circuit's failures across the group. */
  failures:
    "{count, plural, one {# consecutive failure} other {# consecutive failures}} across the group",
  /** The tooltip of an open circuit with its failure's raw `detail`; `failures` is the failures text. */
  failuresDetail: "{failures}: {detail}",
  /** The compact line of a closed circuit; `kind` is its provider kind, or "this summoner". */
  closedCompact: "{kind}: closed",
  /** The badge of a closed circuit. */
  closed: "Closed",
  /**
   * The compact line of an open circuit: `kind` as above, `time` when it
   * closes ("14:00 UTC"), `<relative>` how far off that is; with `opened`
   * `yes`, the `queue` that opened it, linked.
   */
  openCompact:
    "{kind}: open until {time} (<relative></relative>){opened, select, yes {, opened by <link>{queue}</link>} other {}}",
  /**
   * An open circuit on the group card: the `<badge>`, then until `time`,
   * `<relative>` how far off that is; with `opened` `yes`, the `queue` that
   * opened it, linked.
   */
  open: "<badge>Open</badge> until {time} (<relative></relative>){opened, select, yes {, opened by <link>{queue}</link>} other {}}",
  /** The tooltip of an open circuit's badge. */
  openHint:
    "After repeated failures across the group nothing is summoned for this kind until then, apart from one trial attempt.",
});
