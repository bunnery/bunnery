/**
 * A remote worker in a Nest application over each binding but plain HTTP,
 * asserted: `BunJobsModule.registerRemoteWorker()` with a `tcp:` url,
 * `binding: "sse"`, `httpVersion: "2"` and, experimental, a `udp:` url and
 * a `udp:` listen.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/remote-worker-bindings.ts
 * ```
 *
 * The target is the same `RemoteEndpointTarget` a plain worker takes, so
 * every binding works in Nest as it does outside it; the executor is
 * wherever the work runs. Here:
 *
 * 1. `tcp://`: an executor on `serveTcp()`, one connection for every job.
 * 2. `binding: "sse"`: another Nest application with
 *    `BunRemoteExecutorModule`, which serves SSE sessions with nothing set;
 *    one session for every job.
 * 3. `httpVersion: "2"`: an executor that speaks HTTP/2 alone (an app
 *    serves both with `serveHttp(executor, { http2: true, tls })`), its
 *    certificate trusted through `tls.ca` (skipped without `openssl`).
 * 4. `udp://` (experimental): an executor on `serveUdp()`, its health on a
 *    TCP port of its own.
 * 5. `listen: "udp://…"` (experimental, binding `udp-reverse`): the worker
 *    listens, and an executor with no inbound path dials out to it with
 *    `dialUdp()`. Its `hello` must fit one 1,200-byte datagram.
 * 6. What the boot refuses: `httpVersion: "2"` on an `http:` url, a
 *    `keepaliveMs` over 25 s on a `udp:` url, and `listen.tls` on `udp:`.
 *
 * Each step checks the job's result and the binding the worker records.
 *
 * Decorators on parameters need the working directory's `tsconfig.json`
 * (oven-sh/bun#28605): run this from `examples/nest`.
 */
import type { BunQueue, Job, RemoteEndpointTarget } from "@bunnery/jobs";
import type { WorkerRef } from "@bunnery/nest/jobs";
import type { INestApplication, Type } from "@nestjs/common";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { RemoteWorker } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialUdp, serveTcp, serveUdp } from "@bunnery/jobs/remote/serve";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  BunJobsModule,
  BunRemoteExecutorModule,
  InjectQueue,
  InjectWorker,
  RemoteHandler,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import "reflect-metadata";

/**
 * The key both sides sign with: at least 32 bytes. A real one comes from
 * each side's environment; `openssl rand -base64 48` makes one.
 */
const SECRET = "example-secret-not-a-real-one-0123456789";

/**
 * An executor outside Nest: what `serveTcp`, `serveHttp` and `serveUdp`
 * serve, and what `dialUdp` dials out with.
 */
const executor = createRemoteExecutor({
  secret: SECRET,
  name: "media-executor",
  handlers: {
    resize: async (job) => {
      await job.updateProgress(50);
      return { width: (job.data as { width: number }).width };
    },
  },
});

// --- an executor in Nest, for the sse binding -------------------------------

@Injectable()
class MediaHandlers {
  @RemoteHandler("resize")
  resize(job: Job<{ width: number }>) {
    return { width: job.data.width };
  }
}

@Module({
  imports: [
    BunRemoteExecutorModule.forRoot({ path: "/executor", secret: SECRET }),
  ],
  providers: [MediaHandlers],
})
class ExecutorModule {}

// --- the worker side --------------------------------------------------------

let namespaces = 0;
/** The context's options: a namespace of its own per application. */
function contextOptions() {
  return {
    namespace: `nest-remote-bindings-${process.pid}-${++namespaces}`,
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

/** An application whose queue "media" has a remote worker on `target`. */
function workerApp(target: Partial<RemoteEndpointTarget>) {
  return boot(
    moduleOf({
      imports: [
        BunJobsModule.forRoot(contextOptions()),
        BunJobsModule.registerQueue({ name: "media" }),
        BunJobsModule.registerRemoteWorker({
          queue: "media",
          target: {
            secret: SECRET,
            health: { canary: false, readinessIntervalMs: 0 },
            ...target,
          } as RemoteEndpointTarget,
          pollInterval: 10,
          maxBlock: 20,
        }),
      ],
      providers: [MediaService],
    }),
  );
}

/** Runs one job through `app`'s remote worker: its result and the worker's binding. */
async function runOne(app: INestApplication, width: number) {
  const media = app.get(MediaService);
  const job = await media.queue.add("resize", { width });
  await waitFor(
    `job ${job.id} completed`,
    async () => (await media.queue.getJob(job.id))?.state === "completed",
    { timeout: 15_000 },
  );
  const worker = media.worker.worker as RemoteWorker;
  return {
    result: (await media.queue.getJob(job.id))!.returnValue,
    remote: worker.target.remote,
  };
}

/** A UDP port nothing holds now, for the worker to listen on. */
async function freeUdpPort(): Promise<number> {
  const probe = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
  const { port } = probe;
  probe.close();
  return port;
}

/** Runs openssl, true when it worked. */
function openssl(args: string[]): boolean {
  try {
    return (
      Bun.spawnSync(["openssl", ...args], { stderr: "ignore" }).exitCode === 0
    );
  } catch {
    return false;
  }
}

title("A remote worker in Nest over TCP, SSE, HTTP/2 and UDP");

const closers: (() => unknown)[] = [];
const dir = await mkdtemp(join(tmpdir(), "bunnery-nest-bindings-"));
closers.push(() => rm(dir, { recursive: true, force: true }));
try {
  step("1. A tcp: url: one connection for every job");
  {
    const server = serveTcp(executor, { port: 0, hostname: "127.0.0.1" });
    closers.push(() => server.stop(true));
    const app = await workerApp({ url: `tcp://127.0.0.1:${server.port}` });
    closers.push(() => app.close());
    const first = await runOne(app, 640);
    const second = await runOne(app, 320);
    checkEqual(
      "both jobs ran on the executor",
      [first.result, second.result],
      [{ width: 640 }, { width: 320 }],
    );
    checkEqual("the binding", second.remote?.binding, "tcp");
    checkEqual("one session", second.remote?.sessions?.open, 1);
  }

  step('2. binding: "sse", to an executor in Nest');
  {
    const executorApp = await NestFactory.create(
      ExecutorModule,
      new BunHttpAdapter(),
      { logger: false },
    );
    await executorApp.listen(0, "127.0.0.1");
    closers.push(() => executorApp.close());
    const port = (executorApp.getHttpServer() as { port: number }).port;
    // http: to a loopback address only; anywhere else the url is https:.
    const app = await workerApp({
      url: `http://127.0.0.1:${port}/executor`,
      binding: "sse",
    });
    closers.push(() => app.close());
    const first = await runOne(app, 800);
    const second = await runOne(app, 400);
    checkEqual(
      "both jobs ran on the Nest executor",
      [first.result, second.result],
      [{ width: 800 }, { width: 400 }],
    );
    checkEqual("the binding", second.remote?.binding, "sse");
    checkEqual("one session", second.remote?.sessions?.open, 1);
  }

  step('3. httpVersion: "2", the certificate trusted through tls.ca');
  const made = openssl([
    "req",
    "-x509",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=media.internal",
    "-addext",
    "subjectAltName=DNS:media.internal,IP:127.0.0.1",
    "-keyout",
    join(dir, "key.pem"),
    "-out",
    join(dir, "cert.pem"),
  ]);
  if (made) {
    const cert = await Bun.file(join(dir, "cert.pem")).text();
    const key = await Bun.file(join(dir, "key.pem")).text();
    // HTTP/1.1 off: whatever reaches this executor is HTTP/2. An app
    // serves both with `serveHttp(executor, { http2: true, tls })`.
    const served = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert, key },
      http2: true,
      http1: false,
      fetch: executor,
    });
    closers.push(() => served.stop(true));
    const app = await workerApp({
      url: `https://127.0.0.1:${served.port}/`,
      binding: "http",
      httpVersion: "2",
      tls: { ca: cert },
    });
    closers.push(() => app.close());
    const { result, remote } = await runOne(app, 1024);
    checkEqual("the job ran, on an executor that speaks only HTTP/2", result, {
      width: 1024,
    });
    checkEqual("the binding", remote?.binding, "http");
  } else {
    show("skipped: no openssl to make a certificate with");
  }

  step("4. A udp: url (experimental), health on its own TCP port");
  {
    const server = await serveUdp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      healthPort: 0,
    });
    closers.push(() => server.stop(true));
    const app = await workerApp({ url: `udp://127.0.0.1:${server.port}` });
    closers.push(() => app.close());
    const { result, remote } = await runOne(app, 1200);
    checkEqual("the job ran over datagrams", result, { width: 1200 });
    checkEqual("the binding", remote?.binding, "udp");
    const health = await fetch(`http://127.0.0.1:${server.healthPort}/healthz`);
    checkEqual("its /healthz answers 200", health.status, 200);
  }

  step("5. listen on udp: (experimental), the executor dialling in");
  {
    const url = `udp://127.0.0.1:${await freeUdpPort()}`;
    const app = await workerApp({
      listen: { url, executors: ["media-executor"] },
    });
    closers.push(() => app.close());
    const dialer = await dialUdp(executor, { url });
    closers.push(() => dialer.stop(true));
    const { result, remote } = await runOne(app, 800);
    checkEqual("the job ran on the executor that dialled in", result, {
      width: 800,
    });
    checkEqual("the binding", remote?.binding, "udp-reverse");
  }

  step("6. What the boot refuses");
  await checkRejects(
    'httpVersion: "2" on an http: url',
    () =>
      workerApp({
        url: "http://127.0.0.1:7443/executor",
        httpVersion: "2",
      }),
    { name: "ConfigError", message: /does not speak HTTP\/2 in clear \(h2c\)/ },
  );
  await checkRejects(
    "a udp: url with keepaliveMs over 25 s",
    () =>
      workerApp({
        url: "udp://127.0.0.1:7443",
        heartbeat: { keepaliveMs: 30_000 },
      }),
    {
      name: "ConfigError",
      message:
        /udp needs keepaliveMs ≤ 25000: NATs forget a UDP flow after 30 s/,
    },
  );
  await checkRejects(
    "listen.tls on a udp: address",
    () =>
      workerApp({
        listen: {
          url: "udp://127.0.0.1:7443",
          tls: { cert: "placeholder", key: "placeholder" },
        },
      }),
    {
      name: "ConfigError",
      message: /listen takes no tls on udp:: a udp session is sealed/,
    },
  );
} finally {
  for (const close of closers.reverse()) {
    await close();
  }
}

summary();
process.exit(process.exitCode ?? 0);
