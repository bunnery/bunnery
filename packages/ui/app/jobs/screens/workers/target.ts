import type { WorkerTargetKind } from "../../api/contract";
import type { WorkerDto, WorkerTargetInfoDto } from "../../api/types";
import { getText } from "../../../kit/i18n";
import { displayText } from "../../format";
import { PROCESSOR_KEYS, TARGET_KIND_KEYS, WORKER_TARGET_TEXT } from "./text";
import { isOneOf } from "../../oneOf";

/**
 * How a worker's `target` reads: where its attempts run, and whether they run
 * a function or a processor file.
 *
 * It is a fact about how the worker was **built**, not a setting — the field
 * is not among `WORKER_CONFIG_KEYS`, and changing where code runs is a
 * rebuild — so nothing here offers to change it.
 *
 * Two rules from the contract shape every function below:
 *
 * - **Absent is not "in process".** A worker too old to report the field has
 *   said nothing; `"in-process"` is merely the default, so reading absence as
 *   it would mislabel every worker that has not been upgraded.
 * - **A kind this build does not know is shown as its raw string**, since a
 *   later server may add one. The labels are an exhaustive record of the
 *   kinds the contract lists (`TARGET_KIND_KEYS`), so a kind added there is a
 *   compile error until it is named.
 *
 * The words are the worker's own ("worker thread", "child process"), never a
 * runner's `executionMode` vocabulary: the two are different fields.
 */

/** Whether `kind` is one this build names (an own key, so `"toString"` is not). */
function isKnownKind(kind: unknown): kind is WorkerTargetKind {
  return typeof kind === "string" && Object.hasOwn(TARGET_KIND_KEYS, kind);
}

/**
 * A target kind in plain words: "In process", "Worker thread", "Child
 * process", "Custom" — or the raw string for a kind this build does not know.
 */
export function targetKindLabel(kind: WorkerTargetInfoDto["kind"]): string {
  return isKnownKind(kind)
    ? getText(WORKER_TARGET_TEXT)(TARGET_KIND_KEYS[kind].label)
    : displayText(kind);
}

/**
 * The processor form in plain words, "Function" or "File" — or the raw string
 * for a form this build does not know.
 */
export function processorLabel(
  processor: WorkerTargetInfoDto["processor"],
): string {
  return typeof processor === "string" &&
    Object.hasOwn(PROCESSOR_KEYS, processor)
    ? getText(WORKER_TARGET_TEXT)(PROCESSOR_KEYS[processor])
    : displayText(processor);
}

/**
 * What a worker table's target badge reads: the kind in plain words, and for
 * a `custom` target its own `name` (plain "Custom" when it gave none).
 */
export function targetBadgeLabel(target: WorkerTargetInfoDto): string {
  if (target.kind === "custom" && target.name !== undefined) {
    return displayText(target.name);
  }
  return targetKindLabel(target.kind);
}

/** What a target kind means, in a sentence; for a kind this build does not know, says so. */
export function targetKindHint(kind: WorkerTargetInfoDto["kind"]): string {
  const t = getText(WORKER_TARGET_TEXT);
  return isKnownKind(kind)
    ? t(TARGET_KIND_KEYS[kind].hint)
    : t("unknownKind", { kind: displayText(kind) });
}

/** The target badge's tooltip: what the kind means, and that it is not a setting. */
export function targetHint(target: WorkerTargetInfoDto): string {
  const t = getText(WORKER_TARGET_TEXT);
  const meaning = targetKindHint(target.kind);
  // Said of every target: it comes from the code, so no dialog changes it.
  const fixed = t("fixedNote");
  return target.kind === "custom" && target.name !== undefined
    ? `${meaning} ${t("named", { name: displayText(target.name) })} ${fixed}`
    : `${meaning} ${fixed}`;
}

/**
 * One way the instances of a worker key run, with the instances that report
 * it. `target` is `undefined` for the instances too old to say.
 */
export interface TargetGroup {
  /** The target these instances report, or `undefined` for those that report none. */
  target: WorkerTargetInfoDto | undefined;
  /** Their incarnation ids, in the order the listing gave them. */
  ids: string[];
}

/**
 * A stable identity for a target: every field the API sent that the worker
 * was built with, in order. A container pool's live counts are left out:
 * they differ from instance to instance and moment to moment, and two
 * instances of one build differ in nothing else.
 */
function signature(target: WorkerTargetInfoDto | undefined): string {
  return target === undefined
    ? ""
    : JSON.stringify([
        target.kind,
        target.processor,
        target.name,
        target.file,
        target.container?.image,
        target.container?.runtime,
        target.container?.network,
        target.container?.pool?.reuse,
        target.container?.pool?.spares,
      ]);
}

/** A container target's pool counts, as the API sends them. */
export type ContainerPoolDto = NonNullable<
  NonNullable<WorkerTargetInfoDto["container"]>["pool"]
>;

/**
 * The pool counts of a group's instances added up: what the key keeps, all
 * instances together. `undefined` when none reports a pool (a worker from
 * before the field, or not a container target).
 */
export function sumPools(
  instances: readonly WorkerDto[],
): (ContainerPoolDto & { instances: number }) | undefined {
  let total: (ContainerPoolDto & { instances: number }) | undefined;
  for (const worker of instances) {
    const pool = worker.target?.container?.pool;
    if (pool === undefined) {
      continue;
    }
    if (total === undefined) {
      total = { ...pool, instances: 1 };
      continue;
    }
    total.instances++;
    total.idle += pool.idle;
    total.starting += pool.starting;
    total.busy += pool.busy;
    total.started += pool.started;
    if (total.spares !== undefined && pool.spares !== undefined) {
      total.spares += pool.spares;
    }
  }
  return total;
}

/**
 * The instances of one key grouped by the target they report, in the order
 * each target first appears.
 *
 * Instances of a key are normally built from one piece of code and report
 * one target; two groups means they differ — a redeploy still rolling out, or
 * replicas deployed from different code — and a card showing only the first
 * instance's would hide that. A path the API withheld cannot tell two
 * instances apart, which is right: nothing on screen would differ either.
 */
export function groupTargets(instances: readonly WorkerDto[]): TargetGroup[] {
  const groups = new Map<string, TargetGroup>();
  for (const worker of instances) {
    const id = signature(worker.target);
    const group = groups.get(id);
    if (group === undefined) {
      groups.set(id, { target: worker.target, ids: [worker.id] });
    } else {
      group.ids.push(worker.id);
    }
  }
  return [...groups.values()];
}

/** A remote executor's health, as the worker reports it. */
export type RemoteHealth = NonNullable<
  NonNullable<WorkerTargetInfoDto["remote"]>["health"]
>;

/** The health states, in the order the Health filter offers them. */
export const REMOTE_HEALTH_STATES = [
  "healthy",
  "degraded",
  "unhealthy",
  "unknown",
] as const satisfies readonly RemoteHealth["state"][];

/** Each health state's messages in {@link WORKER_TARGET_TEXT}, and its badge tone. */
const HEALTH_KEYS = {
  healthy: {
    label: "healthHealthy",
    tone: "success",
    hint: "healthHealthyHint",
  },
  degraded: {
    label: "healthDegraded",
    tone: "warning",
    hint: "healthDegradedHint",
  },
  unhealthy: {
    label: "healthUnhealthy",
    tone: "danger",
    hint: "healthUnhealthyHint",
  },
  unknown: {
    label: "healthUnknown",
    tone: "neutral",
    hint: "healthUnknownHint",
  },
} as const satisfies Readonly<
  Record<
    RemoteHealth["state"],
    {
      label: keyof typeof WORKER_TARGET_TEXT.messages;
      tone: "success" | "warning" | "danger" | "neutral";
      hint: keyof typeof WORKER_TARGET_TEXT.messages;
    }
  >
>;

/** Each health reason's message in {@link WORKER_TARGET_TEXT}. */
const REASON_KEYS = {
  buffering: "reasonBuffering",
  "no-in-attempt-reporting": "reasonNoInAttemptReporting",
  "canary-failed": "reasonCanaryFailed",
  "canary-slow": "reasonCanarySlow",
  "no-capacity": "reasonNoCapacity",
  "breaker-open": "reasonBreakerOpen",
  "not-functionally-probed": "reasonNotFunctionallyProbed",
} as const satisfies Readonly<
  Record<
    NonNullable<RemoteHealth["reason"]>,
    keyof typeof WORKER_TARGET_TEXT.messages
  >
>;

/** Whether `state` is one this build names. */
function isHealthState(state: unknown): state is RemoteHealth["state"] {
  return typeof state === "string" && Object.hasOwn(HEALTH_KEYS, state);
}

/** A health state in plain words, or the raw string for one this build does not know. */
export function healthLabel(state: RemoteHealth["state"]): string {
  return isHealthState(state)
    ? getText(WORKER_TARGET_TEXT)(HEALTH_KEYS[state].label)
    : displayText(state);
}

/** The badge tone of a health state; neutral for one this build does not know. */
export function healthTone(
  state: RemoteHealth["state"],
): "success" | "warning" | "danger" | "neutral" {
  return isHealthState(state) ? HEALTH_KEYS[state].tone : "neutral";
}

/** What a health state means, in a sentence. */
export function healthHint(state: RemoteHealth["state"]): string {
  const t = getText(WORKER_TARGET_TEXT);
  return isHealthState(state)
    ? t(HEALTH_KEYS[state].hint)
    : t("healthUnknownState", { state: displayText(state) });
}

/** A health reason in a sentence, or the raw string for one this build does not know. */
export function healthReasonText(
  reason: NonNullable<RemoteHealth["reason"]>,
): string {
  return typeof reason === "string" && Object.hasOwn(REASON_KEYS, reason)
    ? getText(WORKER_TARGET_TEXT)(REASON_KEYS[reason])
    : displayText(reason);
}

/** A worker's remote health, when it reports one. */
export function remoteHealthOf(worker: WorkerDto): RemoteHealth | undefined {
  return worker.target?.remote?.health;
}

/** Whether `value` is a health state the filter offers. */
export function isHealthFilter(value: string): value is RemoteHealth["state"] {
  return isOneOf(REMOTE_HEALTH_STATES, value);
}

/**
 * Whether a worker passes the Health filter: any worker when it is `""`,
 * else only a remote worker reporting that state. A worker with no remote
 * executor has no health, so it never matches a chosen state.
 */
export function matchesHealth(worker: WorkerDto, health: string): boolean {
  return health === "" || remoteHealthOf(worker)?.state === health;
}
