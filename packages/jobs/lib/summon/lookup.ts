import type { BunJobs } from "../BunJobs";
import type { QueueRef } from "../drivers/index";
import type { SummonedArgs } from "./args";
import type { SummonController } from "./controller";
import type { PendingSummon, WatchedSummon } from "./types";
import process from "node:process";
import { listWorkerRecords } from "../drivers/index";
import { CHILD_ENV } from "../runner/protocol";
import { ConfigError } from "../shared/errors";
import { HOST } from "../shared/ids";
import { hasLookupFlag, parseSummonArgs, SUMMON_ARGS } from "./args";
import {
  claimSummonAttempt,
  isClaim,
  markSummonClaimExit,
  START_TIME_SLACK,
  summonClaimName,
} from "./claim";
import {
  FIND_SUMMON_CONTROLLER,
  LIST_SUMMON_CONTROLLERS,
  STATIC_SUMMON_ARGS,
  SUMMON_GROUP_VIEW,
} from "./controller";
import {
  readSharedMarker,
  summonGroupRef,
  summonGroupStateName,
} from "./group";
import { readMarker, SUMMON_MARKER } from "./marker";

/**
 * How long the place a parked unit takes in a claim reads as held by it:
 * a worker's record lifetime at the default report interval (5 s, three
 * lifetimes). Only the exit mark matters, so the figure decides nothing.
 */
const PARKED_HOLD_MS = 15_000;

/**
 * The static arguments a unit of a lookup pool is deployed with, for the
 * summon controller of `queueOrGroup`: every argument a summon's attempt
 * passes, in order, without `--bun-jobs-summon-id=`, and with
 * `--bun-jobs-summon-lookup=1` last. Print them once and put them in the
 * pool's command:
 *
 * ```ts
 * console.log(summonStaticArgs(jobs, "media").join(" "));
 * ```
 *
 * `queueOrGroup` names a queue (its controller, a shared unit's for any of
 * its queues) or a shared unit's group. They change when the policy's
 * queues, their order, the group's name, `maxLifetime` or the provider's
 * grace change: redeploy the pool with the new ones, at zero instances.
 *
 * @throws {ConfigError} when no summon controller of this context serves
 *   `queueOrGroup` (or a group names several, per queue: name a queue),
 *   when its summoner does not declare `passes: "lookup"`, or when its
 *   provider is still checking its config.
 */
export function summonStaticArgs(
  /** The context whose `summon` option, or `summonController()`, built the controller. */
  jobs: BunJobs,
  /** A queue the controller serves, or a shared unit's group name. */
  queueOrGroup: string,
): string[] {
  return controllerFor(jobs, queueOrGroup)[STATIC_SUMMON_ARGS]();
}

/** The controller `summonStaticArgs` reads, by queue first and then by group. */
function controllerFor(jobs: BunJobs, name: string): SummonController {
  const byQueue = jobs[FIND_SUMMON_CONTROLLER](name);
  if (byQueue !== undefined) {
    return byQueue;
  }
  const inGroup = jobs[LIST_SUMMON_CONTROLLERS]().filter(
    (controller) => controller[SUMMON_GROUP_VIEW]()?.name === name,
  );
  if (inGroup.length === 1) {
    return inGroup[0];
  }
  if (inGroup.length > 1) {
    throw new ConfigError(
      `Summon group "${name}" is summoned per queue, so each of its queues has a pool of its own: name one of ${inGroup.map((controller) => controller.queue).join(", ")}`,
      { group: name, queues: inGroup.map((controller) => controller.queue) },
    );
  }
  throw new ConfigError(
    `No summon controller here serves "${name}": name a queue or a shared unit's group that this context's summon option (or summonController()) covers`,
    { name },
  );
}

/**
 * Looks up the attempt a unit of a lookup pool serves, at boot, before it
 * builds its workers. A pool's units run on fixed arguments
 * ({@link summonStaticArgs}) with no attempt id, so the unit reads it from
 * the queue's state: the one pending attempt of its kind whose boot budget
 * has not run out. Pass the answer to every worker and to `runSummoned`:
 *
 * ```ts
 * const summon = await lookupSummon(jobs);
 * const workers = queues.map((q) => jobs.worker(q, handlers[q], { summon }));
 * await runSummoned(workers, { summon, mode: "until-stopped", grace: 10_000 });
 * ```
 *
 * - **Not a lookup unit:** a command line with `--bun-jobs-summon-id=` reads
 *   as `summonedFromArgs()` reads it, and one with neither that nor
 *   `--bun-jobs-summon-lookup` answers `undefined`. So the same entry script
 *   runs on a platform that passes arguments.
 * - **`undefined` when nothing is pending:** the unit runs unsummoned (an
 *   instance the pool started or restarted outside an attempt). The recipe
 *   still passes `mode: "until-stopped"` to `runSummoned`, so it does not
 *   exit on idle and get restarted.
 * - **A restart takes its place back** while the attempt is still watched
 *   (from its release until its boot budget ends): it answers that
 *   attempt when a holder of its claim is gone, and the worker's claim then
 *   takes the gone holder's place. Past that window it answers `undefined`.
 * - **A shared unit's queues are checked** against the ones its group's
 *   state names (written by every claim of the controller). State that
 *   names none, from an older version or a per-queue controller, is not
 *   this unit's, and answers `undefined`. **Queues that differ** are a
 *   misconfigured pool: it logs one `error`, marks the attempt's claim on
 *   every member queue as exited with code `1` and reason
 *   `"lookup-members"` (the controller then settles it `lost`, detail
 *   `exited-with-error:lookup-members`), and **parks** rather than exit,
 *   since a pool restarts an instance that exits. The promise then rejects
 *   with that `ConfigError` once the process receives `SIGTERM` or
 *   `SIGINT`, the platform's stop.
 * - **Inside a runner child** it answers `undefined`, as
 *   `summonedFromArgs()` does.
 *
 * @throws {ConfigError} when the static arguments lack a kind, a namespace
 *   or a queue, name another namespace than `jobs`', or are malformed; when
 *   the context's driver has no queue state; and, once the platform stops
 *   a parked unit, the queues mismatch above.
 */
export async function lookupSummon(
  /** The context the unit builds its workers on. */
  jobs: BunJobs,
  /** The command line. Defaults to `process.argv`. */
  argv: readonly string[] = process.argv,
): Promise<SummonedArgs | undefined> {
  const childMarker = process.env[CHILD_ENV.marker];
  const direct = parseSummonArgs(argv, childMarker);
  if (direct !== undefined || childMarker === "1" || !hasLookupFlag(argv)) {
    return direct;
  }
  const statics = parseSummonArgs(
    [...argv, `${SUMMON_ARGS.id}=lookup`],
    childMarker,
  )!;
  const { kind, namespace, group } = statics;
  const queues = statics.queues ?? [];
  if (kind === undefined || namespace === undefined || queues.length === 0) {
    throw new ConfigError(
      `A lookup unit's static arguments need ${SUMMON_ARGS.kind}=, ${SUMMON_ARGS.namespace}= and ${SUMMON_ARGS.queue}=: print them with summonStaticArgs() and deploy them whole`,
      { kind: kind ?? null, namespace: namespace ?? null, queues: [...queues] },
    );
  }
  if (namespace !== jobs.namespace) {
    throw new ConfigError(
      `The unit's static arguments name namespace "${namespace}", and its context is in "${jobs.namespace}": build the context on the pool's namespace`,
      { namespace, contextNamespace: jobs.namespace },
    );
  }
  const driver = jobs.driver;
  if (typeof driver.getQueueState !== "function") {
    throw new ConfigError(
      `A lookup unit reads its attempt from queue state, and the ${driver.name} driver has none`,
      { driver: driver.name },
    );
  }
  const home =
    group === undefined
      ? { ref: { ns: namespace, queue: queues[0] }, name: SUMMON_MARKER }
      : { ref: summonGroupRef(namespace), name: summonGroupStateName(group) };
  await driver.connect();
  const now = Date.now();
  const stored = await driver.getQueueState(home.ref, home.name);
  // A group's entry is read as a shared marker, which holds its members.
  const shared =
    group === undefined ? undefined : readSharedMarker(stored, now);
  const read = shared ?? readMarker(stored, now);
  if (read.newer !== undefined) {
    jobs.logger.warn(
      "the summon state was written by a newer version: running unsummoned",
      { namespace, queues: [...queues], version: read.newer },
    );
    return undefined;
  }
  const marker = read.marker;
  const named = (id: string): SummonedArgs =>
    parseSummonArgs([...argv, `${SUMMON_ARGS.id}=${id}`], childMarker)!;

  if (group !== undefined) {
    const members = shared?.marker.members;
    if (members === undefined) {
      // Not this unit's: an entry from before members were written, or one
      // only per-queue controllers of the group write.
      return undefined;
    }
    if (
      members.length !== queues.length ||
      members.some((queue, index) => queue !== queues[index])
    ) {
      const error = new ConfigError(
        `The unit's static arguments name queues ${queues.join(", ")}, and summon group "${group}" serves ${members.join(", ")}: redeploy the pool with summonStaticArgs()'s arguments`,
        { group, queues: [...queues], members: [...members] },
      );
      jobs.logger.error(error.message, { error });
      const attempt = pendingOf(marker.pending, kind, now);
      if (attempt !== undefined) {
        await markRefused(jobs, namespace, members, attempt.id, now);
      }
      await stopSignal();
      throw error;
    }
  }

  const attempt = pendingOf(marker.pending, kind, now);
  if (attempt !== undefined) {
    return named(attempt.id);
  }
  const restart = await watchedWithGonePlace(
    jobs,
    { ns: namespace, queue: queues[0] },
    marker.watching ?? [],
    kind,
    now,
  );
  return restart === undefined ? undefined : named(restart);
}

/** The newest pending attempt of `kind` whose boot budget has not run out. */
function pendingOf(
  pending: readonly PendingSummon[],
  kind: string,
  now: number,
): PendingSummon | undefined {
  let found: PendingSummon | undefined;
  for (const attempt of pending) {
    if (
      attempt.kind === kind &&
      attempt.until > now &&
      (found === undefined || attempt.at > found.at)
    ) {
      found = attempt;
    }
  }
  return found;
}

/**
 * A watched attempt of `kind`, newest first, still in its window, whose
 * claim on `q` has a holder that is gone: the place a restarted instance
 * takes back. `undefined` when there is none.
 */
async function watchedWithGonePlace(
  jobs: BunJobs,
  q: QueueRef,
  watching: readonly WatchedSummon[],
  kind: string,
  now: number,
): Promise<string | undefined> {
  const open = watching
    .filter(
      (watched) =>
        watched.kind === kind &&
        Math.max(watched.until, watched.extendedUntil ?? 0) +
          START_TIME_SLACK >=
          now,
    )
    .sort((a, b) => b.at - a.at);
  if (open.length === 0) {
    return undefined;
  }
  const live = new Set(
    (await listWorkerRecords(jobs.driver, q, now)).map((worker) => worker.id),
  );
  for (const watched of open) {
    const entry = await jobs.driver.getQueueState!(
      q,
      summonClaimName(watched.id),
    );
    const claim =
      entry !== null && isClaim(entry.value) ? entry.value : undefined;
    const gone = (claim?.holders ?? []).some(
      (holder) =>
        !live.has(holder.worker) &&
        (typeof holder.until === "number" ? holder.until : holder.at) <= now,
    );
    if (gone) {
      return watched.id;
    }
  }
  return undefined;
}

/**
 * Takes a place in the attempt's claim on every member queue and marks it
 * exited, code `1`, reason `"lookup-members"`, so the attempt settles `lost`
 * at the controller's next check rather than waiting out its boot budget.
 * A queue whose claim has no place left is skipped: the attempt's own
 * workers decide it there.
 */
async function markRefused(
  jobs: BunJobs,
  namespace: string,
  members: readonly string[],
  id: string,
  now: number,
): Promise<void> {
  const worker = `lookup-${crypto.randomUUID()}`;
  for (const queue of members) {
    const q = { ns: namespace, queue };
    try {
      const held = await claimSummonAttempt(jobs.driver, q, id, {
        worker,
        host: HOST,
        pid: process.pid,
        at: now,
        until: now + PARKED_HOLD_MS,
      });
      if (held) {
        await markSummonClaimExit(
          jobs.driver,
          q,
          id,
          worker,
          { exitedAt: Date.now(), reason: "lookup-members", code: 1 },
          true,
        );
      }
    } catch (error) {
      jobs.logger.warn("could not mark the refused attempt on a queue", {
        queue,
        summonId: id,
        error,
      });
    }
  }
}

/** Resolves once the process receives `SIGTERM` or `SIGINT`: how a parked unit waits for its platform's stop. */
async function stopSignal(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const stop = (): void => {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    resolve();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  await promise;
}
