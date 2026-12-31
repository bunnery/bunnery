import { BunJobs, BunQueue, createJobsApi, MemoryDriver } from "../lib/index";

/**
 * Compile-time guarantees for `createJobsApi({ jobs })`: it takes a context of
 * any job map and registry queue name, not only an untyped one (#1434).
 *
 * Checked by the tests typecheck, not `bun test`. The `@ts-expect-error` is
 * the negative control: remove the directive and the typecheck must fail
 * (`scripts/prove-type-controls.ts` proves it). Each guarded call is one line,
 * since a directive covers only the line after it. The calls are never run.
 */

interface AppJobs {
  sendWelcome: { data: { email: string }; result: { sentTo: string } };
  resize: { data: { width: number }; result: undefined };
}

const driver = new MemoryDriver();
/** What every call below mounts with. */
const mount: { basePath: string; allowUnauthenticated: true } = {
  basePath: "/jobs-api",
  allowUnauthenticated: true,
};

// A typed context, the README's recommended shape.
const typed = new BunJobs<AppJobs>({ namespace: "typed", driver });
typed.define("sendWelcome", (job) => ({ sentTo: job.data.email }));
createJobsApi({ ...mount, jobs: typed });

// A typed context with its own registry queue name.
const named = new BunJobs<AppJobs, "registry">({
  namespace: "named",
  driver,
  registryQueue: "registry",
});
createJobsApi({ ...mount, jobs: named });

// An untyped one still works.
const untyped = new BunJobs({ namespace: "untyped", driver });
createJobsApi({ ...mount, jobs: untyped });

// Negative control: a queue is not a context.
const queue = new BunQueue("q", { namespace: "q", driver });
// @ts-expect-error -- `jobs` takes a BunJobs, never a BunQueue
createJobsApi({ ...mount, jobs: queue });
