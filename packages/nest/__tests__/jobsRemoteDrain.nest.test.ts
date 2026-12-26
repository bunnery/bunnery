/**
 * `BunRemoteExecutorHost.readiness()` and `drain()`, and the module's `drainOnShutdown`: a Nest
 * application drains its remote executor before the server stops.
 *
 * `reflect-metadata` is imported last, as the other suites do.
 */
import type { Type } from "@nestjs/common";
import { ConfigError } from "@bunnery/common";
import { signEnvelope } from "@bunnery/jobs/remote";
import { Controller, Get, Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import {
  BunRemoteExecutorHost,
  BunRemoteExecutorModule,
  RemoteHandler,
} from "../lib/jobs/index";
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

/** Opens the slow handler's gate. */
let release: () => void = () => {};
/** Settles when the slow handler starts. */
let started: Promise<void> = Promise.resolve();
let markStarted: () => void = () => {};

@Injectable()
class Handlers {
  @RemoteHandler("slow")
  async slow() {
    markStarted();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return "done";
  }

  @RemoteHandler("quick")
  quick() {
    return "quick";
  }
}

/** The application's own route over the injected host. */
@Controller()
class StatusController {
  constructor(private readonly host: BunRemoteExecutorHost) {}

  @Get("status")
  async status() {
    return await this.host.readiness();
  }
}

let counter = 0;

/** An invoke of one job. */
function invoke(name: string) {
  counter += 1;
  const now = Date.now();
  return {
    v: 1,
    op: "invoke",
    id: `inv_${counter}`,
    now,
    deadlineAt: now + 30_000,
    namespace: "ns",
    queue: "q",
    worker: { id: "worker-1", key: "svc.q" },
    jobs: [
      {
        id: `job_${counter}`,
        name,
        data: null,
        attempt: 1,
        idempotencyKey: `ns:q:job_${counter}:1`,
        fence: `token-${counter}:1000`,
        delivery: 1,
      },
    ],
  };
}

/** Posts a signed invoke and reads the one outcome. */
async function post(adapter: BunHttpAdapter, name: string) {
  const envelope = invoke(name);
  const body = JSON.stringify(envelope);
  const response = await adapter.fetch("/executor", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "bun-jobs-protocol": "1",
      "bun-jobs-id": envelope.id,
      "bun-jobs-signature": await signEnvelope(body, {
        direction: "request",
        secret: SECRET,
      }),
    },
  });
  const answer = (await response.json()) as {
    outcomes: {
      op: string;
      status?: string;
      code?: string;
      result?: unknown;
    }[];
  };
  return answer.outcomes[0]!;
}

/** The application's module, with these module options. */
function appModule(
  extra: Partial<Parameters<typeof BunRemoteExecutorModule.forRoot>[0]> = {},
): Type<unknown> {
  class AppModule {}
  Module({
    imports: [
      BunRemoteExecutorModule.forRoot({
        path: "/executor",
        secret: SECRET,
        ...extra,
      }),
    ],
    controllers: [StatusController],
    providers: [Handlers],
  })(AppModule);
  return AppModule;
}

/** Boots the application; closed after the test unless the test closes it. */
async function boot(module: Type<unknown>) {
  const adapter = new BunHttpAdapter();
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
  });
  let closed = false;
  cleanups.push(async () => {
    release();
    if (!closed) {
      await app.close();
    }
  });
  await app.init();
  return {
    app,
    adapter,
    host: app.get(BunRemoteExecutorHost),
    close: async () => {
      closed = true;
      await app.close();
    },
  };
}

/** Starts the slow job; its outcome settles once released. */
async function startSlow(adapter: BunHttpAdapter) {
  started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const outcome = post(adapter, "slow");
  await started;
  // Boxed: an async function returning the promise itself would wait for it.
  return { outcome };
}

describe("BunRemoteExecutorHost", () => {
  it("readiness() says what the executor says, and /readyz agrees", async () => {
    const { adapter, host } = await boot(appModule({ maxConcurrency: 1 }));
    expect(await host.readiness()).toEqual({
      ready: true,
      capacity: { inFlight: 0, max: 1 },
    });
    const { outcome: slow } = await startSlow(adapter);
    expect(await host.readiness()).toMatchObject({
      ready: false,
      reason: "busy",
    });
    const readyz = await adapter.fetch("/executor/readyz");
    expect(readyz.status).toBe(503);
    release();
    expect((await slow).status).toBe("completed");
  });

  it("drain(): what runs finishes, a new attempt is answered DRAINING, /readyz 503", async () => {
    const { adapter, host } = await boot(appModule());
    const { outcome: slow } = await startSlow(adapter);
    const drained = host.drain({ graceMs: 5_000 });
    const refused = await post(adapter, "quick");
    expect(refused).toMatchObject({ op: "rejected", code: "DRAINING" });
    const readyz = await adapter.fetch("/executor/readyz");
    expect([readyz.status, await readyz.json()]).toEqual([
      503,
      { ready: false, reason: "draining" },
    ]);
    release();
    expect(await slow).toMatchObject({ status: "completed", result: "done" });
    await drained;
    expect((await host.readiness()).reason).toBe("draining");
  });

  it("is injectable into the application's own providers", async () => {
    const { adapter } = await boot(appModule());
    const response = await adapter.fetch("/status");
    expect(await response.json()).toMatchObject({ ready: true });
  });

  it("refuses drain() and readiness() before the application has bootstrapped", async () => {
    const host = new BunRemoteExecutorHost(
      { path: "/executor", secret: SECRET },
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
    await expect(host.readiness()).rejects.toThrow(
      new ConfigError(
        "BunRemoteExecutorHost.readiness() needs the application to have bootstrapped: the executor is built then",
      ),
    );
    await expect(host.drain()).rejects.toThrow(
      "BunRemoteExecutorHost.drain() needs the application to have bootstrapped",
    );
  });
});

describe("drainOnShutdown", () => {
  it("drains before the server stops: app.close() waits for the running job", async () => {
    const { adapter, host, close } = await boot(
      appModule({ drainOnShutdown: { graceMs: 5_000 } }),
    );
    const { outcome: slow } = await startSlow(adapter);
    let closedAt = 0;
    const closing = close().then(() => {
      closedAt = Date.now();
    });
    await Bun.sleep(100);
    expect((await host.readiness()).reason).toBe("draining");
    expect(closedAt).toBe(0);
    const releasedAt = Date.now();
    release();
    expect(await slow).toMatchObject({ status: "completed", result: "done" });
    await closing;
    expect(closedAt).toBeGreaterThanOrEqual(releasedAt);
  });

  it("waits no longer than graceMs for a job that does not finish", async () => {
    const { adapter, close } = await boot(
      appModule({ drainOnShutdown: { graceMs: 200 } }),
    );
    await startSlow(adapter);
    const begun = Date.now();
    await close();
    // Well under the executor's default grace of 30 s.
    expect(Date.now() - begun).toBeLessThan(3_000);
  });

  it("true drains with the default grace", async () => {
    const { adapter, host, close } = await boot(
      appModule({ drainOnShutdown: true }),
    );
    const { outcome: slow } = await startSlow(adapter);
    const closing = close();
    await Bun.sleep(100);
    expect((await host.readiness()).reason).toBe("draining");
    release();
    await slow;
    await closing;
  });

  it("is off by default: app.close() does not drain", async () => {
    const { host, close } = await boot(appModule());
    const readiness = host.readiness.bind(host);
    await close();
    expect((await readiness()).ready).toBe(true);
  });

  it("refuses anything but true, false or { graceMs }", async () => {
    for (const value of [{ graceMs: -1 }, { grace: 1 }, "yes", 1.5]) {
      const error = await boot(appModule({ drainOnShutdown: value as never }))
        .then(() => undefined)
        .catch((caught: unknown) => caught);
      expect(error, JSON.stringify(value)).toBeInstanceOf(ConfigError);
      expect((error as Error).message).toBe(
        "BunRemoteExecutorModule: drainOnShutdown must be true, false or { graceMs? }, with graceMs a whole number of ms from 0",
      );
    }
  });
});
