/* eslint-disable n/no-top-level-await -- the entry file a platform runs: it awaits its worker at the top level, as the README's summoned worker does. */
/**
 * The worker each live check's unit runs. Copy this one file into the image
 * (or onto the host) as `worker.ts`, beside an install of @bunnery/jobs, and
 * make `bun worker.ts` the entry point. It imports nothing else from this
 * repository. The summon arguments follow it on the command line; a worker
 * pool's fixed arguments name no attempt, and it looks its attempt up.
 *
 * It reads one setting from the platform's environment, `LIVE_DRIVER_URL`
 * (set on the task definition, function, Machine, job, pool or service; the
 * summon never carries it), and serves every queue its summon names. Each
 * job answers at once. Unpublished.
 */
import type { DriverConfig } from "@bunnery/jobs";
import process from "node:process";
import {
  BunJobs,
  lookupSummon,
  runSummoned,
  summonedFromArgs,
} from "@bunnery/jobs";

/** The namespace the live run fixes for a worker pool, whose arguments are static. */
const POOL_NAMESPACE = "bunnery-live-pool";

/** The driver for the URL: rediss:// or postgres:// over TLS, as the live run requires. */
function driverFor(url: string | undefined): DriverConfig {
  if (url === undefined || url === "") {
    throw new Error("LIVE_DRIVER_URL is not set in this unit's environment");
  }
  const protocol = new URL(url).protocol;
  if (protocol === "rediss:") {
    return { type: "redis", url };
  }
  if (protocol === "postgres:" || protocol === "postgresql:") {
    return { type: "sql", adapter: "postgres", url };
  }
  throw new Error("LIVE_DRIVER_URL must be rediss:// or postgres://");
}

const driver = driverFor(process.env.LIVE_DRIVER_URL);
const lookup = process.argv.includes("--bun-jobs-summon-lookup=1");
const named = summonedFromArgs();
const namespace = named?.namespace ?? (lookup ? POOL_NAMESPACE : undefined);
if (namespace === undefined) {
  throw new Error("run me through a summon: no --bun-jobs-summon-* arguments");
}
const jobs = new BunJobs({ namespace, driver });
const summon = lookup ? await lookupSummon(jobs) : named;
const queues = summon?.queues ?? [];
if (queues.length === 0) {
  await jobs.close();
  throw new Error("the summon names no queue");
}

const workers = queues.map((queue) =>
  jobs.worker(queue, () => ({ served: queue, at: Date.now() }), {
    summon,
  }),
);
await runSummoned(
  workers,
  lookup
    ? { summon, mode: "until-stopped", grace: 10_000 }
    : { idleFor: 15_000 },
);
