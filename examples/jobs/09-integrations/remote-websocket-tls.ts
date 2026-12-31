/**
 * `wss:` between a remote worker and `serveWebSocket()`: a private CA, the
 * certificate's name checked, mutual TLS, and the `maxBufferedBytes` bounds.
 *
 * ```bash
 * bun 09-integrations/remote-websocket-tls.ts
 * EXAMPLE_DRIVER=postgres EXAMPLE_POSTGRES_URL=postgres://… bun 09-integrations/remote-websocket-tls.ts
 * ```
 *
 * The points that are easy to get wrong:
 *
 * - **`tls` on the executor's side serves `wss:`**, and with `ca` it asks
 *   every worker for a certificate that CA signed (mutual TLS).
 * - **The worker's `tls` goes on the target**, beside its `wss:` url:
 *   `ca` for a private CA, `serverName` for the name the certificate was
 *   issued to when the url names an address, and `cert` and `key` for its own
 *   certificate. The same target `tls` reaches `wsExecute()`'s sockets.
 *   Bun's WebSocket client checks `serverName` from Bun 1.4.4; on an older
 *   Bun the url's own host is checked instead, so that check is skipped
 *   there.
 * - **A worker that cannot verify the executor never sends a job**: the job
 *   waits, and the worker's log says why.
 * - **`maxBufferedBytes` is bounded on both sides**: from 16 KiB to 256 MiB
 *   for `wsExecute()` and `serveWebSocket()`, refused before anything opens.
 *
 * The certificates are made with `openssl` in a temporary directory and
 * removed at the end; without `openssl` the TLS steps are skipped, and the
 * bounds still run.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { wsExecute } from "@bunnery/jobs/providers/ws";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("wss: between a remote worker and serveWebSocket");

// Both ends hold the same key, at least 32 bytes: `openssl rand -base64 48`.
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
  namespace: exampleNamespace("remote-websocket-tls"),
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
    } as RemoteEndpointTarget,
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  closing.push(() => worker.close({ force: true }));
  const job = await jobs.queue(queue).add("thumbnail", 21);
  return { queue, id: job.id, worker };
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

/**
 * Waits for the worker's log line, then answers whether the job is still not
 * done, and closes the worker, so the next refusal's line is the next
 * worker's own.
 */
async function refused(attempt: Awaited<ReturnType<typeof tryOne>>) {
  lines.length = 0;
  await waitFor("the worker's log line", () => lines.length > 0);
  const waiting =
    (await jobs.queue(attempt.queue).getJob(attempt.id))?.state !== "completed";
  await attempt.worker.close({ force: true });
  return waiting;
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

const dir = await mkdtemp(join(tmpdir(), "bunnery-remote-wss-"));
try {
  // A private CA, and the executor's and a worker's certificates it signs.
  const file = (name: string) => join(dir, name);
  const ec = [
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-nodes",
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
    const serverTls = {
      cert: Bun.file(file("server.pem")),
      key: Bun.file(file("server.key")),
    };

    step("1. wss: the private CA trusted, the certificate's name checked");
    const server = serveWebSocket(executor, {
      port: 0,
      hostname: "127.0.0.1",
      path: "/jobs",
      tls: serverTls,
    });
    closing.push(() => server.stop(true));
    const url = `wss://127.0.0.1:${server.port}/jobs`;
    show("url", url);
    const trusting = await tryOne({
      url,
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "trusting the CA, for the certificate's name: the job completes",
      await completes(trusting.queue, trusting.id),
    );
    const viaProvider = await tryOne({
      provider: wsExecute({ url }),
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "the same target tls through wsExecute(): the job completes",
      await completes(viaProvider.queue, viaProvider.id),
    );
    const untrusting = await tryOne({ url });
    check(
      "without the CA: the job waits and the worker says why",
      await refused(untrusting),
      lines,
    );
    show("its log line", lines[0]);
    check(
      "the line says the TLS handshake failed",
      lines[0]?.includes("TLS handshake failed") === true,
      lines[0],
    );
    // Bun's WebSocket client checks `serverName` from Bun 1.4.4; before
    // it, the name checked is the url's (here 127.0.0.1, which the
    // certificate covers), so a wrong serverName goes unnoticed.
    if (Bun.semver.order(Bun.version, "1.4.4") < 0) {
      show(
        `skipped on Bun ${Bun.version}`,
        "its WebSocket client does not check serverName before 1.4.4",
      );
    } else {
      const misnamed = await tryOne({
        url,
        tls: { ca, serverName: "elsewhere.test" },
      });
      check(
        "the CA trusted, but a name the certificate is not for: refused too",
        await refused(misnamed),
        lines,
      );
      check(
        "the line says the name does not match",
        lines[0]?.includes("Hostname/IP does not match certificate") === true,
        lines[0],
      );
    }

    step("2. Mutual TLS: serveWebSocket's tls with a ca");
    const mutual = serveWebSocket(executor, {
      port: 0,
      hostname: "127.0.0.1",
      path: "/jobs",
      tls: { ...serverTls, ca },
    });
    closing.push(() => mutual.stop(true));
    const mutualUrl = `wss://127.0.0.1:${mutual.port}/jobs`;
    const showing = await tryOne({
      url: mutualUrl,
      tls: {
        ca,
        serverName: "executor.test",
        cert: clientCert,
        key: clientKey,
      },
    });
    check(
      "with the worker's certificate: the job completes",
      await completes(showing.queue, showing.id),
    );
    const bare = await tryOne({
      url: mutualUrl,
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "without one: refused during the handshake",
      await refused(bare),
      lines,
    );
    show("its log line", lines[0]);
  }

  step("3. maxBufferedBytes: from 16 KiB to 256 MiB, on both sides");
  await checkRejects(
    "wsExecute() with 1 KiB",
    async () =>
      wsExecute({ url: "ws://127.0.0.1:1/jobs", maxBufferedBytes: 1_024 })
        .ready,
    {
      message:
        /maxBufferedBytes must be a whole number from 16384 to 268435456, not 1024/,
    },
  );
  await checkRejects(
    "serveWebSocket() with 512 MiB",
    async () =>
      serveWebSocket(executor, {
        port: 0,
        hostname: "127.0.0.1",
        maxBufferedBytes: 536_870_912,
      }),
    {
      name: "ConfigError",
      message:
        /^serveWebSocket\(\): maxBufferedBytes must be a whole number from 16384 to 268435456, not 536870912/,
    },
  );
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
