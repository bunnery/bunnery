/**
 * A remote worker in a Nest application, asserted:
 * `BunJobsModule.registerRemoteWorker()` and `registerRemoteWorkerAsync()`,
 * with a Nest remote executor on the other side over a real socket.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-worker.ts
 * ```
 *
 * A remote worker keeps the queue here and sends each attempt to an
 * executor elsewhere: a serverless function, a container service, another
 * Nest application with `BunRemoteExecutorModule`. It claims each job,
 * renews its lease for the whole call and records the outcome, while the
 * executor's `@RemoteHandler` runs the job. Registered with
 * `registerRemoteWorker({ queue, target, ...options })`, it starts at
 * bootstrap with the application's other workers and closes with them, and
 * `@InjectWorker(queue)` injects its handle.
 *
 * It checks:
 *
 * 1. `registerRemoteWorker`: a job added through the injected queue runs on
 *    the executor, its result and log written here; the injected handle is
 *    a `RemoteWorker`, running, with the worker options given beside
 *    `target`; `app.close()` closes it.
 * 2. `registerRemoteWorkerAsync`: the target built from an injected
 *    configuration service, so the secret comes from the environment.
 * 3. A compute provider as the target: `httpsExecute()` carries each
 *    request, with a header the platform's gateway wants.
 * 4. A failing handler: the job's failure, retried under the job's own
 *    `attempts`, then dead.
 * 5. What the boot refuses: a remote worker beside a `@Processor` or a
 *    `registerWorker` file on its queue, two remote workers on one queue, a
 *    secret missing from the configuration or shorter than 32 bytes, and an
 *    async factory that answers with nothing.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { BunQueue, Job } from "@bunnery/jobs";
import type { INestApplication, Type } from "@nestjs/common";
import type { WorkerRef } from "@bunnery/nest/jobs";
import process from "node:process";
import { RemoteWorker } from "@bunnery/jobs";
import { httpsExecute } from "@bunnery/jobs/providers/https";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  BunJobsModule,
  BunRemoteExecutorModule,
  InjectQueue,
  InjectWorker,
  Process,
  Processor,
  RemoteHandler,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/**
 * The key both sides sign with: at least 32 bytes. A real one comes from
 * each side's environment; `openssl rand -base64 48` makes one.
 */
const SECRET = "example-secret-not-a-real-one-0123456789";

// --- the executor: another Nest application ---------------------------------

/** The headers each request reached the executor with. */
const gatewayHeaders: string[] = [];

@Injectable()
class MediaHandlers {
  @RemoteHandler("resize")
  async resize(job: Job<{ width: number }>) {
    await job.log(`resizing to ${job.data.width}px on the executor`);
    return { width: job.data.width, bytes: job.data.width * 12 };
  }

  @RemoteHandler("broken")
  broken(): never {
    throw new Error("the image store timed out");
  }
}

@Module({
  imports: [
    BunRemoteExecutorModule.forRoot({ path: "/executor", secret: SECRET }),
  ],
  providers: [MediaHandlers],
})
class ExecutorModule {}

const executorApp = await NestFactory.create(
  ExecutorModule,
  new BunHttpAdapter(),
  { logger: false },
);
// What a platform's gateway would check: the header the provider adds.
executorApp.use(
  (
    req: { headers: Record<string, string | undefined> },
    _res: unknown,
    next: () => void,
  ) => {
    gatewayHeaders.push(req.headers["x-platform-token"] ?? "(none)");
    next();
  },
);
await executorApp.listen(0, "127.0.0.1");
const executorPort = (executorApp.getHttpServer() as { port: number }).port;
// http: to a loopback address only; anywhere else the target needs https:.
const executorUrl = `http://127.0.0.1:${executorPort}/executor`;

// --- the worker side: the application with the queue -------------------------

let namespaces = 0;
/** The context's options: a namespace of its own per application. */
function contextOptions() {
  return {
    namespace: `nest-remote-worker-${process.pid}-${++namespaces}`,
    driver: { type: "memory" as const },
  };
}

/** Adds jobs and shows the worker it is served by. */
@Injectable()
class MediaService {
  constructor(
    @InjectQueue("media") readonly queue: BunQueue,
    @InjectWorker("media") readonly worker: WorkerRef,
  ) {}

  async resize(width: number, attempts = 1) {
    return await this.queue.add("resize", { width }, { attempts });
  }
}

/** A module class with the given metadata. */
function moduleOf(metadata: Parameters<typeof Module>[0]): Type<unknown> {
  class AppModule {}
  Module(metadata)(AppModule);
  return AppModule;
}

/** Boots an application; a refusal throws rather than exits. */
async function boot(module: Type<unknown>): Promise<INestApplication> {
  const app = await NestFactory.create(module, new BunHttpAdapter(), {
    logger: false,
    abortOnError: false,
  });
  await app.init();
  return app;
}

/** A job's record once it settles. */
async function settled(queue: BunQueue, id: string) {
  await waitFor(`job ${id} settled`, async () =>
    ["completed", "dead"].includes((await queue.getJob(id))?.state ?? ""),
  );
  return (await queue.getJob(id))!;
}

title("A remote worker in a Nest application");

const closers: (() => Promise<unknown>)[] = [() => executorApp.close()];
try {
  step("1. registerRemoteWorker: the job runs on the executor");
  const first = await boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerQueue({ name: "media" }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url: executorUrl, secret: SECRET },
          // The worker's own options sit beside `target`.
          concurrency: 4,
          pollInterval: 10,
          maxBlock: 20,
        }),
      ],
      providers: [MediaService],
    }),
  );
  const media = first.get(MediaService);
  const job = await media.resize(640);
  const done = await settled(media.queue, job.id);
  show("result", done.returnValue);
  checkEqual("the executor's result is recorded here", done.returnValue, {
    width: 640,
    bytes: 7680,
  });
  const { logs } = await media.queue.getJobLogs(job.id);
  check(
    "the handler's log line is written here",
    logs.includes("resizing to 640px on the executor"),
  );
  const worker = media.worker.worker;
  check("@InjectWorker injects a RemoteWorker", worker instanceof RemoteWorker);
  check("it started at bootstrap", worker.isRunning);
  checkEqual("the options beside target reach it", worker.concurrency, 4);
  await first.close();
  check("app.close() closes it", !worker.isRunning);

  step("2. registerRemoteWorkerAsync: the secret from configuration");
  process.env.MEDIA_EXECUTOR_URL = executorUrl;
  process.env.MEDIA_EXECUTOR_SECRET = SECRET;

  /** What an application's `ConfigService` does: one place that reads the environment. */
  @Injectable()
  class ExecutorConfig {
    get(
      key: "MEDIA_EXECUTOR_URL" | "MEDIA_EXECUTOR_SECRET",
    ): string | undefined {
      return process.env[key];
    }
  }

  @Module({ providers: [ExecutorConfig], exports: [ExecutorConfig] })
  class ConfigModule {}

  const second = await boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerQueue({ name: "media" }),
        BunJobsModule.registerRemoteWorkerAsync({
          queue: "media",
          imports: [ConfigModule],
          inject: [ExecutorConfig],
          useFactory: (config: ExecutorConfig) => ({
            target: {
              url: config.get("MEDIA_EXECUTOR_URL")!,
              secret: config.get("MEDIA_EXECUTOR_SECRET")!,
            },
            pollInterval: 10,
            maxBlock: 20,
          }),
        }),
      ],
      providers: [MediaService],
    }),
  );
  closers.push(() => second.close());
  const fromConfig = second.get(MediaService);
  const configured = await fromConfig.resize(320);
  checkEqual(
    "the job runs through the target the factory built",
    (await settled(fromConfig.queue, configured.id)).returnValue,
    { width: 320, bytes: 3840 },
  );
  await second.close();
  closers.pop();

  step("3. A compute provider as the target");
  const third = await boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerQueue({ name: "media" }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: {
            provider: httpsExecute({
              url: executorUrl,
              headers: { "x-platform-token": "demo-token-not-a-real-secret" },
            }),
            secret: SECRET,
          },
          pollInterval: 10,
          maxBlock: 20,
        }),
      ],
      providers: [MediaService],
    }),
  );
  closers.push(() => third.close());
  const viaProvider = third.get(MediaService);
  gatewayHeaders.length = 0;
  const provided = await viaProvider.resize(100);
  checkEqual(
    "the job runs through the provider",
    (await settled(viaProvider.queue, provided.id)).returnValue,
    { width: 100, bytes: 1200 },
  );
  check(
    "each request carried the provider's header",
    gatewayHeaders.length > 0 &&
      gatewayHeaders.every((value) => value === "demo-token-not-a-real-secret"),
  );

  step("4. A failing handler: retried under the job's attempts, then dead");
  const broken = await viaProvider.queue.add("broken", {}, { attempts: 2 });
  const dead = await settled(viaProvider.queue, broken.id);
  checkEqual("the job ends dead", dead.state, "dead");
  checkEqual("after both attempts", dead.attemptsMade, 2);
  check(
    "the executor's error is the job's",
    dead.failedReason?.message.includes("the image store timed out") === true,
  );
  await third.close();
  closers.pop();

  step("5. What the boot refuses");
  @Processor("media")
  class LocalMedia {
    @Process()
    handle() {
      return "local";
    }
  }
  const refusals: [string, Parameters<typeof Module>[0], RegExp][] = [
    [
      "a remote worker beside a @Processor on its queue",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: { url: executorUrl, secret: SECRET },
          }),
        ],
        providers: [LocalMedia],
      },
      /queue "media": registerRemoteWorker and a @Processor would each claim the other's jobs/,
    ],
    [
      "a remote worker beside a registerWorker file on its queue",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerWorker({
            queue: "media",
            processor: "./15-jobs/helpers/resize-processor.ts",
          }),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: { url: executorUrl, secret: SECRET },
          }),
        ],
      },
      /queue "media": registerRemoteWorker and registerWorker would each claim the other's jobs/,
    ],
    [
      "two remote workers on one queue",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: { url: executorUrl, secret: SECRET },
          }),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: { url: executorUrl, secret: SECRET },
          }),
        ],
      },
      /queue "media": two registerRemoteWorker\(\) calls would each claim the other's jobs/,
    ],
    [
      "a secret the configuration lacks",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorkerAsync({
            queue: "media",
            useFactory: () => ({
              target: {
                url: executorUrl,
                secret: process.env.MEDIA_EXECUTOR_SECRET_UNSET!,
              },
            }),
          }),
        ],
      },
      /registerRemoteWorker on queue "media": target \{ kind: "endpoint" \} needs a secret/,
    ],
    [
      "a secret shorter than 32 bytes",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: { url: executorUrl, secret: "too-short" },
          }),
        ],
      },
      /every key of secret must be at least 32 bytes, as the executor requires/,
    ],
    [
      "an async factory that answers with nothing",
      {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorkerAsync({
            queue: "media",
            useFactory: () => undefined as never,
          }),
        ],
      },
      /the factory for queue "media" must return \{ target, \.\.\.options \}, not undefined/,
    ],
  ];
  for (const [label, metadata, message] of refusals) {
    await checkRejects(label, () => boot(moduleOf(metadata)), {
      name: "ConfigError",
      message,
    });
  }
} finally {
  for (const close of closers.reverse()) {
    await close();
  }
}

summary();
