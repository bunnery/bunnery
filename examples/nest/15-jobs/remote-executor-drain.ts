/**
 * Shutting a Nest remote executor down cleanly, asserted: `drainOnShutdown`
 * on `BunRemoteExecutorModule`, and `readiness()` and `drain()` on the
 * injected `BunRemoteExecutorHost`, with a @bunnery/jobs remote worker
 * calling the application over a real socket.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-executor-drain.ts
 * ```
 *
 * A platform stopping a container sends `SIGTERM` and, after a grace, kills
 * it. Without a drain an attempt running then is lost to the executor, and
 * the worker learns it only when its lock runs out. With
 * `drainOnShutdown: { graceMs }`, `app.close()` (or the signal, with
 * `app.enableShutdownHooks()`) first drains: a new attempt is answered
 * `DRAINING`, which the worker leaves waiting in its claim with no failure
 * counted, `/readyz` answers `503`, what runs finishes for at most `graceMs`,
 * and then the server stops. `true` takes the default grace (30 s).
 *
 * `BunRemoteExecutorHost` is the same thing by hand, for an application
 * that runs its own shutdown or a readiness check of its own: here a
 * controller serves `GET /status` from `host.readiness()` and
 * `POST /maintenance` calls `host.drain()`.
 *
 * It checks:
 *
 * - `host.readiness()` says ready, then busy while the one slot runs;
 * - `POST /maintenance` drains: the running job finishes, the next one waits
 *   for another executor, and `/executor/readyz` and `GET /status` say
 *   draining;
 * - a second application with `drainOnShutdown`: `app.close()` waits for the
 *   running job before the server stops, and the job completes;
 * - what `drainOnShutdown` refuses.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { BunRemoteExecutorModuleOptions } from "@bunnery/nest/jobs";
import type { Type } from "@nestjs/common";
import process from "node:process";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  BunRemoteExecutorHost,
  BunRemoteExecutorModule,
  RemoteHandler,
} from "@bunnery/nest/jobs";
import { Controller, Get, Injectable, Module, Post } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/** The executor's secret, shared with the worker: at least 32 bytes. */
const SECRET = "example-secret-0123456789abcdefghij";

/** Opened by the example to let the slow job finish. */
let release: () => void = () => {};
/** How many slow jobs have started, so a step waits for its own. */
let started = 0;

@Injectable()
class Handlers {
  @RemoteHandler("render")
  async render(job: { data: { slow?: boolean } }) {
    if (job.data.slow === true) {
      started += 1;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return "rendered";
  }
}

/** The application's own routes over the injected host. */
@Controller()
class OpsController {
  constructor(private readonly host: BunRemoteExecutorHost) {}

  @Get("status")
  async status() {
    return await this.host.readiness();
  }

  @Post("maintenance")
  async maintenance() {
    await this.host.drain({ graceMs: 5_000 });
    return { drained: true };
  }
}

/** The application module, with these executor options. */
function appModule(
  extra: Partial<BunRemoteExecutorModuleOptions> = {},
): Type<unknown> {
  class AppModule {}
  Module({
    imports: [
      BunRemoteExecutorModule.forRoot({
        path: "/executor",
        secret: SECRET,
        maxConcurrency: 1,
        ...extra,
      }),
    ],
    controllers: [OpsController],
    providers: [Handlers],
  })(AppModule);
  return AppModule;
}

/** Boots an application on a real port. */
async function boot(module: Type<unknown>) {
  const app = await NestFactory.create(module, new BunHttpAdapter(), {
    logger: false,
    // Throw a boot refusal rather than exit, so step 4 can show it.
    abortOnError: false,
  });
  await app.listen(0, "127.0.0.1");
  const port = (app.getHttpServer() as { port: number }).port;
  return { app, base: `http://127.0.0.1:${port}` };
}

const jobs = new BunJobs({
  namespace: "nest-remote-executor-drain",
  driver: new MemoryDriver(),
});
let queues = 0;
/** A queue and a remote worker of it calling `base`. */
function workerFor(base: string) {
  const name = `render-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      url: `${base}/executor`,
      secret: SECRET,
      health: { canaryIntervalMs: 0, readinessIntervalMs: 0 },
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** A job's stored record, once it reaches `state`. */
async function settled(
  queue: ReturnType<typeof jobs.queue>,
  id: string,
  state: string,
) {
  await waitFor(
    `job ${id} ${state}`,
    async () => (await queue.getJob(id))?.state === state,
  );
  return (await queue.getJob(id))!;
}

title("Draining a Nest remote executor");

const closers: (() => Promise<unknown>)[] = [];
try {
  step("1. host.readiness(), through the application's own route");
  const first = await boot(appModule());
  closers.push(() => first.app.close());
  const { worker, queue } = workerFor(first.base);
  closers.push(() => worker.close({ force: true }));
  const status = async () =>
    (await (await fetch(`${first.base}/status`)).json()) as {
      ready: boolean;
      reason?: string;
    };
  show("GET /status", await status());
  checkEqual("ready", (await status()).ready, true);
  const slow = await queue.add("render", { slow: true });
  // The canary before the first job holds the slot for a moment too: wait
  // for the job's own handler.
  await waitFor("the job to run", () => started === 1);
  checkEqual("busy while its one slot runs", (await status()).reason, "busy");

  step("2. host.drain(), through POST /maintenance");
  const maintenance = fetch(`${first.base}/maintenance`, { method: "POST" });
  await waitFor(
    "the drain",
    async () => (await status()).reason === "draining",
  );
  const readyz = await fetch(`${first.base}/executor/readyz`);
  checkEqual(
    "/executor/readyz answers 503 draining",
    [readyz.status, await readyz.json()],
    [503, { ready: false, reason: "draining" }],
  );
  const after = await queue.add("render", {});
  release();
  checkEqual(
    "the running job finished",
    (await settled(queue, slow.id, "completed")).returnValue,
    "rendered",
  );
  checkEqual(
    "POST /maintenance answered once it had",
    await (await maintenance).json(),
    { drained: true },
  );
  await Bun.sleep(300);
  const waiting = (await queue.getJob(after.id))!;
  show("the job added after", { state: waiting.state });
  check(
    "the job added after is not failed: it waits for another executor",
    waiting.state !== "failed" && waiting.state !== "completed",
    waiting.state,
  );
  checkEqual(
    "the worker counted no failure",
    worker.target.remote?.failures,
    0,
  );

  step("3. drainOnShutdown: app.close() drains before the server stops");
  const second = await boot(appModule({ drainOnShutdown: { graceMs: 5_000 } }));
  const other = workerFor(second.base);
  closers.push(() => other.worker.close({ force: true }));
  const running = await other.queue.add("render", { slow: true });
  await waitFor("the job to run", () => started === 2);
  let closedAt = 0;
  const closing = second.app.close().then(() => {
    closedAt = Date.now();
  });
  await Bun.sleep(200);
  check("app.close() is still waiting for the job", closedAt === 0);
  const releasedAt = Date.now();
  release();
  await closing;
  check("and returned only after the job ended", closedAt >= releasedAt);
  checkEqual(
    "the job completed",
    (await settled(other.queue, running.id, "completed")).returnValue,
    "rendered",
  );

  step("4. What drainOnShutdown refuses");
  const refused = await boot(appModule({ drainOnShutdown: { graceMs: -1 } }))
    .then(() => undefined)
    .catch((error: unknown) => error as Error);
  show("drainOnShutdown { graceMs: -1 }", refused?.message);
  checkEqual(
    "a ConfigError, before the application listens",
    refused?.message,
    "BunRemoteExecutorModule: drainOnShutdown must be true, false or { graceMs? }, with graceMs a whole number of ms from 0",
  );
} finally {
  release();
  for (const close of closers.reverse()) {
    await close();
  }
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
