/**
 * `BunJobsLiveModule`: a Nest application watching another service's jobs
 * API over its live socket. The API here is served without Nest, as the
 * other service would serve it; the Nest side is an application context.
 */
import type {
  EventWire,
  JobsLive,
  JobsLivePosition,
} from "@bunnery/jobs/api/contract";
import type { INestApplicationContext, LoggerService } from "@nestjs/common";
import { BunHttpAdapter as CommonAdapter, noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { Controller, Injectable, Module, Scope } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import {
  BunJobsLiveModule,
  InjectJobsLive,
  OnJobsLiveEvent,
} from "../lib/jobs/index";
import { BUN_JOBS_LIVE } from "../lib/jobs/tokens";
import "reflect-metadata";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Waits until `check` is true. */
async function until(
  check: () => boolean,
  what = "the condition",
): Promise<void> {
  const end = performance.now() + 5000;
  while (!check()) {
    if (performance.now() > end) throw new Error(`waited too long for ${what}`);
    await Bun.sleep(5);
  }
}

/**
 * Waits until the server holds the failure subscription the decorated
 * methods made: a second hold of the same channel and filter shares it,
 * and its `ready` settles with it.
 */
async function held(app: INestApplicationContext): Promise<void> {
  const live = app.get<JobsLive>(BUN_JOBS_LIVE, { strict: false });
  const probe = live.subscribe([jobsLiveChannels.queue("emails")], {
    events: ["failed"],
  });
  await probe.ready;
  probe.unsubscribe();
}

/** A jobs API with its socket, served as another service would; every `emails` job fails. */
async function serveApi() {
  const jobs = new BunJobs({
    namespace: `nest-live-${Math.random().toString(36).slice(2, 8)}`,
    driver: new MemoryDriver(),
    publishEvents: true,
    logger: noopLogger,
  });
  const worker = jobs.worker(
    "emails",
    async () => {
      throw new Error("refused by the mail server");
    },
    { pollInterval: 10 },
  );
  const running = worker.run();
  /** The channels the server authorized, in order. */
  const authorized: string[] = [];
  const api = createJobsApi({
    jobs,
    basePath: "/admin/jobs",
    logger: noopLogger,
    authorize: (_req, context) => {
      if (context.action === "events.subscribe" && context.channel)
        authorized.push(context.channel);
      return true;
    },
  });
  const adapter = new CommonAdapter(0, { logger: noopLogger });
  api.websocket!.attach(adapter);
  adapter.use(api.basePath, api.router);
  const server = await adapter.listen(0);
  cleanups.push(async () => {
    await api.close();
    await adapter.close();
    await worker.close();
    await running;
    await jobs.close();
  });
  return {
    jobs,
    authorized,
    url: `ws://127.0.0.1:${server.port}/admin/jobs/ws`,
    /** Adds a job that fails at once. */
    fail: (id: string) =>
      jobs.queue("emails").add("send", {}, { jobId: id, attempts: 1 }),
    /** Waits until `count` jobs have failed for good. */
    failed: async (count: number) => {
      const end = performance.now() + 5000;
      // Out of attempts, a failed job is dead.
      while ((await jobs.queue("emails").count("dead")) < count) {
        if (performance.now() > end)
          throw new Error(`waited too long for ${count} failed jobs`);
        await Bun.sleep(5);
      }
    },
  };
}

/** A logger that keeps what it is told. */
function recordingLogger() {
  const lines: { level: string; message: string }[] = [];
  const keep = (level: string) => (message: unknown) => {
    lines.push({ level, message: String(message) });
  };
  const logger: LoggerService = {
    log: keep("log"),
    error: keep("error"),
    warn: keep("warn"),
    debug: keep("debug"),
    verbose: keep("verbose"),
  };
  return { logger, lines };
}

/** Starts an application context, closed at the end of the test. */
async function start(
  module: new () => unknown,
  logger: LoggerService | false = false,
): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(module, { logger });
  cleanups.push(() => app.close());
  return app;
}

describe("BunJobsLiveModule", () => {
  it("connects at bootstrap, after subscribing the decorated methods, and closes at shutdown", async () => {
    const api = await serveApi();
    const failed: string[] = [];
    let atConstruction: ReturnType<JobsLive["snapshot"]> | undefined;

    @Injectable()
    class Alerts {
      constructor(@InjectJobsLive() readonly live: JobsLive) {
        atConstruction = live.snapshot();
      }

      @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
      })
      failed(event: Extract<EventWire, { type: "failed" }>) {
        failed.push(`${event.id ?? ""}: ${event.payload.error.message}`);
      }
    }

    @Module({
      imports: [BunJobsLiveModule.forRoot({ url: api.url })],
      providers: [Alerts],
    })
    class AppModule {}

    const app = await start(AppModule);
    const live = app.get(Alerts).live;
    expect(atConstruction, "not connected while the app is built").toEqual(
      expect.objectContaining({ state: "closed", reason: null }),
    );
    await until(() => live.snapshot().state === "live", "live");
    await held(app);
    // The subscription went out with the first connection.
    expect(api.authorized).toEqual(["queue/emails"]);
    await api.fail("m1");
    await until(() => failed.length === 1, "the failure");
    expect(failed).toEqual(["m1: refused by the mail server"]);
    await app.close();
    expect(live.snapshot()).toMatchObject({
      state: "closed",
      reason: "closed",
    });
  });

  it("logs a method that throws or rejects, and the others and the socket go on", async () => {
    const api = await serveApi();
    const heard: string[] = [];

    @Injectable()
    class Handlers {
      @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
      })
      throws() {
        throw new Error("a bug in a handler");
      }

      @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
      })
      async rejects() {
        await Bun.sleep(1);
        throw new Error("an async bug");
      }

      @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
      })
      works(event: EventWire) {
        heard.push(event.id ?? "");
      }
    }

    @Module({
      imports: [BunJobsLiveModule.forRoot({ url: api.url })],
      providers: [Handlers],
    })
    class AppModule {}

    const { logger, lines } = recordingLogger();
    await held(await start(AppModule, logger));
    await api.fail("m1");
    await api.fail("m2");
    await until(() => heard.length === 2, "both events");
    await until(
      () => lines.filter((line) => line.level === "error").length === 4,
      "four errors",
    );
    const errors = lines
      .filter((line) => line.level === "error")
      .map((line) => line.message)
      .sort();
    expect(errors).toEqual([
      "Handlers.rejects failed on a failed event: an async bug",
      "Handlers.rejects failed on a failed event: an async bug",
      "Handlers.throws failed on a failed event: a bug in a handler",
      "Handlers.throws failed on a failed event: a bug in a handler",
    ]);
    expect(heard).toEqual(["m1", "m2"]);
  });

  it("builds its options in forRootAsync, and with global the client reaches every module", async () => {
    const api = await serveApi();
    const CONFIG = Symbol("config");

    @Module({
      providers: [{ provide: CONFIG, useValue: { url: api.url } }],
      exports: [CONFIG],
    })
    class ConfigModule {}

    @Injectable()
    class Elsewhere {
      constructor(@InjectJobsLive() readonly live: JobsLive) {}
    }

    @Module({ providers: [Elsewhere] })
    class FeatureModule {}

    @Module({
      imports: [
        BunJobsLiveModule.forRootAsync({
          global: true,
          imports: [ConfigModule],
          inject: [CONFIG],
          useFactory: (config: { url: string }) => ({ url: config.url }),
        }),
        FeatureModule,
      ],
    })
    class AppModule {}

    const app = await start(AppModule);
    const { live } = app.get(Elsewhere);
    await until(() => live.snapshot().state === "live", "live");
  });

  it("covers the decorated methods with resumeFrom: what came while the app was down arrives", async () => {
    const api = await serveApi();
    const failed: string[] = [];

    @Injectable()
    class Alerts {
      constructor(@InjectJobsLive() readonly live: JobsLive) {}

      @OnJobsLiveEvent([jobsLiveChannels.queue("emails")], {
        events: ["failed"],
      })
      failed(event: EventWire) {
        failed.push(event.id ?? "");
      }
    }

    /** One run of the app, from `resumeFrom`. */
    const run = async (resumeFrom: JobsLivePosition | undefined) => {
      @Module({
        imports: [BunJobsLiveModule.forRoot({ url: api.url, resumeFrom })],
        providers: [Alerts],
      })
      class AppModule {}
      return start(AppModule);
    };

    const first = await run(undefined);
    await held(first);
    await api.fail("m1");
    await until(() => failed.length === 1, "m1");
    const saved = first.get(Alerts).live.position();
    await first.close();

    await api.fail("m2");
    await api.fail("m3");
    await api.failed(3);
    const second = await run(saved);
    await until(() => failed.length === 3, "m2 and m3, replayed");
    expect(failed).toEqual(["m1", "m2", "m3"]);
    await second.close();
  });

  it("refuses at boot a decorated controller and a request-scoped provider", async () => {
    const api = await serveApi();

    @Controller()
    class Watching {
      @OnJobsLiveEvent([jobsLiveChannels.queues])
      heard() {}
    }

    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {
      @OnJobsLiveEvent([jobsLiveChannels.queues])
      heard() {}
    }

    @Module({
      imports: [BunJobsLiveModule.forRoot({ url: api.url })],
      controllers: [Watching],
      providers: [PerRequest],
    })
    class AppModule {}

    let error: unknown;
    try {
      await start(AppModule);
    } catch (caught) {
      error = caught;
    }
    expect(String(error)).toContain(
      "Watching.heard: @OnJobsLiveEvent() needs a provider, not a controller",
    );
    expect(String(error)).toContain(
      "PerRequest.heard: @OnJobsLiveEvent() needs a singleton provider; this one is request-scoped or transient",
    );
  });

  it("refuses channels that are not an array of names", () => {
    expect(() => OnJobsLiveEvent("queues" as never)).toThrow(
      "@OnJobsLiveEvent(): channels must be an array of channel names",
    );
  });
});
