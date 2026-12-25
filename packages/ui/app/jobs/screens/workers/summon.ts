import type { WorkerSummonProvenanceDto } from "../../api/types";
import { getText } from "../../../kit/i18n";
import { displayText } from "../../format";
import { SUMMON_MODE_KEYS, WORKER_SUMMON_TEXT } from "./text";

/**
 * How a worker's `summon` reads: which summon attempt started it, and what
 * the summoner asked of it.
 *
 * Three rules from the contract shape every function below:
 *
 * - **Absent says nothing.** A worker with no `summon` was not summoned, or
 *   is too old to say which, so it gets no badge and no row — never a
 *   "not summoned" claim the record does not make.
 * - **`mode` and `deadlineAt` are what the summoner requested**, not what the
 *   worker is doing: they are always labelled "requested", and a missing one
 *   is left out rather than defaulted.
 * - **A mode this build does not know is shown as its raw string**, since a
 *   later server may add one. The labels are an exhaustive record of the
 *   modes the contract lists (`SUMMON_MODE_KEYS`), so a mode added there is a
 *   compile error until it is named.
 */

/** A summon mode the contract lists. */
export type SummonMode = NonNullable<WorkerSummonProvenanceDto["mode"]>;

/** Whether `mode` is one this build names (an own key, so `"toString"` is not). */
function isKnownMode(mode: unknown): mode is SummonMode {
  return typeof mode === "string" && Object.hasOwn(SUMMON_MODE_KEYS, mode);
}

/** A requested mode in plain words, or the raw string for a mode this build does not know. */
export function summonModeLabel(mode: SummonMode): string {
  return isKnownMode(mode)
    ? getText(WORKER_SUMMON_TEXT)(SUMMON_MODE_KEYS[mode].label)
    : displayText(mode);
}

/** What a requested mode asks, in a sentence; for a mode this build does not know, says so. */
export function summonModeHint(mode: SummonMode): string {
  const t = getText(WORKER_SUMMON_TEXT);
  return isKnownMode(mode)
    ? t(SUMMON_MODE_KEYS[mode].hint)
    : t("unknownMode", { mode: displayText(mode) });
}

/**
 * What a worker table's summon badge reads: "Summoned", and the summoner's
 * kind when it gave one ("Summoned by ecs").
 */
export function summonBadgeLabel(summon: WorkerSummonProvenanceDto): string {
  const t = getText(WORKER_SUMMON_TEXT);
  return summon.kind === undefined
    ? t("badge")
    : t("badgeBy", { kind: displayText(summon.kind) });
}

/**
 * What a worker table's unit badge reads for a worker in a summon group's
 * shared unit (`summon.group`): "Unit of media". Shown only when the record
 * names a group; a unit summoned for one queue has none.
 */
export function summonUnitLabel(group: string): string {
  return getText(WORKER_SUMMON_TEXT)("unit", { group: displayText(group) });
}

/**
 * The unit badge's tooltip: that the worker runs in the one process summoned
 * for the whole group, serving each of its member queues.
 */
export function summonUnitHint(group: string): string {
  return getText(WORKER_SUMMON_TEXT)("unitHint", {
    group: displayText(group),
  });
}

/**
 * The summon badge's tooltip: the attempt, and whatever the summoner
 * requested, each named as a request. A deadline is given as an absolute
 * instant, since a tooltip does not tick.
 */
export function summonHint(summon: WorkerSummonProvenanceDto): string {
  const t = getText(WORKER_SUMMON_TEXT);
  const mode =
    summon.mode === undefined ? undefined : summonModeLabel(summon.mode);
  // `toISOString` throws on a value that is not a finite number, and the
  // listing is not shape-checked.
  const deadline =
    typeof summon.deadlineAt === "number" && Number.isFinite(summon.deadlineAt)
      ? new Date(summon.deadlineAt).toISOString()
      : undefined;
  const requested =
    mode !== undefined && deadline !== undefined
      ? t("requestedBoth", { mode, deadline })
      : mode !== undefined
        ? t("requestedMode", { mode })
        : deadline !== undefined
          ? t("requestedDeadline", { deadline })
          : "";
  return [
    t("startedBy", { id: displayText(summon.id) }),
    // What it actually does, unlike the requests after it.
    summon.resolvedMode === undefined
      ? ""
      : t("runsAs", { mode: summonModeLabel(summon.resolvedMode) }),
    requested,
    t("notSetting"),
  ]
    .filter((part) => part !== "")
    .join(" ");
}
