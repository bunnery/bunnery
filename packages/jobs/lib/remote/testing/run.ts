import type { ConformanceCheck } from "../../provider/testing/report";
import type { JsonValue } from "@bunnery/contract";
import type { ProtocolClient, ReadStream } from "./client";
import type { SpawnedExecutor } from "./spawn";

/** What later checks read from the candidate's full handshake, once checked. */
export interface CheckedHandshake {
  /** The executor's name, when it gave one. */
  readonly name?: string;
  /** The most jobs one invoke may carry. */
  readonly maxBatch: number;
  /** The largest body it accepts, when it says. */
  readonly maxBodyBytes?: number;
  /** The features it lists. */
  readonly features: readonly string[];
}

/** What checks leave for later ones. */
export interface ConformanceNotes {
  /** The protocol versions the candidate's handshake lists. */
  protocols?: number[];
  /** The first streamed invoke over HTTP: its id (the stream's `sid`) and its answer. */
  streamed?: {
    /** The invoke's id. */
    readonly id: string;
    /** The answer, read whole. */
    readonly stream: ReadStream;
  };
}

/** Whether a handshake lists a feature. */
function hasFeature(
  handshake: CheckedHandshake | undefined,
  feature: string,
): boolean {
  return handshake?.features.includes(feature) === true;
}

/** The numbers in a JSON value that is a list, for the protocol versions a handshake lists. */
export function numbersIn(value: JsonValue | undefined): number[] {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "number")
    : [];
}

/**
 * How the executor kit runs its checks: each binding contributes an ordered
 * list of {@link ExecutorCheck}s, and the runner runs them in order, skipping
 * what the candidate's handshake says does not apply and what depends on a
 * check that failed. Internal to `./remote/testing`.
 *
 * **Adding a binding** (WebSocket, TCP, UDP…): write a module under
 * `bindings/` exporting a {@link ConformanceBinding}, and add it to the
 * table in `bindings/table.ts` with the URL schemes it serves. Its checks
 * get the same context and the same report as HTTP's.
 */

/** Thrown by a check to fail it with `detail`. */
export class CheckFailed extends Error {
  override readonly name = "CheckFailed";
}

/** Fails the running check with `detail` unless `condition` holds. */
export function expectThat(
  condition: boolean,
  detail: string | (() => string),
): asserts condition {
  if (!condition) {
    throw new CheckFailed(typeof detail === "string" ? detail : detail());
  }
}

/** What every check sees. */
export interface ConformanceContext {
  /** Talks to the candidate. */
  readonly client: ProtocolClient;
  /** A job name whose handler answers its job's `data`. */
  readonly echoName: string;
  /** A job name the candidate does not run. */
  readonly unknownName: string;
  /** What the candidate's full handshake said, once `executor.handshake.full` passed. */
  handshake?: CheckedHandshake;
  /** What checks leave for later ones (an invoke's id, a stream's frames). */
  readonly notes: ConformanceNotes;
  /** The ids of the checks that passed so far, across every binding. */
  readonly passed: Set<string>;
  /** Job names whose handlers follow the executors' contract: the handlers tier. */
  readonly handlers?: ConformanceHandlers;
  /** The executor's process and a way to start another: the process tier. */
  readonly process?: ConformanceProcess;
  /** Whether to run a real remote worker against it: the e2e tier. */
  readonly e2e?: boolean;
}

/**
 * Job names the candidate runs whose handlers behave as the executors'
 * contract says, each turning on the checks that need it.
 */
export interface ConformanceHandlers {
  /** Reports progress 50, logs `half way`, and answers `{ "done": true }`. */
  readonly progress?: string;
  /** Fails with its data's `message`, retryably. */
  readonly fail?: string;
  /** Fails unrecoverably (`UnrecoverableJobError`). */
  readonly fatal?: string;
  /** Waits its data's `ms`, reporting progress every `everyMs` when given, and stops when cancelled. */
  readonly slow?: string;
}

/** The candidate's process, for the checks that signal it or start it again with other settings. */
export interface ConformanceProcess {
  /** The running candidate, as `spawnExecutor` started it: its `ran` lines say when each job started. */
  readonly executor: SpawnedExecutor;
  /**
   * Starts another instance of the same executor with these settings added,
   * named as the reference executors read them (`EXECUTOR_SECRET`,
   * `EXECUTOR_MAX_CONCURRENCY`, `EXECUTOR_HEARTBEAT_MS`,
   * `EXECUTOR_DRAIN_GRACE_MS`). The kit kills it when the check ends.
   */
  readonly spawn: (env?: Record<string, string>) => Promise<SpawnedExecutor>;
}

/** What a check needs from the caller beyond the wire, named as the option that gives it. */
export type CheckNeed =
  | "handlers.progress"
  | "handlers.fail"
  | "handlers.fatal"
  | "handlers.slow"
  | "process"
  | "e2e";

/** Whether `context` has what `need` names. */
function has(context: ConformanceContext, need: CheckNeed): boolean {
  switch (need) {
    case "process":
      return context.process !== undefined;
    case "e2e":
      return context.e2e === true;
    case "handlers.progress":
      return context.handlers?.progress !== undefined;
    case "handlers.fail":
      return context.handlers?.fail !== undefined;
    case "handlers.fatal":
      return context.handlers?.fatal !== undefined;
    case "handlers.slow":
      return context.handlers?.slow !== undefined;
  }
}

/** What a check's run gives: a detail for the report, nothing, or a reason it does not apply. */
export type CheckResult = string | void | { readonly skip: string };

/** One check. */
export interface ExecutorCheck {
  /** Its stable id, `<binding or "executor">.<group>.<check>`. */
  readonly id: string;
  /** `"must"` fails the report; `"should"` warns. */
  readonly level: "must" | "should";
  /** Checks that must have passed first; otherwise this one is skipped. */
  readonly after?: readonly string[];
  /** A handshake feature the check needs; without it the check is skipped. */
  readonly feature?: string;
  /** What the caller must give for it to run; without it the check is skipped, naming the option. */
  readonly needs?: readonly CheckNeed[];
  /**
   * Runs the check: resolves (optionally with a detail for the report) to
   * pass, throws {@link CheckFailed} (or anything) to fail, or resolves
   * `{ skip }` when it does not apply to this candidate.
   */
  readonly run: (
    context: ConformanceContext,
  ) => CheckResult | Promise<CheckResult>;
}

/** A binding's checks, for the URL schemes it serves. */
export interface ConformanceBinding {
  /** The binding's name, e.g. `"http"`. */
  readonly binding: string;
  /** The checks, in the order they run. */
  readonly checks: readonly ExecutorCheck[];
}

/** Runs `checks` in order and returns their outcomes. */
export async function runChecks(
  context: ConformanceContext,
  checks: readonly ExecutorCheck[],
  skip: ReadonlySet<string>,
): Promise<ConformanceCheck[]> {
  const out: ConformanceCheck[] = [];
  const { passed } = context;
  for (const check of checks) {
    const record = (status: ConformanceCheck["status"], detail?: string) => {
      out.push({ id: check.id, level: check.level, status, detail });
      if (status === "pass") {
        passed.add(check.id);
      }
    };
    if (skip.has(check.id)) {
      record("skip", "skipped by the caller");
      continue;
    }
    const lacking = (check.needs ?? []).filter((need) => !has(context, need));
    if (lacking.length > 0) {
      record(
        "skip",
        `needs the ${lacking.map((need) => `\`${need}\``).join(" and ")} option${lacking.length > 1 ? "s" : ""}`,
      );
      continue;
    }
    const missing = (check.after ?? []).filter((id) => !passed.has(id));
    if (missing.length > 0) {
      record("skip", `needs ${missing.join(", ")}`);
      continue;
    }
    if (
      check.feature !== undefined &&
      !hasFeature(context.handshake, check.feature)
    ) {
      record("skip", `the handshake does not list "${check.feature}"`);
      continue;
    }
    try {
      const result = await check.run(context);
      if (typeof result === "object" && result !== null) {
        record("skip", result.skip);
      } else {
        record("pass", result ?? undefined);
      }
    } catch (error) {
      const detail =
        error instanceof CheckFailed
          ? error.message
          : `threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`;
      record(check.level === "must" ? "fail" : "warn", detail);
    }
  }
  return out;
}
