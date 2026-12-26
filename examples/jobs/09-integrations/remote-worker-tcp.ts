/**
 * A remote worker and its executor over TCP, TLS and a Unix socket:
 * `serveTcp()` on the executor's side, a `tcp:`, `tcp+tls:` or `unix:` url
 * (or `tcpExecute()`) on the worker's.
 *
 * ```bash
 * bun 09-integrations/remote-worker-tcp.ts
 * ```
 *
 * The worker dials once and keeps the connection: every attempt, its
 * progress and its outcome travel on it as binary frames, each MAC'd and
 * numbered. `serveTcp(executor, options)` from `@bunnery/jobs/remote/serve`
 * takes:
 *
 * - `port`: defaults to the `PORT` environment variable, else 7443; `0` lets
 *   the system choose;
 * - `hostname`: defaults to `"0.0.0.0"`;
 * - `unix`: a socket path instead of a port;
 * - `tls`: `{ cert, key }` serves `tcp+tls://`; with `ca`, every worker must
 *   show a client certificate that CA signed;
 * - `healthPort`: `/healthz` and `/readyz` over HTTP, for a load balancer;
 * - `maxBufferedBytes` (4 MiB) and `maxFrameBytes` (16 MiB).
 *
 * Plain `tcp://` to an address that is not this machine's loopback is
 * sealed: every frame after the handshake is encrypted with AES-GCM under
 * keys both sides derive from the secret. Step 6 shows it on this machine's
 * LAN address, when it has one.
 *
 * The certificates are made with `openssl` in a temporary directory and
 * removed at the end; the TLS steps are skipped without `openssl`.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { tcpExecute } from "@bunnery/jobs/providers/tcp";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveTcp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("serveTcp: a remote executor over TCP, TLS and a Unix socket");

const secret = "example-secret-not-a-real-one-0123456789";
const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: {
    thumbnail: async (job) => {
      await job.updateProgress(50);
      return { size: (job.data as number) * 2 };
    },
  },
});

/** Every warn or error line the workers logged: a refused connection is one. */
const lines: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-tcp"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error" || event.level === "warn") {
      lines.push(`${event.message} ${JSON.stringify(event.fields ?? {})}`);
    }
  },
});

/** Everything to close at the end, last first. */
const closing: (() => unknown)[] = [];
let queues = 0;

/** A worker on a queue of its own, against `target`, and a job for it. */
async function tryOne(target: Partial<RemoteEndpointTarget>) {
  const queue = `thumbs-${++queues}`;
  const worker = jobs.remoteWorker(
    queue,
    {
      secret,
      transportRetry: { attempts: 2, maxDelay: 50 },
      ...target,
    },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  closing.push(() => worker.close({ force: true }));
  const job = await jobs.queue(queue).add("thumbnail", 21);
  return { queue, id: job.id };
}

/** Whether a job completes within `ms`. */
async function completes(queue: string, id: string, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if ((await jobs.queue(queue).getJob(id))?.state === "completed") {
      return true;
    }
    await Bun.sleep(20);
  }
  return false;
}

/** Waits for a worker's log line, then whether the job is still not done. */
async function refused(queue: string, id: string) {
  await waitFor("the worker's log line", () => lines.length > 0);
  return (await jobs.queue(queue).getJob(id))?.state !== "completed";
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

const dir = await mkdtemp(join(tmpdir(), "bunnery-remote-tcp-"));
try {
  step("1. Plain TCP on loopback, with the health port");
  const server = serveTcp(executor, {
    port: 0,
    hostname: "127.0.0.1",
    healthPort: 0,
  });
  closing.push(() => server.stop(true));
  show("url", server.url.href);
  const plain = await tryOne({ url: server.url.href });
  check(
    "a worker runs a job through it",
    await completes(plain.queue, plain.id),
  );
  const done = await jobs.queue(plain.queue).getJob(plain.id);
  checkEqual(
    "its result and progress came back on the session",
    [done?.returnValue, done?.progress],
    [{ size: 42 }, 50],
  );
  const health = await Promise.all(
    ["/healthz", "/readyz", "/elsewhere"].map(
      async (path) => (await fetch(new URL(path, server.health!.url))).status,
    ),
  );
  checkEqual(
    "/healthz and /readyz on the health port; 404 elsewhere",
    health,
    [200, 200, 404],
  );

  step("2. A Unix socket");
  const socketPath = join(dir, "executor.sock");
  const unix = serveTcp(executor, { unix: socketPath });
  closing.push(() => unix.stop(true));
  show("url", unix.url.href);
  const overUnix = await tryOne({ url: unix.url.href });
  check(
    "a worker runs a job over the socket",
    await completes(overUnix.queue, overUnix.id),
  );

  step("3. tcpExecute(): the same connection as a provider");
  const provider = tcpExecute({ url: server.url.href });
  show("describe", provider.describe?.());
  const viaProvider = await tryOne({ provider });
  check(
    "a worker with the provider runs a job",
    await completes(viaProvider.queue, viaProvider.id),
  );

  step("4. Options refused before anything listens or dials");
  await checkRejects(
    "unix with a port",
    () => serveTcp(executor, { unix: socketPath, port: 0 }),
    { name: "ConfigError", message: /give unix, or port and hostname/ },
  );
  await checkRejects(
    "a frame limit under 64 KiB",
    () => serveTcp(executor, { port: 0, maxFrameBytes: 1_000 }),
    { name: "ConfigError", message: /at least 65536/ },
  );
  await checkRejects(
    "a tcp url with a path",
    () =>
      jobs.remoteWorker("refused", {
        url: "tcp://executor.example.com:7443/jobs",
        secret,
      }),
    { name: "ConfigError" },
  );
  await checkRejects(
    "tls on a plain tcp url",
    () =>
      jobs.remoteWorker("refused", {
        url: "tcp://executor.example.com:7443",
        secret,
        tls: { ca: "pem" },
      }),
    { name: "ConfigError", message: /tls applies to a tcp\+tls: url/ },
  );

  // A private CA, and the executor's and a worker's certificates it signs.
  const file = (name: string) => join(dir, name);
  const ec = [
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
  ];
  const sign = (name: string, ext: string) => [
    "x509",
    "-req",
    "-in",
    file(`${name}.csr`),
    "-CA",
    file("ca.pem"),
    "-CAkey",
    file("ca.key"),
    "-CAcreateserial",
    "-days",
    "1",
    "-extfile",
    file(ext),
    "-out",
    file(`${name}.pem`),
  ];
  const request = (name: string, cn: string) => [
    "req",
    "-new",
    ...ec,
    "-subj",
    `/CN=${cn}`,
    "-keyout",
    file(`${name}.key`),
    "-out",
    file(`${name}.csr`),
  ];
  await writeFile(
    file("server.ext"),
    "subjectAltName=DNS:executor.test,IP:127.0.0.1\n",
  );
  await writeFile(file("client.ext"), "extendedKeyUsage=clientAuth\n");
  const made =
    openssl([
      "req",
      "-x509",
      ...ec,
      "-days",
      "1",
      "-subj",
      "/CN=Example CA",
      "-keyout",
      file("ca.key"),
      "-out",
      file("ca.pem"),
    ]) &&
    openssl(request("server", "executor.test")) &&
    openssl(sign("server", "server.ext")) &&
    openssl(request("client", "worker")) &&
    openssl(sign("client", "client.ext"));

  if (!made) {
    show("openssl is not available: the TLS steps are skipped");
  } else {
    const [ca, clientCert, clientKey] = await Promise.all(
      ["ca.pem", "client.pem", "client.key"].map((name) =>
        Bun.file(file(name)).text(),
      ),
    );

    step("5. tcp+tls: the private CA trusted, the name checked; mutual TLS");
    const tls = serveTcp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      tls: {
        cert: Bun.file(file("server.pem")),
        key: Bun.file(file("server.key")),
      },
    });
    closing.push(() => tls.stop(true));
    show("url", tls.url.href);
    const trusting = await tryOne({
      url: tls.url.href,
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "trusting the CA, for the certificate's name: the job completes",
      await completes(trusting.queue, trusting.id),
    );
    lines.length = 0;
    const untrusting = await tryOne({ url: tls.url.href });
    check(
      "without the CA: the job waits and the worker says why",
      await refused(untrusting.queue, untrusting.id),
      lines,
    );
    show("its log line", lines[0]);

    const mutual = serveTcp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      tls: {
        cert: Bun.file(file("server.pem")),
        key: Bun.file(file("server.key")),
        ca,
      },
    });
    closing.push(() => mutual.stop(true));
    const showing = await tryOne({
      url: mutual.url.href,
      tls: {
        ca,
        serverName: "executor.test",
        cert: clientCert,
        key: clientKey,
      },
    });
    check(
      "mutual TLS with the worker's certificate: the job completes",
      await completes(showing.queue, showing.id),
    );
    lines.length = 0;
    const bare = await tryOne({
      url: mutual.url.href,
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "without one: refused during the handshake",
      await refused(bare.queue, bare.id),
      lines,
    );
  }

  step("6. Plain TCP across a network is sealed");
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
  if (lan === undefined) {
    show("no LAN address on this machine: this step is skipped");
  } else {
    const sealed = serveTcp(executor, { port: 0, hostname: lan });
    closing.push(() => sealed.stop(true));
    const provider = tcpExecute({ url: sealed.url.href });
    checkEqual(`tcp://${lan} is sealed`, provider.describe?.().sealed, "yes");
    const across = await tryOne({ url: sealed.url.href });
    check(
      "a worker runs a job over the sealed session",
      await completes(across.queue, across.id),
    );
  }

  step("7. stop(): nothing listens after it");
  const stopping = serveTcp(executor, { port: 0, hostname: "127.0.0.1" });
  await stopping.stop();
  const after = await Bun.connect({
    hostname: "127.0.0.1",
    port: stopping.port!,
    socket: { data() {} },
  }).then(
    (socket) => {
      socket.end();
      return "answered";
    },
    () => "refused",
  );
  checkEqual("a connection after stop() is refused", after, "refused");
} finally {
  for (const close of closing.reverse()) {
    await close();
  }
  await jobs.purge();
  await jobs.close({ timeout: 1_000 });
  await rm(dir, { recursive: true, force: true });
}

summary();
process.exit(process.exitCode ?? 0);
