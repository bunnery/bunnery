/**
 * `BunJobsModule.registerRemoteWorker()` and `registerRemoteWorkerAsync()`: a worker whose
 * attempts run on a remote executor, registered in a Nest application, started at bootstrap,
 * injected with `@InjectWorker()`, closed at shutdown, and the refusals a queue with two
 * workers or a bad target meets at boot.
 *
 * `reflect-metadata` is imported last, as the other suites do.
 */
import type { INestApplicationContext, Type } from "@nestjs/common";
import type { WorkerRef } from "../lib/jobs/lifecycle";
import { ConfigError } from "@bunnery/common";
import { BunQueue, RemoteWorker } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { Inject, Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import {
  BunJobsModule,
  InjectWorker,
  Process,
  Processor,
  QueueToken,
} from "../lib/jobs/index";
import { runJob } from "../lib/jobs/testing/index";
import "reflect-metadata";

/** The executor's secret: at least 32 bytes. */
const SECRET = "test-secret-0123456789abcdefghij";

/** Applications to close after each test. */
const cleanups: (() => Promise<unknown> | unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** What the executor's handlers saw, by job name. */
const seen: string[] = [];

const executor = createRemoteExecutor({
  secret: SECRET,
  name: "nest-test-executor",
  handlers: {
    resize: async (job) => {
      seen.push(`resize:${JSON.stringify(job.data)}`);
      await job.log("resizing");
      return { width: (job.data as { width: number }).width };
    },
    broken: () => {
      throw new Error("the image store timed out");
    },
  },
});

let server: ReturnType<typeof Bun.serve>;
let url = "";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => executor(request),
  });
  url = `http://127.0.0.1:${server.port}/jobs`;
});

afterAll(async () => {
  await server.stop(true);
});

let counter = 0;

/** A namespace of its own per test, on the memory driver. */
function contextOptions() {
  counter += 1;
  return {
    namespace: `nest-remote-worker-${process.pid}-${counter}`,
    driver: { type: "memory" as const },
  };
}

/** A module class with the given metadata, by name, so messages can name it. */
function moduleNamed(name: string, metadata: Parameters<typeof Module>[0]) {
  const made = { [name]: class {} }[name]!;
  Module(metadata)(made);
  return made;
}

/** Boots an application context; a failure rejects rather than aborting. */
async function boot(module: Type<unknown>): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(module, {
    logger: false,
    abortOnError: false,
  });
  cleanups.push(() => app.close());
  return app;
}

/** The message of the `ConfigError` a failing boot gives. */
async function bootProblem(module: Type<unknown>): Promise<string> {
  let caught: unknown;
  try {
    const app = await NestFactory.createApplicationContext(module, {
      logger: false,
      abortOnError: false,
    });
    await app.close();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  return (caught as ConfigError).message;
}

describe("registerRemoteWorker", () => {
  it("runs each job on the executor, and @InjectWorker injects its handle", async () => {
    @Injectable()
    class Media {
      constructor(@InjectWorker("media") readonly ref: WorkerRef) {}
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
          concurrency: 3,
        }),
      ],
      providers: [Media],
    });
    const app = await boot(AppModule);

    const outcome = await runJob(app, "media", "resize", { width: 640 });
    expect(outcome.state).toBe("completed");
    expect(outcome.result).toEqual({ width: 640 });
    expect(outcome.logs).toContain("resizing");
    expect(seen).toContain('resize:{"width":640}');

    const { worker } = app.get(Media).ref;
    expect(worker).toBeInstanceOf(RemoteWorker);
    expect(worker.isRunning).toBe(true);
    expect(worker.concurrency).toBe(3);

    await app.close();
    cleanups.pop();
    expect(worker.isRunning).toBe(false);
  });

  it("a failing handler is the job's failure, under the worker's own retry rules", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
      ],
    });
    const app = await boot(AppModule);
    const outcome = await runJob(app, "media", "broken", {}, { attempts: 2 });
    expect(outcome.state).toBe("dead");
    expect(outcome.attempts).toBe(2);
    expect(outcome.error?.message).toContain("the image store timed out");
  });

  it("takes a @QueueToken class and a named context", async () => {
    @QueueToken("media", "billing")
    abstract class MediaQueue extends BunQueue {}

    @Injectable()
    class Media {
      constructor(@InjectWorker("media", "billing") readonly ref: WorkerRef) {}
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot({ ...contextOptions(), name: "billing" }),
        BunJobsModule.registerRemoteWorker({
          queue: MediaQueue,
          target: { url, secret: SECRET },
        }),
      ],
      providers: [Media],
    });
    const app = await boot(AppModule);
    const outcome = await runJob(
      app,
      "media",
      "resize",
      { width: 10 },
      { context: "billing" },
    );
    expect(outcome.result).toEqual({ width: 10 });
    expect(app.get(Media).ref.worker).toBeInstanceOf(RemoteWorker);
  });

  it("refuses a token class whose context disagrees, at the call", () => {
    @QueueToken("media", "billing")
    abstract class MediaQueue extends BunQueue {}
    expect(() =>
      BunJobsModule.registerRemoteWorker({
        queue: MediaQueue,
        context: "other",
        target: { url, secret: SECRET },
      }),
    ).toThrow(
      'BunJobsModule.registerRemoteWorker(): MediaQueue is @QueueToken("media", "billing"), but its registration says context "other"',
    );
  });

  it("one queue in two contexts is two workers, not a conflict", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.forRoot({ ...contextOptions(), name: "billing" }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          context: "billing",
          target: { url, secret: SECRET },
        }),
      ],
    });
    const app = await boot(AppModule);
    expect((await runJob(app, "media", "resize", { width: 1 })).result).toEqual(
      { width: 1 },
    );
    expect(
      (
        await runJob(
          app,
          "media",
          "resize",
          { width: 2 },
          { context: "billing" },
        )
      ).result,
    ).toEqual({ width: 2 });
  });
});

/** A configuration service, as an app's own `ConfigService` would be. */
@Injectable()
class Settings {
  get(key: "MEDIA_URL" | "MEDIA_SECRET"): string {
    return key === "MEDIA_URL" ? url : SECRET;
  }
}

@Module({ providers: [Settings], exports: [Settings] })
class SettingsModule {}

describe("registerRemoteWorkerAsync", () => {
  it("builds the target from injected providers", async () => {
    let calls = 0;
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorkerAsync({
          queue: "media",
          imports: [SettingsModule],
          inject: [Settings],
          useFactory: async (settings: Settings) => {
            calls += 1;
            await Bun.sleep(1);
            return {
              target: {
                url: settings.get("MEDIA_URL"),
                secret: settings.get("MEDIA_SECRET"),
              },
              concurrency: 2,
            };
          },
        }),
      ],
    });
    const app = await boot(AppModule);
    expect(calls).toBe(1);
    const outcome = await runJob(app, "media", "resize", { width: 5 });
    expect(outcome.result).toEqual({ width: 5 });
  });

  it("refuses a factory that answers with no options object", async () => {
    for (const made of [null, undefined, [], "x"]) {
      const AppModule = moduleNamed("AppModule", {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorkerAsync({
            queue: "media",
            useFactory: () => made as never,
          }),
        ],
      });
      const message = await bootProblem(AppModule);
      expect(message).toStartWith(
        'BunJobsModule.registerRemoteWorkerAsync(): the factory for queue "media" must return { target, ...options }, not ',
      );
    }
  });

  it("a secret the configuration lacks is @bunnery/jobs' refusal, at boot", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorkerAsync({
          queue: "media",
          useFactory: () => ({
            target: { url, secret: undefined as unknown as string },
          }),
        }),
      ],
    });
    const message = await bootProblem(AppModule);
    expect(message).toContain(
      'registerRemoteWorker on queue "media": target { kind: "endpoint" } needs a secret',
    );
  });
});

describe("the refusals at boot", () => {
  it("a remote worker beside a @Processor on its queue", async () => {
    @Processor("media")
    class MediaProcessor {
      @Process()
      handle() {
        return "local";
      }
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
      ],
      providers: [MediaProcessor],
    });
    expect(await bootProblem(AppModule)).toContain(
      `queue "media": registerRemoteWorker and a @Processor would each claim the other's jobs`,
    );
  });

  it("a remote worker beside a registerWorker file on its queue", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerWorker({
          queue: "media",
          processor: "./never-loaded.ts",
        }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
      ],
    });
    expect(await bootProblem(AppModule)).toContain(
      `queue "media": registerRemoteWorker and registerWorker would each claim the other's jobs`,
    );
  });

  it("two remote workers on one queue, sync or async", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
        BunJobsModule.registerRemoteWorkerAsync({
          queue: "media",
          useFactory: () => ({ target: { url, secret: SECRET } }),
        }),
      ],
    });
    expect(await bootProblem(AppModule)).toContain(
      `queue "media": two registerRemoteWorker() calls would each claim the other's jobs`,
    );
  });

  it("a target @bunnery/jobs refuses: no secret, a short one, no url or provider", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ url }, "needs a secret"],
      [{ url, secret: "short" }, "at least 32 bytes"],
      [{ secret: SECRET }, "url"],
    ];
    for (const [target, expected] of cases) {
      const AppModule = moduleNamed("AppModule", {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteWorker({
            queue: "media",
            target: target as never,
          }),
        ],
      });
      const message = await bootProblem(AppModule);
      expect(message).toContain('registerRemoteWorker on queue "media": ');
      expect(message).toContain(expected);
    }
  });

  it("a bare schema fails the boot rather than validating nothing", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
          schema: { "~standard": {} } as never,
        }),
      ],
    });
    expect(await bootProblem(AppModule)).toContain(
      'registerRemoteWorker on queue "media": schema is',
    );
  });

  it("the control: one remote worker, and a @Processor on another queue, boot", async () => {
    @Processor("local")
    class LocalProcessor {
      @Process()
      handle() {
        return "local";
      }
    }

    @Injectable()
    class Uses {
      constructor(@Inject(LocalProcessor) readonly local: LocalProcessor) {}
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: { url, secret: SECRET },
        }),
      ],
      providers: [LocalProcessor, Uses],
    });
    const app = await boot(AppModule);
    expect((await runJob(app, "local", "x", {})).result).toBe("local");
    expect((await runJob(app, "media", "resize", { width: 3 })).result).toEqual(
      { width: 3 },
    );
  });
});
