/**
 * `@bunnery/nest/jobs`'s `BunJobsGatewayModule`: a worker gateway served by
 * a Nest application on `BunHttpAdapter`. Real executors dial the
 * application's own port; the module mounts, attaches, provides and closes
 * the gateway at the hooks its JSDoc names.
 *
 * `reflect-metadata` is imported last, as the other module suites do.
 */
import type { WorkerGateway } from "@bunnery/jobs/gateway";
import type { INestApplication } from "@nestjs/common";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import {
  BUN_JOBS_GATEWAY,
  BunJobsGatewayModule,
  InjectWorkerGateway,
} from "../lib/jobs/index";
import "reflect-metadata";

/** The gateway's key, and the executors': a placeholder of 32 bytes or more. */
const SECRET = "demo-token-not-a-real-secret-0123456789";

/** Applications, dialers and contexts to tear down after each test. */
const cleanups: (() => Promise<unknown> | unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** A jobs context over the memory driver, closed afterwards. */
function jobsContext(): BunJobs {
  const jobs = new BunJobs({
    namespace: `nest-gw-${Math.random().toString(36).slice(2, 8)}`,
    driver: new MemoryDriver(),
  });
  cleanups.push(() => jobs.close());
  return jobs;
}

/** A gateway serving the `reports` queue of `jobs`. */
function gatewayOf(jobs: BunJobs): WorkerGateway {
  return createWorkerGateway({
    jobs,
    keys: [{ kid: "test", secret: SECRET }],
    queues: {
      reports: {
        pollInterval: 5,
        maxBlock: 10,
        health: { canary: false, readinessIntervalMs: 0 },
      },
    },
  });
}

/** Starts a Nest app on `BunHttpAdapter` on an OS-assigned port; returns its origin. */
async function startApp(moduleClass: new () => unknown) {
  const adapter = new BunHttpAdapter(30000);
  const app: INestApplication = await NestFactory.create(moduleClass, adapter, {
    logger: false,
  });
  app.useWebSocketAdapter(adapter.webSocketAdapter);
  cleanups.push(() => app.close());
  await app.listen(0);
  return { app, adapter, origin: `127.0.0.1:${adapter.serverAddress.port}` };
}

/** An executor that runs `job`, dialling `url`; stopped after the test. */
function dialIn(url: string) {
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: "nest-executor",
    handlers: { job: (job) => `done ${String(job.data)}` },
  });
  const dialer = dialWebSocket(executor, { url });
  cleanups.push(() => dialer.stop(true));
  return dialer;
}

/** Waits until `check()` holds, or fails after `ms`. */
async function until(check: () => boolean | Promise<boolean>, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

describe("BunJobsGatewayModule.forRoot", () => {
  it("serves executors on the application's port, provides the gateway, and closes it on shutdown", async () => {
    const jobs = jobsContext();
    const gateway = gatewayOf(jobs);

    @Injectable()
    class Probe {
      constructor(@InjectWorkerGateway() readonly gateway: WorkerGateway) {}
    }

    @Module({
      imports: [BunJobsGatewayModule.forRoot({ gateway })],
      providers: [Probe],
    })
    class AppModule {}

    const { app, origin } = await startApp(AppModule);
    expect(app.get(Probe).gateway).toBe(gateway);
    expect(app.get<WorkerGateway>(BUN_JOBS_GATEWAY)).toBe(gateway);
    const health = await fetch(`http://${origin}/jobs-gateway/healthz`);
    expect(health.status).toBe(200);
    const dialer = dialIn(`ws://${origin}/jobs-gateway/queues/reports`);
    await until(() => dialer.connected);
    const job = await jobs.queue("reports").add("job", 7);
    await until(
      async () =>
        (await jobs.queue("reports").getJob(job.id))?.state === "completed",
    );
    expect((await jobs.queue("reports").getJob(job.id))?.returnValue).toBe(
      "done 7",
    );
    await app.close();
    expect(gateway.info.closed).toBe(true);
  });

  it("negative control: attachWebSocket false mounts the router and attaches nothing", async () => {
    const jobs = jobsContext();
    const gateway = gatewayOf(jobs);
    cleanups.push(() => gateway.close());

    @Module({
      imports: [
        BunJobsGatewayModule.forRoot({ gateway, attachWebSocket: false }),
      ],
    })
    class AppModule {}

    const { origin } = await startApp(AppModule);
    expect((await fetch(`http://${origin}/jobs-gateway/healthz`)).status).toBe(
      200,
    );
    const opened = await new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://${origin}/jobs-gateway/queues/reports`, [
        "bun-jobs.v1",
      ]);
      ws.addEventListener("open", () => {
        ws.close();
        resolve(true);
      });
      ws.addEventListener("close", () => resolve(false));
    });
    expect(opened).toBe(false);
  });
});

describe("BunJobsGatewayModule.forRootAsync", () => {
  it("builds the gateway in a factory, with injection", async () => {
    const jobs = jobsContext();

    @Injectable()
    class GatewayConfig {
      readonly jobs = jobs;
    }

    @Module({ providers: [GatewayConfig], exports: [GatewayConfig] })
    class ConfigModule {}

    @Module({
      imports: [
        BunJobsGatewayModule.forRootAsync({
          imports: [ConfigModule],
          inject: [GatewayConfig],
          useFactory: (config: GatewayConfig) => ({
            gateway: gatewayOf(config.jobs),
          }),
        }),
      ],
    })
    class AppModule {}

    const { app, origin } = await startApp(AppModule);
    const gateway = app.get<WorkerGateway>(BUN_JOBS_GATEWAY);
    expect(gateway.info.queues.reports?.path).toBe(
      "/jobs-gateway/queues/reports",
    );
    const dialer = dialIn(`ws://${origin}/jobs-gateway/queues/reports`);
    await until(() => dialer.connected);
    expect(gateway.info.queues.reports?.sockets).toBe(1);
    await app.close();
    expect(gateway.info.closed).toBe(true);
  });
});
