import type { QueueDemand } from "../../drivers/index";
import type {
  SummonReason,
  SummonReleaseRequest,
  SummonRequest,
  SummonResult,
} from "../../summon/types";
import type { LogValue } from "../../shared/logger";
import { readLogValue } from "../redact";
import type { SummonCapabilities, SummonDedupe } from "../define";
import type { JsonValue } from "@bunnery/common/contract";

/**
 * Readers for what the conformance kit passes between its own processes as
 * JSON: a summon or release request a racer's controller made, and the
 * result the kit's provider answered it. Internal.
 */

/** A malformed message between the kit's processes. */
function malformed(what: string): Error {
  return new Error(`the conformance kit read a malformed ${what}`);
}

/** The member `key` of an object. */
function member(value: object, key: string): LogValue {
  return readLogValue(Reflect.get(value, key));
}

/** A string member, or the malformed error. */
function text(value: object, key: string, what: string): string {
  const found = member(value, key);
  if (typeof found !== "string") {
    throw malformed(what);
  }
  return found;
}

/** A number member, or the malformed error. */
function count(value: object, key: string, what: string): number {
  const found = member(value, key);
  if (typeof found !== "number") {
    throw malformed(what);
  }
  return found;
}

/** A boolean member, or the malformed error. */
function flag(value: object, key: string, what: string): boolean {
  const found = member(value, key);
  if (typeof found !== "boolean") {
    throw malformed(what);
  }
  return found;
}

/** A list of strings, or `undefined` for anything else. */
function readStrings(value: unknown): string[] | undefined {
  return Array.isArray(value) &&
    value.every((item): item is string => typeof item === "string")
    ? value
    : undefined;
}

/** The optional `queues` and `group` members a request may carry. */
function readScope(
  value: object,
  what: string,
): Pick<SummonRequest, "queues" | "group"> {
  const queues = member(value, "queues");
  const group = member(value, "group");
  const list = readStrings(queues);
  if (
    (queues !== undefined && list === undefined) ||
    (group !== undefined && typeof group !== "string")
  ) {
    throw malformed(what);
  }
  return {
    ...(list === undefined ? {} : { queues: list }),
    ...(typeof group === "string" ? { group } : {}),
  };
}

/** Reads a queue's demand reading. */
function readQueueDemand(value: unknown): QueueDemand {
  const what = "queue demand";
  if (typeof value !== "object" || value === null) {
    throw malformed(what);
  }
  const nextDueAt = member(value, "nextDueAt");
  if (nextDueAt !== null && typeof nextDueAt !== "number") {
    throw malformed(what);
  }
  return {
    at: count(value, "at", what),
    paused: flag(value, "paused", what),
    waiting: count(value, "waiting", what),
    dueNow: count(value, "dueNow", what),
    stalled: count(value, "stalled", what),
    active: count(value, "active", what),
    workers: count(value, "workers", what),
    nextDueAt,
    demand: count(value, "demand", what),
    outstanding: count(value, "outstanding", what),
    capped: flag(value, "capped", what),
    exact: flag(value, "exact", what),
  };
}

/** Every {@link SummonReason}. */
const REASONS: readonly SummonReason[] = [
  "add",
  "event",
  "poll",
  "schedule",
  "manual",
  "timer",
];

/** Reads a summon request a controller sent. */
export function readSummonRequest(value: unknown): SummonRequest {
  const what = "summon request";
  if (typeof value !== "object" || value === null) {
    throw malformed(what);
  }
  const reason = REASONS.find((one) => one === member(value, "reason"));
  if (reason === undefined) {
    throw malformed(what);
  }
  const argv = readStrings(Reflect.get(value, "argv"));
  const env = member(value, "env");
  if (argv === undefined || typeof env !== "object" || env === null) {
    throw malformed(what);
  }
  const demands = member(value, "demands");
  if (
    demands !== undefined &&
    (typeof demands !== "object" || demands === null)
  ) {
    throw malformed(what);
  }
  return {
    namespace: text(value, "namespace", what),
    queue: text(value, "queue", what),
    ...readScope(value, what),
    id: text(value, "id", what),
    dedupeKey: text(value, "dedupeKey", what),
    count: count(value, "count", what),
    target: count(value, "target", what),
    demand: readQueueDemand(member(value, "demand")),
    ...(demands === undefined
      ? {}
      : {
          demands: Object.fromEntries(
            Object.keys(demands).map((queue) => [
              queue,
              readQueueDemand(Reflect.get(demands, queue)),
            ]),
          ),
        }),
    reason,
    env: Object.fromEntries(
      Object.keys(env).map((name) => {
        const entry = member(env, name);
        if (typeof entry !== "string") {
          throw malformed(what);
        }
        return [name, entry];
      }),
    ),
    argv,
    maxLifetimeMs: count(value, "maxLifetimeMs", what),
  };
}

/** Reads a release request a controller sent. */
export function readReleaseRequest(value: unknown): SummonReleaseRequest {
  const what = "release request";
  if (typeof value !== "object" || value === null) {
    throw malformed(what);
  }
  return {
    namespace: text(value, "namespace", what),
    queue: text(value, "queue", what),
    ...readScope(value, what),
    target: count(value, "target", what),
  };
}

/**
 * Reads what the kit forwarded back from the provider's `summon`: a
 * `SummonResult`, or `undefined` for nothing (`release`, or a summon that
 * answered nothing).
 *
 * @throws {Error} for anything else, which the controller records as a failed call.
 */
export function readSummonResult(value: unknown): SummonResult | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "object") {
    const status = member(value, "status");
    const handles = readStrings(Reflect.get(value, "handles"));
    const reason = member(value, "reason");
    const retryAfterMs = member(value, "retryAfterMs");
    if (status === "started" && handles !== undefined) {
      return { status, handles };
    }
    if (status === "deduped" || status === "already-running") {
      return handles === undefined ? { status } : { status, handles };
    }
    if (status === "unavailable" && typeof reason === "string") {
      return typeof retryAfterMs === "number"
        ? { status, reason, retryAfterMs }
        : { status, reason };
    }
  }
  throw new Error("the provider answered something that is not a SummonResult");
}

/** An optional number member, or the malformed error when it is there and not a number. */
function optionalCount(
  value: object,
  key: string,
  what: string,
): number | undefined {
  const found = member(value, key);
  if (found !== undefined && typeof found !== "number") {
    throw malformed(what);
  }
  return found;
}

/** A member that must be one of `allowed`, or the malformed error. */
function oneOf<TValue extends string>(
  value: object,
  key: string,
  allowed: readonly TValue[],
  what: string,
): TValue {
  const found = member(value, key);
  const match = allowed.find((one) => one === found);
  if (match === undefined) {
    throw malformed(what);
  }
  return match;
}

/** An object member, or the malformed error. */
function child(value: object, key: string, what: string): object {
  const found = member(value, key);
  if (typeof found !== "object" || found === null) {
    throw malformed(what);
  }
  return found;
}

/** Reads a declared dedupe support. */
function readDedupe(value: object, what: string): SummonDedupe {
  const kind = oneOf(value, "kind", ["token", "name", "none"], what);
  if (kind === "none") {
    return { kind };
  }
  const maxLength = count(value, "maxLength", what);
  const charset = text(value, "charset", what);
  if (kind === "name") {
    return { kind, maxLength, charset };
  }
  const ttlMs = optionalCount(value, "ttlMs", what);
  return {
    kind,
    maxLength,
    charset,
    scope: text(value, "scope", what),
    ...(ttlMs === undefined ? {} : { ttlMs }),
    strict: flag(value, "strict", what),
  };
}

/** Reads declared capabilities. */
function readCapabilities(value: object, what: string): SummonCapabilities {
  const shutdown = child(value, "shutdown", what);
  const graceMaxMs = optionalCount(shutdown, "graceMaxMs", what);
  const maxLifetimeMs = member(value, "maxLifetimeMs");
  if (maxLifetimeMs !== null && typeof maxLifetimeMs !== "number") {
    throw malformed(what);
  }
  const maxCountPerCall = optionalCount(value, "maxCountPerCall", what);
  const poolSize = optionalCount(value, "poolSize", what);
  const isolation =
    member(value, "isolation") === undefined
      ? undefined
      : child(value, "isolation", what);
  return {
    style: oneOf(value, "style", ["launch", "scale", "wake"], what),
    dedupe: readDedupe(child(value, "dedupe", what), what),
    passes: oneOf(value, "passes", ["argv", "none", "lookup"], what),
    bootBudgetMs: count(value, "bootBudgetMs", what),
    shutdown: {
      signal: oneOf(shutdown, "signal", ["SIGTERM", "SIGINT", "none"], what),
      graceMs: count(shutdown, "graceMs", what),
      ...(graceMaxMs === undefined ? {} : { graceMaxMs }),
    },
    maxLifetimeMs,
    enforcesLifetime: flag(value, "enforcesLifetime", what),
    ...(maxCountPerCall === undefined ? {} : { maxCountPerCall }),
    ...(poolSize === undefined ? {} : { poolSize }),
    ...(isolation === undefined
      ? {}
      : {
          isolation: {
            boundary: oneOf(
              isolation,
              "boundary",
              ["none", "container", "gvisor", "microvm", "vm"],
              what,
            ),
            perJob: flag(isolation, "perJob", what),
            egress: oneOf(
              isolation,
              "egress",
              ["none", "restricted", "open"],
              what,
            ),
          },
        }),
  };
}

/** Reads what the kit tells a racer about the provider: its kind and capabilities. */
export function readRacerProvider(value: JsonValue): {
  kind: string;
  capabilities: SummonCapabilities;
} {
  const what = "provider description";
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw malformed(what);
  }
  return {
    kind: text(value, "kind", what),
    capabilities: readCapabilities(child(value, "capabilities", what), what),
  };
}
