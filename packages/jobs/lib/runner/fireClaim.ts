import type { JobsDriver, QueueRef } from "../drivers/index";
import type { RunnerSchedule } from "../shared/schedule";
import { setReservedState, RESERVED_STATE_PREFIX } from "../queue/windows";
import { RESERVED_QUEUE } from "../shared/keys";
import { nextFireDate } from "../shared/schedule";

/**
 * The claim behind `scheduleScope: "cluster"`: one entry per runner saying
 * which process took the schedule's current fire, and until when.
 *
 * It is queue state on the namespace's pseudo-queue (`RESERVED_QUEUE`), not a
 * driver lock, for two reasons. Queue state is the compare-and-set every
 * backend makes atomic (`setQueueState`), the one summon groups' budgets are
 * built on. And a lock is keyed like a runner: on the SQL, MongoDB, file and
 * memory drivers `listRunners` names every lock key under `r:`, so a second
 * lock per runner would list a runner that does not exist. A purge of the
 * namespace removes the entry with everything else.
 *
 * Internal: not re-exported from the package.
 */

/** The prefix of every fire claim's entry name. */
export const FIRE_CLAIM_PREFIX = `${RESERVED_STATE_PREFIX}runner-fire:`;

/** The share of the gap to the next fire a claim holds for. */
export const FIRE_CLAIM_SHARE = 0.9;

/** What a fire claim holds. */
export interface FireClaim {
  /** Epoch ms the claim lapses at; a tick before it loses. */
  until: number;
  /**
   * The scheduled instant the claim was taken for, epoch ms. A tick for this
   * fire or an earlier one loses whenever it arrives: it was run already.
   */
  at: number;
  /** The claiming instance's token (`host:pid:…`), for a reader. */
  by: string;
}

/** Where a runner's fire claim lives. */
export function fireClaimRef(
  /** The runner's namespace. */
  namespace: string,
): QueueRef {
  return { ns: namespace, queue: RESERVED_QUEUE };
}

/** A runner's fire-claim entry name: `__win:runner-fire:<id>`. */
export function fireClaimName(
  /** The runner's id, already a valid segment. */
  runnerId: string,
): string {
  return `${FIRE_CLAIM_PREFIX}${runnerId}`;
}

/** Whether a driver has the compare-and-set a fire claim needs. */
export function supportsFireClaim(driver: JobsDriver): boolean {
  return (
    typeof driver.getQueueState === "function" &&
    typeof driver.setQueueState === "function"
  );
}

/**
 * How long a claim taken for the fire at `scheduledAt` holds: until
 * {@link FIRE_CLAIM_SHARE} of the way to the schedule's next fire, counted
 * from the scheduled instant rather than from when the claim was made, so a
 * late tick never eats into the next fire's window. A schedule with no next
 * fire (a one-shot `at`) measures the share of `fallbackMs` instead.
 */
export function fireClaimUntil(
  /** The runner's schedule. */
  schedule: RunnerSchedule,
  /** The fire being claimed. */
  scheduledAt: Date,
  /** The hold when the schedule has no next fire: the runner's `lockTtl`. */
  fallbackMs: number,
): number {
  const fired = scheduledAt.getTime();
  const next = nextFireDate(schedule, scheduledAt);
  const gap =
    next && next.getTime() > fired ? next.getTime() - fired : fallbackMs;
  return fired + Math.max(1, Math.floor(gap * FIRE_CLAIM_SHARE));
}

/**
 * Takes the fire at `scheduledAt` for this process: `true` when it is ours
 * to run, `false` when another process holds the current claim, has claimed
 * this fire (or a later one) already, or wrote first. A driver error is
 * thrown, for the caller to fail closed on.
 */
export async function claimFire(
  /** The runner's driver; it must {@link supportsFireClaim}. */
  driver: JobsDriver,
  /** The runner's namespace. */
  namespace: string,
  /** The runner's id. */
  runnerId: string,
  /** Until when the claim holds, from {@link fireClaimUntil}. */
  until: number,
  /** The fire being claimed. */
  scheduledAt: Date,
  /** This instance's token. */
  by: string,
  /** The current time, epoch ms. */
  now: number,
): Promise<boolean> {
  const ref = fireClaimRef(namespace);
  const name = fireClaimName(runnerId);
  const entry = await driver.getQueueState!(ref, name);
  const held = readFireClaim(entry?.value);
  // The claim's window alone is not enough: a tick that arrives after it
  // lapses (a process starved for most of the gap) would take a fire another
  // process has already run, and run it again.
  if (held && (held.until > now || held.at >= scheduledAt.getTime())) {
    return false;
  }

  const claim: FireClaim = { until, at: scheduledAt.getTime(), by };
  const written = await setReservedState(
    driver,
    ref,
    name,
    claim,
    entry?.version ?? null,
  );
  return written !== null;
}

/** Reads a stored claim, treating anything malformed as no claim. */
export function readFireClaim(value: unknown): FireClaim | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const until = "until" in value ? value.until : undefined;
  const at = "at" in value ? value.at : undefined;
  const by = "by" in value ? value.by : undefined;
  return typeof until === "number" && Number.isFinite(until)
    ? {
        until,
        at: typeof at === "number" ? at : 0,
        by: typeof by === "string" ? by : "",
      }
    : undefined;
}
