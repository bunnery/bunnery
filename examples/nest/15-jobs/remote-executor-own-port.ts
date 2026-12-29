/**
 * A Nest remote executor on a port of its own, asserted:
 * `BunRemoteExecutorModule.forRoot()` without `path` mounts nothing, and
 * `BunRemoteExecutorHost.executor()` hands the executor it built from the
 * `@RemoteHandler` methods to `serveHttp()` from `@bunnery/jobs/remote/serve`.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-executor-own-port.ts
 * ```
 *
 * The use case: an app serves its public API on the Nest adapter and its job
 * executor on an internal port, which workers reach over a private network
 * (with TLS or mutual TLS of its own: `serveHttp()`'s `tls`, left out here),
 * and the public listener never answers the protocol. It checks:
 *
 * - On an HTTP application, a @bunnery/jobs remote worker calling the internal
 *   port runs a job through the handler, with Nest's DI; the public port
 *   answers its own routes and 404 for the executor's.
 * - A worker-only process needs no HTTP adapter at all: the same module on
 *   `NestFactory.createApplicationContext()`.
 * - `executor()` before the application has bootstrapped is a `ConfigError`.
 * - `drainOnShutdown` drains the executor served on its own port:
 *   `app.close()`, and its `/readyz` answers 503 `draining`.
 * - A `path` with no HTTP adapter is still refused at boot.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { BunRemoteExecutorModuleOptions } from "@bunnery/nest/jobs";
import type { Type } from "@nestjs/common";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  BunRemoteExecutorHost,
  BunRemoteExecutorModule,
  JobData,
  RemoteHandler,
} from "@bunnery/nest/jobs";
import { Controller, Get, Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/** The executor's secret, shared with the worker: at least 32 bytes. */
const SECRET = "example-secret-0123456789abcdefghij";

/** A provider the handler depends on: Nest's DI reaches it. */
@Injectable()
class Thumbnails {
  name(file: string) {
    return `thumb-${file}`;
  }
}

@Injectable()
class Handlers {
  constructor(private readonly thumbnails: Thumbnails) {}

  @RemoteHandler("thumbnail")
  thumbnail(@JobData("file") file: string) {
    return this.thumbnails.name(file);
  }
}

/** The public API, on the Nest adapter. */
@Controller("orders")
class OrdersController {
  @Get()
  list() {
    return [{ id: 1 }];
  }
}

/** The application module, with these executor options and no `path` by default. */
function appModule(
  options: Partial<BunRemoteExecutorModuleOptions> = {},
): Type<unknown> {
  class AppModule {}
  Module({
    imports: [BunRemoteExecutorModule.forRoot({ secret: SECRET, ...options })],
    controllers: [OrdersController],
    providers: [Thumbnails, Handlers],
  })(AppModule);
  return AppModule;
}

/** Serves `host`'s executor on an internal port of its own. */
function internal(host: BunRemoteExecutorHost) {
  return serveHttp(host.executor(), {
    port: 0,
    hostname: "127.0.0.1",
    path: "/bun-jobs",
  });
}

const jobs = new BunJobs({
  namespace: "nest-remote-executor-own-port",
  driver: new MemoryDriver(),
});
let queues = 0;
/** A queue and a remote worker of it calling `url`. */
function workerFor(url: URL) {
  const name = `media-${++queues}`;
  const worker = jobs.remoteWorker(
    name,
    {
      url: url.href,
      secret: SECRET,
      health: { canaryIntervalMs: 0, readinessIntervalMs: 0 },
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  return { worker, queue: jobs.queue(name) };
}

/** A job's stored record, once it is completed. */
async function completed(queue: ReturnType<typeof jobs.queue>, id: string) {
  await waitFor(
    `job ${id} completed`,
    async () => (await queue.getJob(id))?.state === "completed",
  );
  return (await queue.getJob(id))!;
}

title("A Nest remote executor on a port of its own");

const closers: (() => Promise<unknown>)[] = [];
try {
  step("1. An HTTP application: the API on the adapter, the executor apart");
  const app = await NestFactory.create(appModule(), new BunHttpAdapter(), {
    logger: false,
  });
  closers.push(() => app.close());
  await app.listen(0, "127.0.0.1");
  const publicPort = (app.getHttpServer() as { port: number }).port;
  const publicBase = `http://127.0.0.1:${publicPort}`;
  const server = internal(app.get(BunRemoteExecutorHost));
  closers.push(() => server.stop(true));
  show("internal executor", server.url.href);
  const { worker, queue } = workerFor(server.url);
  closers.push(() => worker.close({ force: true }));
  const job = await queue.add("thumbnail", { file: "cat.png" });
  checkEqual(
    "the worker's job ran through the handler and its provider",
    (await completed(queue, job.id)).returnValue,
    "thumb-cat.png",
  );
  const orders = await fetch(`${publicBase}/orders`);
  checkEqual("the public port answers its API", orders.status, 200);
  for (const path of ["/bun-jobs", "/bun-jobs/readyz", "/executor"]) {
    const answer = await fetch(`${publicBase}${path}`, { method: "POST" });
    checkEqual(`the public port answers ${path} 404`, answer.status, 404);
  }
  const readyz = await fetch(new URL("/bun-jobs/readyz", server.url));
  checkEqual("the internal port's /readyz answers", readyz.status, 200);

  step("2. A worker-only process: an application context, no HTTP adapter");
  const context = await NestFactory.createApplicationContext(appModule(), {
    logger: false,
  });
  closers.push(() => context.close());
  const own = internal(context.get(BunRemoteExecutorHost));
  closers.push(() => own.stop(true));
  const second = workerFor(own.url);
  closers.push(() => second.worker.close({ force: true }));
  const other = await second.queue.add("thumbnail", { file: "dog.png" });
  checkEqual(
    "the job ran on the context's executor",
    (await completed(second.queue, other.id)).returnValue,
    "thumb-dog.png",
  );

  step("3. executor() before bootstrap");
  const early = await NestFactory.create(appModule(), new BunHttpAdapter(), {
    logger: false,
  });
  closers.push(() => early.close());
  const thrown = await checkRejects(
    "executor() before app.init() throws",
    () => early.get(BunRemoteExecutorHost).executor(),
    { name: "ConfigError" },
  );
  show("thrown", thrown?.message);
  check(
    "it says the executor is built at bootstrap",
    thrown?.message.includes("needs the application to have bootstrapped") ===
      true,
  );

  step("4. drainOnShutdown drains the executor on its own port");
  const draining = await NestFactory.createApplicationContext(
    appModule({ drainOnShutdown: { graceMs: 1_000 } }),
    { logger: false },
  );
  const host = draining.get(BunRemoteExecutorHost);
  const drained = internal(host);
  closers.push(() => drained.stop(true));
  await draining.close();
  const after = await fetch(new URL("/bun-jobs/readyz", drained.url));
  checkEqual(
    "/readyz answers 503 draining after app.close()",
    [after.status, await after.json()],
    [503, { ready: false, reason: "draining" }],
  );

  step("5. A path with no HTTP adapter is refused at boot");
  const refused = await checkRejects(
    "createApplicationContext with a path throws",
    () =>
      NestFactory.createApplicationContext(appModule({ path: "/executor" }), {
        logger: false,
        abortOnError: false,
      }),
    { name: "ConfigError" },
  );
  show("thrown", refused?.message);
  check(
    "it names leaving path out",
    refused?.message.includes("leave path out") === true,
  );
} finally {
  for (const close of closers.reverse()) {
    await close();
  }
  await jobs.close();
}

summary();
