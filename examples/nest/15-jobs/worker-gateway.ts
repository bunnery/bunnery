/**
 * `BunJobsGatewayModule`: the worker gateway in a Nest application, so
 * executors that dial in run its queues' jobs.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/worker-gateway.ts
 * ```
 *
 * It checks:
 *
 * - **`forRootAsync`** builds the gateway from `BunJobsModule`'s context
 *   (`inject: [BunJobs]`): the module mounts its routes and attaches the
 *   WebSocket route on start, an executor dials `<basePath>/queues/<queue>`,
 *   and the job runs;
 * - **`@InjectWorkerGateway()`** hands a controller the gateway, which reads
 *   `gateway.info`;
 * - **shutdown drains**: `app.close()` closes the gateway, the job in flight
 *   completes first, and `info.closed` is `true`;
 * - **`forRoot({ gateway })`** takes a gateway made outside Nest, and
 *   `/healthz` answers on the application's server;
 * - **`attachWebSocket: false`** leaves the WebSocket to the application: the
 *   negative control, where an executor's dial finds no route.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { WorkerGateway } from "@bunnery/jobs/gateway";
import type { RemoteDialer } from "@bunnery/jobs/remote/serve";
import type { INestApplication } from "@nestjs/common";
import process from "node:process";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  BUN_JOBS_GATEWAY,
  BunJobsGatewayModule,
  BunJobsModule,
  InjectWorkerGateway,
} from "@bunnery/nest/jobs";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

title("BunJobsGatewayModule: executors that dial in to a Nest app");

/** The gateway's key, shared with the executors: at least 32 bytes. */
const SECRET = "example-secret-not-a-real-one-0123456789";

/** Opened by the example to let a held job finish. */
let release: () => void = () => {};
let held = Promise.resolve();

/** The month a job's data names. */
function readMonth(data: unknown): string {
  return typeof data === "object" &&
    data !== null &&
    "month" in data &&
    typeof data.month === "string"
    ? data.month
    : "unknown";
}

/** Reads the gateway the module holds. */
@Controller("status")
class StatusController {
  constructor(@InjectWorkerGateway() private readonly gateway: WorkerGateway) {}

  /** What the gateway serves. */
  @Get()
  status() {
    return this.gateway.info;
  }
}

/** The jobs context the first application borrows. */
const context = new BunJobs({
  namespace: "worker-gateway-example",
  driver: new MemoryDriver(),
  logger: () => {},
});

@Module({
  imports: [
    // A borrowed context outlives the application, so the example can
    // read the drained job after app.close().
    BunJobsModule.forRoot({ jobs: context }),
    BunJobsGatewayModule.forRootAsync({
      inject: [BunJobs],
      useFactory: (jobs: BunJobs) => ({
        gateway: createWorkerGateway({
          jobs,
          keys: [{ kid: "2026-12", secret: SECRET }],
          queues: { reports: { pollInterval: 10, maxBlock: 20 } },
        }),
      }),
    }),
  ],
  controllers: [StatusController],
})
class AsyncAppModule {}

const dialers: RemoteDialer[] = [];
/** Dials `url` with an executor that renders reports. */
function dial(url: string, logged: string[] = []) {
  const executor = createRemoteExecutor({
    secret: SECRET,
    name: "reports-executor",
    onLog: (_level, message) => logged.push(message),
    handlers: {
      render: async (job) => {
        await held;
        return { month: readMonth(job.data) };
      },
    },
  });
  const dialer = dialWebSocket(executor, { url });
  dialers.push(dialer);
  return dialer;
}

/** Starts `module` on port 0, with only errors logged. */
async function start(
  module: Parameters<typeof NestFactory.create>[0],
): Promise<{
  app: INestApplication;
  origin: string;
}> {
  const app = await NestFactory.create(module, new BunHttpAdapter(), {
    logger: ["error"],
  });
  await app.listen(0, "127.0.0.1");
  return { app, origin: (await app.getUrl()).replace(/^http:\/\//, "") };
}

const apps: INestApplication[] = [];
try {
  step("1. forRootAsync: the gateway built from BunJobsModule's context");
  {
    const { app, origin } = await start(AsyncAppModule);
    apps.push(app);
    dial(`ws://${origin}/jobs-gateway/queues/reports`);
    const reports = app.get(BunJobs).queue("reports");
    const job = await reports.add("render", { month: "2026-12" });
    await waitFor(
      "the job completed",
      async () => (await reports.getJob(job.id))?.state === "completed",
      { timeout: 20_000 },
    );
    const done = await reports.getJob(job.id);
    show("its result", done?.returnValue);
    checkEqual("it ran on the executor", done?.returnValue, {
      month: "2026-12",
    });

    step("2. @InjectWorkerGateway() in a controller");
    const status = await fetch(`http://${origin}/status`);
    const info = await status.text();
    show(`GET /status → ${status.status}`, info);
    check(
      "the controller reads gateway.info",
      info.includes('"path":"/jobs-gateway/queues/reports"'),
      info,
    );

    step("3. app.close() drains the gateway");
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const second = await reports.add("render", { month: "2027-01" });
    await waitFor(
      "the job running",
      async () => (await reports.getJob(second.id))?.state === "active",
    );
    const gateway = app.get<WorkerGateway>(BUN_JOBS_GATEWAY);
    const closing = app.close();
    apps.pop();
    await Bun.sleep(50);
    release();
    await closing;
    checkEqual("the gateway is closed", gateway.info.closed, true);
    const drained = await reports.getJob(second.id);
    checkEqual(
      "the job in flight completed first",
      drained?.state,
      "completed",
    );
  }

  step("4. forRoot({ gateway }): one made outside Nest");
  {
    const jobs = new BunJobs({
      namespace: "worker-gateway-example-forroot",
      driver: new MemoryDriver(),
      logger: () => {},
    });
    const gateway = createWorkerGateway({
      jobs,
      basePath: "/executors",
      keys: [{ kid: "2026-12", secret: SECRET }],
      queues: { reports: {} },
    });
    @Module({ imports: [BunJobsGatewayModule.forRoot({ gateway })] })
    class GatewayAppModule {}
    const { app, origin } = await start(GatewayAppModule);
    apps.push(app);
    const health = await fetch(`http://${origin}/executors/healthz`);
    const body = await health.text();
    show(`GET /executors/healthz → ${health.status}`, body);
    checkEqual("served on the application's server", health.status, 200);
    await app.close();
    apps.pop();
    checkEqual("closed with the application", gateway.info.closed, true);
    await jobs.close();
  }

  step("5. attachWebSocket: false leaves the WebSocket to the application");
  {
    const jobs = new BunJobs({
      namespace: "worker-gateway-example-detached",
      driver: new MemoryDriver(),
      logger: () => {},
    });
    const gateway = createWorkerGateway({
      jobs,
      keys: [{ kid: "2026-12", secret: SECRET }],
      queues: { reports: {} },
    });
    @Module({
      imports: [
        BunJobsGatewayModule.forRoot({ gateway, attachWebSocket: false }),
      ],
    })
    class DetachedAppModule {}
    const { app, origin } = await start(DetachedAppModule);
    apps.push(app);
    const logged: string[] = [];
    dial(`ws://${origin}/jobs-gateway/queues/reports`, logged);
    await waitFor("the dial failed", () => logged.length > 0);
    show("the executor logs", logged[0]);
    checkEqual("no session was opened", gateway.info.queues.reports.sockets, 0);
    await app.close();
    apps.pop();
    await jobs.close();
  }
} finally {
  release();
  await Promise.all(dialers.map((dialer) => dialer.stop(true)));
  await Promise.all(apps.map((app) => app.close()));
  await context.close();
}

summary();
process.exit(process.exitCode ?? 0);
