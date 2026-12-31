/**
 * A remote worker whose requests go over HTTP/2 (or HTTP/3): the target's
 * `httpVersion`, and `serveHttp(executor, { http2: true })` (or
 * `{ http3: true }`) on the executor's side. Both are experimental, as Bun marks its HTTP/2 and
 * HTTP/3 clients and servers.
 *
 * ```bash
 * bun 09-integrations/remote-worker-http2.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/remote-worker-http2.ts
 * ```
 *
 * It checks:
 *
 * - `httpVersion: "2"` sends concurrent invokes over one connection: five
 *   jobs of 300 ms each, running together, all reach the executor from one
 *   client port; the same jobs over HTTP/1.1 open several;
 * - an `http-stream` answer streams over HTTP/2 to an executor that serves
 *   nothing else: progress arrives while the job runs;
 * - `serveHttp({ http2: true })` without `tls` answers h2c to a client that
 *   opens with HTTP/2 directly (an h2c front end, such as Cloud Run's), and
 *   HTTP/1.1 on the same port;
 * - each config it refuses: `"2"` on an `http:` url (Bun's `fetch` has no
 *   h2c), `httpVersion` with a `tcp` url, `binding: "sse"` or a provider, and
 *   a version it does not know;
 * - `serveHttp({ http2: true, http3: true, tls })` answers HTTP/1.1 and
 *   HTTP/2 on its TCP port and names its HTTP/3 port in `Alt-Svc`, and
 *   `http3` without `tls` is refused;
 * - `httpVersion: "3"` with the target's `tls` runs a job over HTTP/3 on Bun
 *   1.5.0 or later, and is refused with a `ConfigError` naming the version
 *   on an older Bun; without `tls` it is taken on any Bun.
 *
 * The certificate is made with `openssl` in a temporary directory and
 * removed at the end; the TLS steps are skipped without `openssl`.
 */
import { mkdtemp, rm } from "node:fs/promises";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { httpsExecute } from "@bunnery/jobs/providers/https";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("A remote worker over HTTP/2 and HTTP/3");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

/** Lets the streamed job of step 2 finish. */
let release: () => void = () => {};

const executor = createRemoteExecutor({
  secret,
  name: "media-executor",
  handlers: {
    slow: async () => {
      await Bun.sleep(300);
      return "ok";
    },
    resize: async (job) => {
      await job.updateProgress(50);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { width: 640 };
    },
    echo: async (job) => job.data,
  },
});

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-worker-http2"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const queue = jobs.queue("media");

const closing: (() => unknown)[] = [];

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

/** The error a call threw, or `undefined`. */
function thrown(call: () => unknown): Error | undefined {
  try {
    call();
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

/** A worker on its own, trusting the example's certificate. */
function workerOn(
  url: string,
  ca: string,
  extra: Partial<RemoteEndpointTarget>,
  concurrency = 1,
) {
  const worker = jobs.remoteWorker(
    "media",
    { url, secret, tls: { ca }, ...extra },
    { pollInterval: 10, maxBlock: 20, concurrency },
  );
  void worker.run();
  closing.push(() => worker.close({ force: true }));
  return worker;
}

/** A job's stored record, once it reaches `state`. */
async function settled(id: string, state: string) {
  await waitFor(`job ${id} ${state}`, async () => {
    return (await queue.getJob(id))?.state === state;
  });
  return (await queue.getJob(id))!;
}

const dir = await mkdtemp(join(tmpdir(), "bunnery-remote-http2-"));
try {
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
  const cert = made ? await Bun.file(join(dir, "cert.pem")).text() : "";
  const key = made ? await Bun.file(join(dir, "key.pem")).text() : "";

  if (made) {
    step("1. Five concurrent invokes share one HTTP/2 connection");
    /** The client port of every invoke the executor answered. */
    const ports: number[] = [];
    const served = serveHttp(
      (request) => {
        if (request.method === "POST") {
          ports.push(served.server.requestIP(request)?.port ?? -1);
        }
        return executor(request);
      },
      { port: 0, hostname: "127.0.0.1", tls: { cert, key }, http2: true },
    );
    closing.push(() => served.stop(true));
    const url = `https://127.0.0.1:${served.port}/`;

    for (const httpVersion of ["2", "1.1"] as const) {
      ports.length = 0;
      const worker = workerOn(url, cert, { binding: "http", httpVersion }, 5);
      const added = await queue.addBulk(
        [1, 2, 3, 4, 5].map((n) => ({ name: "slow", data: n })),
      );
      for (const one of added) {
        await settled(one.id, "completed");
      }
      await worker.close({ force: true });
      const connections = new Set(ports).size;
      show(`HTTP/${httpVersion}`, { invokes: ports.length, connections });
      check(
        httpVersion === "2"
          ? "over HTTP/2: every invoke on one connection"
          : "over HTTP/1.1 (the control): several connections",
        httpVersion === "2" ? connections === 1 : connections > 1,
      );
    }

    step("2. An http-stream answer streams over HTTP/2");
    // HTTP/1.1 off: whatever reaches this executor is HTTP/2.
    const only2 = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert, key },
      http2: true,
      http1: false,
      fetch(request, server) {
        server.timeout(request, 0);
        return executor(request);
      },
    });
    closing.push(() => only2.stop(true));
    const streaming = workerOn(`https://127.0.0.1:${only2.port}/`, cert, {
      binding: "http-stream",
      httpVersion: "2",
    });
    const resize = await queue.add("resize", {});
    await waitFor("progress while the job runs", async () => {
      return (await queue.getJob(resize.id))?.progress === 50;
    });
    checkEqual(
      "progress 50 arrived while the job was still active",
      (await queue.getJob(resize.id))?.state,
      "active",
    );
    checkEqual(
      "the record's binding",
      streaming.target.remote?.binding,
      "http-stream",
    );
    release();
    const resized = await settled(resize.id, "completed");
    checkEqual("its result", resized.returnValue, { width: 640 });
    await streaming.close({ force: true });

    step('3. httpVersion "3": HTTP/3, from serveHttp({ http3: true })');
    // TCP answers HTTP/1.1 and HTTP/2; UDP, on the same port number, HTTP/3.
    const quicServer = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert, key },
      http2: true,
      http3: true,
    });
    closing.push(() => quicServer.stop(true));
    const probe = await fetch(`https://127.0.0.1:${quicServer.port}/healthz`, {
      tls: { ca: cert },
    });
    show("alt-svc", probe.headers.get("alt-svc"));
    check(
      "the TCP port names its HTTP/3 port in Alt-Svc",
      probe.headers.get("alt-svc")?.includes(`h3=":${quicServer.port}"`) ===
        true,
    );
    const version = Bun.version.split(/[-+]/, 1)[0]!;
    if (Bun.semver.order(version, "1.5.0") >= 0) {
      const quic = workerOn(`https://127.0.0.1:${quicServer.port}/`, cert, {
        binding: "http",
        httpVersion: "3",
      });
      const echoed = await queue.add("echo", 3);
      const done = await settled(echoed.id, "completed");
      checkEqual("the job ran over HTTP/3", done.returnValue, 3);
      await quic.close({ force: true });
    } else {
      const old = thrown(() =>
        jobs.remoteWorker("media", {
          url: "https://media.internal/jobs",
          secret,
          httpVersion: "3",
          tls: { ca: cert },
        }),
      );
      show("refused", old?.message);
      check(
        `with tls, a ConfigError on Bun ${Bun.version}, naming 1.5.0`,
        old instanceof ConfigError &&
          old.message.includes("with tls needs Bun 1.5.0 or later"),
      );
    }
    // Without tls (the system's trust store, as for a publicly trusted
    // certificate), "3" is taken on any Bun.
    const plain = thrown(() => {
      const worker = jobs.remoteWorker("media", {
        url: "https://media.internal/jobs",
        secret,
        httpVersion: "3",
      });
      void worker.close({ force: true });
    });
    check('without tls, "3" is taken on this Bun', plain === undefined);
  } else {
    show("openssl is not available: the TLS steps are skipped");
  }

  step("4. h2c: HTTP/2 in clear, for a front end that speaks it");
  const h2c = serveHttp(executor, {
    port: 0,
    hostname: "127.0.0.1",
    http2: true,
  });
  closing.push(() => h2c.stop(true));
  const origin = `http://127.0.0.1:${h2c.port}`;
  const status = await new Promise<number | string>((resolve) => {
    const client = http2.connect(origin);
    client.on("error", (error) => resolve(error.message));
    const request = client.request({ ":path": "/healthz" });
    request.on("response", (headers) => {
      resolve(Number(headers[":status"]));
      client.close();
    });
    request.end();
  });
  checkEqual("a prior-knowledge HTTP/2 client is answered", status, 200);
  checkEqual(
    "and HTTP/1.1 on the same port",
    (await fetch(`${origin}/healthz`)).status,
    200,
  );

  const noTls = thrown(() =>
    serveHttp(executor, { port: 0, hostname: "127.0.0.1", http3: true }),
  );
  check(
    "serveHttp refuses http3 without tls",
    noTls instanceof ConfigError && noTls.message.includes("http3 needs tls"),
  );

  step("5. What httpVersion refuses");
  const refusals: [string, Partial<RemoteEndpointTarget>, RegExp][] = [
    [
      '"2" on an http: url',
      { url: `${origin}/`, httpVersion: "2" },
      /does not speak HTTP\/2 in clear \(h2c\)/,
    ],
    [
      "a tcp url",
      { url: "tcp+tls://media.internal:7443", httpVersion: "2" },
      /applies to the http and http-stream bindings/,
    ],
    [
      'binding "sse"',
      {
        url: "https://media.internal/jobs",
        binding: "sse",
        httpVersion: "2",
      },
      /binding "sse" holds sessions instead/,
    ],
    [
      "a provider",
      {
        provider: httpsExecute({ url: "https://media.internal/jobs" }),
        httpVersion: "2",
      },
      /not to a provider/,
    ],
    [
      "a version it does not know",
      {
        url: "https://media.internal/jobs",
        httpVersion: "2.0" as never,
      },
      /httpVersion must be "1.1", "2" or "3"/,
    ],
  ];
  for (const [label, target, message] of refusals) {
    const error = thrown(() =>
      jobs.remoteWorker("media", {
        secret,
        ...target,
      } as RemoteEndpointTarget),
    );
    check(
      `refused: ${label}`,
      error instanceof ConfigError && message.test(error.message),
    );
  }
} finally {
  for (const close of closing.reverse()) {
    await close();
  }
  await jobs.purge();
  await jobs.close();
  await rm(dir, { recursive: true, force: true });
}

summary();
process.exit(process.exitCode ?? 0);
