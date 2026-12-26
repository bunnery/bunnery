/**
 * `BunJobsModule.registerRemoteRunner()` and `registerRemoteRunnerAsync()`: a runner whose
 * runs happen on a remote executor, registered in a Nest application, started at bootstrap,
 * injected with `@InjectRunner()`, heard by `@OnRunnerEvent`, stopped at shutdown, and the
 * refusals a bad factory, a bad target or a twice-registered id meets at boot.
 *
 * `reflect-metadata` is imported last, as the other suites do.
 */
import type { INestApplicationContext, Type } from "@nestjs/common";
import type { BunRunner, RunRecord } from "@bunnery/jobs";
import { RemoteRunner } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { BunJobsModule, InjectRunner, OnRunnerEvent } from "../lib/jobs/index";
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

const executor = createRemoteExecutor({
  secret: SECRET,
  name: "nest-test-reports",
  runs: {
    "nightly-report": async (ctx) => {
      await ctx.progress(100);
      return { day: (ctx.args as { day: string } | null)?.day ?? "today" };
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
    namespace: `nest-remote-runner-${process.pid}-${counter}`,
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
  // @bunnery/common's ConfigError from this module's own checks,
  // @bunnery/jobs' from the runner's.
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).name).toBe("ConfigError");
  return (caught as Error).message;
}

/** Triggers a run and waits for it to finish. */
async function runOnce(runner: BunRunner<any, any>, args?: unknown) {
  const outcome = await runner.trigger(
    args === undefined ? undefined : { args },
  );
  if (outcome.outcome !== "started") {
    throw new Error(`the run did not start: ${JSON.stringify(outcome)}`);
  }
  for (let i = 0; i < 400; i++) {
    const run = (await runner.history(5)).find(
      (entry) => entry.runId === outcome.runId,
    );
    if (run !== undefined && run.status !== "running") {
      return run;
    }
    await Bun.sleep(10);
  }
  throw new Error(`run ${outcome.runId} never finished`);
}

describe("registerRemoteRunner", () => {
  it("runs on the executor, @InjectRunner injects it and @OnRunnerEvent hears it", async () => {
    const finished: RunRecord[] = [];

    @Injectable()
    class Reports {
      constructor(@InjectRunner("nightly-report") readonly runner: BunRunner) {}

      @OnRunnerEvent("nightly-report", "finished")
      onFinished(record: RunRecord) {
        finished.push(record);
      }
    }

    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteRunner({
          id: "nightly-report",
          target: { url, secret: SECRET },
        }),
      ],
      providers: [Reports],
    });
    const app = await boot(AppModule);
    const { runner } = app.get(Reports);
    expect(runner).toBeInstanceOf(RemoteRunner);
    expect(runner.executionMode).toBe("remote");
    expect(runner.status).toBe("running");

    const run = await runOnce(runner, { day: "2026-12-25" });
    expect(run.status).toBe("success");
    expect(run.mode).toBe("remote");
    expect(run.result).toEqual({ day: "2026-12-25" });
    for (let i = 0; i < 100 && finished.length === 0; i++) {
      await Bun.sleep(10);
    }
    expect(finished.map((record) => record.runId)).toEqual([run.runId]);

    await app.close();
    cleanups.length = 0;
    expect(runner.status).toBe("stopped");
  });

  it("takes a named context", async () => {
    @Injectable()
    class Reports {
      constructor(
        @InjectRunner("nightly-report", "reports") readonly runner: BunRunner,
      ) {}
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot({ ...contextOptions(), name: "reports" }),
        BunJobsModule.registerRemoteRunner({
          id: "nightly-report",
          context: "reports",
          target: { url, secret: SECRET },
        }),
      ],
      providers: [Reports],
    });
    const app = await boot(AppModule);
    const run = await runOnce(app.get(Reports).runner);
    expect(run.result).toEqual({ day: "today" });
  });

  it("an id registered twice in one context is a ConfigError at boot", async () => {
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteRunner({
          id: "nightly-report",
          target: { url, secret: SECRET },
        }),
        BunJobsModule.registerRunner({
          id: "nightly-report",
          file: import.meta.path,
        }),
      ],
    });
    expect(await bootProblem(AppModule)).toContain(
      'A runner with id "nightly-report" is already registered',
    );
  });

  it("a target @bunnery/jobs refuses: no secret, a short one", async () => {
    for (const target of [{ url }, { url, secret: "short" }]) {
      const AppModule = moduleNamed("AppModule", {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunner({
            id: "nightly-report",
            target: target as never,
          }),
        ],
      });
      expect(await bootProblem(AppModule)).toContain("secret");
    }
  });
});

/** A configuration service stand-in. */
@Injectable()
class Settings {
  get(key: string): string {
    return { REPORTS_URL: url, REPORTS_SECRET: SECRET }[key] ?? "";
  }
}

@Module({ providers: [Settings], exports: [Settings] })
class SettingsModule {}

describe("registerRemoteRunnerAsync", () => {
  it("builds the target from injected providers", async () => {
    let calls = 0;
    @Injectable()
    class Reports {
      constructor(@InjectRunner("nightly-report") readonly runner: BunRunner) {}
    }
    const AppModule = moduleNamed("AppModule", {
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerRemoteRunnerAsync({
          id: "nightly-report",
          imports: [SettingsModule],
          inject: [Settings],
          useFactory: async (settings: Settings) => {
            calls += 1;
            await Bun.sleep(1);
            return {
              target: {
                url: settings.get("REPORTS_URL"),
                secret: settings.get("REPORTS_SECRET"),
              },
              timeout: 10_000,
            };
          },
        }),
      ],
      providers: [Reports],
    });
    const app = await boot(AppModule);
    expect(calls).toBe(1);
    const run = await runOnce(app.get(Reports).runner, { day: "monday" });
    expect(run.result).toEqual({ day: "monday" });
  });

  it("refuses a factory that answers with no options object", async () => {
    for (const made of [null, undefined, [], "x"]) {
      const AppModule = moduleNamed("AppModule", {
        imports: [
          BunJobsModule.forRoot(contextOptions()),
          BunJobsModule.registerRemoteRunnerAsync({
            id: "nightly-report",
            useFactory: () => made as never,
          }),
        ],
      });
      expect(await bootProblem(AppModule)).toStartWith(
        'BunJobsModule.registerRemoteRunnerAsync(): the factory for runner "nightly-report" must return { target, ...options }, not ',
      );
    }
  });

  it("refuses an empty id at the call", () => {
    expect(() =>
      BunJobsModule.registerRemoteRunner({
        id: "",
        target: { url, secret: SECRET },
      }),
    ).toThrow(
      "BunJobsModule.registerRemoteRunner(): id must be a non-empty string",
    );
  });
});
