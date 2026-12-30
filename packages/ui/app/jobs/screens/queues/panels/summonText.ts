import type {
  PendingSummonDto,
  SummonCheckDto,
  SummonEventDto,
  SummonLastOutcomeDto,
  SummonOutcomeKind,
  SummonReason,
  SummonSkipReason,
  SummonStatusDto,
} from "../../../api/types";
import type { BadgeTone } from "../../../../kit/components/Badge";
import { getText } from "../../../../kit/i18n";
import { displayText } from "../../../format";
import { SUMMON_TEXT } from "./shared/text";

/**
 * A queue's summoning in plain words: attempt outcomes, why a check ran, why
 * one did not summon, and why a controller is inert.
 *
 * Each table is an exhaustive record of the values the contract lists, so a
 * value added there is a compile error here until it is named; and each
 * lookup shows a value this build does not know as its raw string, since the
 * contract says a later server may add one.
 */

/** What an outcome means and how it is shown. */
interface OutcomeText {
  /** In plain words. */
  label: string;
  /** Its badge colour. */
  tone: BadgeTone;
  /** What it means, for a tooltip. */
  hint: string;
}

/** A message of {@link SUMMON_TEXT} without arguments. */
type SummonKey = keyof (typeof SUMMON_TEXT)["messages"];

/** An outcome's tone, and the keys of its label and meaning. */
interface OutcomeKeys {
  /** Its label's key. */
  label: SummonKey;
  /** Its badge colour. */
  tone: BadgeTone;
  /** Its meaning's key. */
  hint: SummonKey;
}

/** Each summon attempt outcome. */
const OUTCOMES = {
  started: {
    label: "outcomeStarted",
    tone: "info",
    hint: "outcomeStartedHint",
  },
  deduped: {
    label: "outcomeDeduped",
    tone: "neutral",
    hint: "outcomeDedupedHint",
  },
  "already-running": {
    label: "outcomeAlreadyRunning",
    tone: "neutral",
    hint: "outcomeAlreadyRunningHint",
  },
  registered: {
    label: "outcomeRegistered",
    tone: "success",
    hint: "outcomeRegisteredHint",
  },
  unavailable: {
    label: "outcomeUnavailable",
    tone: "warning",
    hint: "outcomeUnavailableHint",
  },
  "at-capacity": {
    label: "outcomeAtCapacity",
    tone: "neutral",
    hint: "outcomeAtCapacityHint",
  },
  failed: {
    label: "outcomeFailed",
    tone: "danger",
    hint: "outcomeFailedHint",
  },
  lost: {
    label: "outcomeLost",
    tone: "danger",
    hint: "outcomeLostHint",
  },
  "budget-exhausted": {
    label: "outcomeBudgetExhausted",
    tone: "warning",
    hint: "outcomeBudgetExhaustedHint",
  },
  released: {
    label: "outcomeReleased",
    tone: "neutral",
    hint: "outcomeReleasedHint",
  },
} as const satisfies Readonly<Record<SummonOutcomeKind, OutcomeKeys>>;

/** Why a check ran. */
const REASONS = {
  add: "reasonAdd",
  event: "reasonEvent",
  poll: "reasonPoll",
  schedule: "reasonSchedule",
  manual: "reasonManual",
  timer: "reasonTimer",
} as const satisfies Readonly<Record<SummonReason, SummonKey>>;

/** Why a check did not summon. */
const SKIPS = {
  served: "skipServed",
  pending: "skipPending",
  cooldown: "skipCooldown",
  backoff: "skipBackoff",
  "circuit-open": "skipCircuitOpen",
  budget: "skipBudget",
  "at-capacity": "skipAtCapacity",
  contended: "skipContended",
  closed: "skipClosed",
  inert: "skipInert",
} as const satisfies Readonly<Record<SummonSkipReason, SummonKey>>;

/** Why a controller is inert. */
const INERT = {
  "summoned-process": "inertSummonedProcess",
  "newer-marker": "inertNewerMarker",
  "unreadable-marker": "inertUnreadableMarker",
} as const satisfies Readonly<
  Record<NonNullable<SummonStatusDto["inertReason"]>, SummonKey>
>;

/** A summoner's style, from its capabilities (known once the summoner is ready). */
type SummonStyle = NonNullable<
  NonNullable<SummonStatusDto["summoner"]>["capabilities"]
>["style"];

/** Each summoner style in plain words. */
const STYLES = {
  launch: "styleLaunch",
  scale: "styleScale",
  wake: "styleWake",
} as const satisfies Readonly<Record<SummonStyle, SummonKey>>;

/** Whether `key` is an own key of `table` (so `"toString"` is not). */
function known<K extends string, V>(
  table: Readonly<Record<K, V>>,
  key: unknown,
): key is K {
  return typeof key === "string" && Object.hasOwn(table, key);
}

/** An outcome in plain words, with its tone and meaning; a raw string for one this build does not know. */
export function summonOutcome(outcome: SummonOutcomeKind): OutcomeText {
  const t = getText(SUMMON_TEXT);
  if (!known(OUTCOMES, outcome)) {
    return {
      label: displayText(outcome),
      tone: "neutral",
      hint: t("outcomeUnknownHint"),
    };
  }
  const keys = OUTCOMES[outcome];
  return { label: t(keys.label), tone: keys.tone, hint: t(keys.hint) };
}

/** Why a check ran, in words; a raw string for a reason this build does not know. */
export function summonReason(reason: SummonReason): string {
  return known(REASONS, reason)
    ? getText(SUMMON_TEXT)(REASONS[reason])
    : displayText(reason);
}

/** Why a check did not summon, in words; a raw string for one this build does not know. */
export function summonSkip(reason: SummonSkipReason): string {
  return known(SKIPS, reason)
    ? getText(SUMMON_TEXT)(SKIPS[reason])
    : displayText(reason);
}

/** Why a controller is inert, in a sentence. */
export function summonInert(reason: SummonStatusDto["inertReason"]): string {
  const t = getText(SUMMON_TEXT);
  if (reason === undefined) {
    return t("inert");
  }
  return known(INERT, reason)
    ? t(INERT[reason])
    : t("inertUnknown", { reason: displayText(reason) });
}

/**
 * Whether a status's summon state was read, so its attempts on their way,
 * consecutive failures, backoff, circuit and budget are facts worth showing.
 *
 * Not for `inertReason: "unreadable-marker"`: the server could not read the
 * queue's summon state at all, and answers `pending: []` and `failures: 0`
 * as placeholders, not as counts. Shown, they would read as "nothing on its
 * way, no failures", which nobody knows. Every other status, inert or not,
 * carries what was read.
 */
export function summonStateKnown(
  status: Pick<SummonStatusDto, "inertReason">,
): boolean {
  return status.inertReason !== "unreadable-marker";
}

/** A summoner style in words; a raw string for one this build does not know. */
export function summonStyle(style: SummonStyle): string {
  return known(STYLES, style)
    ? getText(SUMMON_TEXT)(STYLES[style])
    : displayText(style);
}

/**
 * A list of names from an event payload, which arrives unchecked: each made
 * safe as text, `[]` for anything but an array.
 */
function nameList(value: string[] | undefined): string[] {
  return Array.isArray(value) ? value.map((name) => displayText(name)) : [];
}

/**
 * A `summon` event's payload in one line, e.g. "Started 1 worker (ecs),
 * because a job was added". A shared unit's event names the queues it
 * serves (`queues`, as many as the connection may see) and the ones its
 * attempt registered no worker on (`missing`): "Registered 1 worker (ecs),
 * for renders, thumbs; missing previews". The `partial:<queues>` detail
 * such an event carries says what `missing` says, so it is left out then.
 */
export function summonEventSummary(event: SummonEventDto): string {
  const queues = nameList(event.queues);
  const missing = nameList(event.missing);
  const detail = shownDetail(event.detail, missing);
  const shown = (on: boolean) => (on ? "yes" : "no");
  return getText(SUMMON_TEXT)("eventSummary", {
    outcome: summonOutcome(event.outcome).label,
    hasCount: shown(typeof event.count === "number"),
    count: typeof event.count === "number" ? event.count : 0,
    hasKind: shown(Boolean(event.kind)),
    kind: event.kind ? displayText(event.kind) : "",
    hasReason: shown(event.reason !== undefined),
    reason: event.reason === undefined ? "" : summonReason(event.reason),
    hasQueues: shown(queues.length > 0),
    queues: queues.join(", "),
    hasMissing: shown(missing.length > 0),
    missing: missing.join(", "),
    hasDetail: shown(detail !== undefined),
    detail: detail ?? "",
  });
}

/** Whether a detail is a shared unit's `partial:<queues>` (or bare `partial`). */
function isPartialDetail(detail: string | undefined): boolean {
  return (
    typeof detail === "string" &&
    (detail === "partial" || detail.startsWith("partial:"))
  );
}

/**
 * The detail worth printing beside an outcome, made safe as text: none for a
 * `partial:<queues>` detail when `missing` names those queues already (it is
 * kept on the wire for readers that parse it), and none without a detail.
 */
function shownDetail(
  detail: string | undefined,
  missing: readonly string[],
): string | undefined {
  if (detail === undefined || (missing.length > 0 && isPartialDetail(detail))) {
    return undefined;
  }
  return displayText(detail);
}

/**
 * The queues a summon status's last outcome registered no worker on: a
 * shared unit's partial attempt (`last.missing`), each made safe as text.
 * Empty for any other outcome, and for one an older @bunnery/jobs wrote, whose
 * `partial:<queues>` detail is then shown as it is.
 */
export function summonLastMissing(
  last: Pick<SummonLastOutcomeDto, "missing">,
): string[] {
  return nameList(last.missing);
}

/**
 * The detail the "Last outcome" row prints after the outcome: the same rule
 * as {@link summonEventSummary}, so a partial attempt's `partial:<queues>` is
 * left out where `missing` says it in words. `undefined` when there is none
 * to print.
 */
export function summonLastDetail(
  last: Pick<SummonLastOutcomeDto, "detail" | "missing">,
): string | undefined {
  return shownDetail(last.detail, summonLastMissing(last));
}

/** A partial attempt in words: "Partial: no worker registered on previews, thumbs". */
export function summonPartialText(missing: readonly string[]): string {
  return getText(SUMMON_TEXT)("partial", { queues: missing.join(", ") });
}

/** A shared unit's progress on one of its queues (`PendingSummonDto.coverage`). */
type CoverageState = NonNullable<PendingSummonDto["coverage"]>[string];

/** One queue of an attempt's coverage, as the "On their way" table's badge shows it. */
export interface CoverageBadge {
  /** The queue. */
  queue: string;
  /** The badge's text: "✓ renders", "renders pending" or "✗ renders missing". */
  label: string;
  /** Its colour: success, neutral or danger. */
  tone: BadgeTone;
  /** Its tooltip: why a missing queue is missing; `undefined` otherwise. */
  title: string | undefined;
  /** Whether it is the queue whose Summon tab this is, marked "(this queue)". */
  current: boolean;
}

/** What a Coverage cell shows for an attempt with no coverage: one queue's, or a failed read. */
export const COVERAGE_NONE = "—";

/** Each coverage state's badge: its label's key, its tone, and its tooltip's key. */
const COVERAGE = {
  registered: {
    label: "coverageRegistered",
    tone: "success",
    title: undefined,
  },
  pending: { label: "coveragePending", tone: "neutral", title: undefined },
  missing: {
    label: "coverageMissing",
    tone: "danger",
    title: "coverageMissingHint",
  },
} as const satisfies Readonly<
  Record<
    CoverageState,
    { label: SummonKey; tone: BadgeTone; title: SummonKey | undefined }
  >
>;

/**
 * An attempt's coverage as the "On their way" table's badges: its queues in
 * the order the status lists the unit's (`status.queues`), then any others
 * by name, the queue whose tab this is marked. A state this build does not
 * know reads "<queue> <state>" in the neutral tone, as the contract asks.
 *
 * `undefined` where the attempt has no coverage: one queue's controller, or
 * a status whose reads of it failed. The cell then shows
 * {@link COVERAGE_NONE}; so does an empty one.
 */
export function attemptCoverage(
  coverage: PendingSummonDto["coverage"],
  order: readonly string[] | undefined,
  queue: string,
): CoverageBadge[] | undefined {
  if (
    typeof coverage !== "object" ||
    coverage === null ||
    Array.isArray(coverage)
  ) {
    return undefined;
  }
  const t = getText(SUMMON_TEXT);
  const listed = order ?? [];
  const rank = (name: string) => {
    const index = listed.indexOf(name);
    return index === -1 ? listed.length : index;
  };
  return Object.keys(coverage)
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => {
      // A key is always a string; its state arrives unchecked.
      const state = coverage[name];
      let badge: Pick<CoverageBadge, "label" | "tone" | "title">;
      if (known(COVERAGE, state)) {
        const keys: (typeof COVERAGE)[CoverageState] = COVERAGE[state];
        badge = {
          label: t(keys.label, { queue: name }),
          tone: keys.tone,
          title: keys.title === undefined ? undefined : t(keys.title),
        };
      } else {
        badge = {
          label: t("coverageOther", { queue: name, state: displayText(state) }),
          tone: "neutral",
          title: undefined,
        };
      }
      return { queue: name, ...badge, current: name === queue };
    });
}

/**
 * Whether the "On their way" table has a Coverage column: where at least one
 * attempt carries coverage, which only a shared unit's do.
 */
export function showCoverage(
  pending: readonly Pick<PendingSummonDto, "coverage">[],
): boolean {
  return pending.some((attempt) => attempt.coverage !== undefined);
}

/** Whether a queue event's payload is a summon event's. */
export function isSummonEvent(payload: unknown): payload is SummonEventDto {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "outcome" in payload &&
    typeof payload.outcome === "string" &&
    "kind" in payload &&
    typeof payload.kind === "string"
  );
}

/** What "summon now" did, for its toast. */
export function summonCheckSummary(result: SummonCheckDto): string {
  const t = getText(SUMMON_TEXT);
  switch (result.action) {
    case "summoned":
      return t("checkSummoned", {
        outcome:
          result.outcome === undefined
            ? t("checkSummonedOutcome")
            : summonOutcome(result.outcome).label,
        id: displayText(result.id ?? ""),
      });
    case "skipped":
      return result.reason === undefined
        ? t("checkSkippedNoReason")
        : t("checkSkipped", { reason: summonSkip(result.reason) });
    case "released":
      return t("checkReleased");
    case "none":
      // The reading names its queue: for a shared unit, its most-starved
      // queue's, which may not be the queue the check was asked about.
      return result.demand === undefined
        ? t("checkNone")
        : t("checkNoneDemand", {
            queue: displayText(result.demand.queue),
            demand: Math.round(result.demand.demand),
          });
    default:
      return t("checkOther", { action: displayText(result.action) });
  }
}

/**
 * Whether "summon now" and reset are offered: the caller may (`queues.summon`,
 * not read-only) **and** the controller runs in the API's process. A status
 * read from another process's controller (`local: false`) is read-only, since
 * both actions need a controller here.
 */
export function summonActionsOffered(
  status: Pick<SummonStatusDto, "local">,
  canSummon: boolean,
): boolean {
  return canSummon && status.local;
}
