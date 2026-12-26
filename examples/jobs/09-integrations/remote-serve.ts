/**
 * Serving a remote executor with `serveHttp()`, over HTTP and HTTPS, and a
 * remote worker trusting a private CA and showing a client certificate.
 *
 * ```bash
 * bun 09-integrations/remote-serve.ts
 * ```
 *
 * `serveHttp(executor, options)` from `@bunnery/jobs/remote/serve` puts
 * `createRemoteExecutor()` on `Bun.serve`, with what a long job and a
 * streamed answer need: Bun's idle timer is turned off for every request
 * the executor answers. Its options:
 *
 * - `port`: defaults to the `PORT` environment variable, else 8080; `0` lets
 *   the system choose;
 * - `hostname`: defaults to `"0.0.0.0"`;
 * - `path`: where the executor is mounted (default `"/"`); `/healthz` and
 *   `/readyz` also answer at the root, for a platform's health checks;
 * - `tls`: `{ cert, key }` serves HTTPS; with `ca`, every worker must show a
 *   client certificate that CA signed (mutual TLS).
 *
 * The worker's side is the target's `tls`: `ca` to trust a private CA,
 * `serverName` for the name the certificate is checked against, and `cert`
 * with `key` for a client certificate.
 *
 * The certificates are made with `openssl` in a temporary directory and
 * removed at the end; the example skips the HTTPS steps without `openssl`.
 */
import type { RemoteEndpointTarget } from "@bunnery/jobs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("serveHttp: a remote executor as a server");

const secret = "example-secret-not-a-real-one-0123456789";
const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: { thumbnail: async (job) => ({ size: (job.data as number) * 2 }) },
});

/** Every error line the workers logged: a refused connection is one. */
const errors: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("remote-serve"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "error") {
      errors.push(event.message);
    }
  },
});

/** Everything to close at the end, last first. */
const closing: (() => unknown)[] = [];
let queues = 0;

/** A worker on a queue of its own, against `url`, and a job for it. */
async function tryOne(url: string, extra: Partial<RemoteEndpointTarget> = {}) {
  const queue = `thumbs-${++queues}`;
  const worker = jobs.remoteWorker(
    queue,
    { url, secret, transportRetry: { attempts: 2, maxDelay: 50 }, ...extra },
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

/** Waits for the worker's error line, then whether the job is still not done. */
async function refused(queue: string, id: string) {
  await waitFor("the worker's error line", () => errors.length > 0);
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

const dir = await mkdtemp(join(tmpdir(), "bunnery-remote-serve-"));
try {
  step("1. HTTP on a path, with the health routes at the root");
  const server = serveHttp(executor, {
    port: 0,
    hostname: "127.0.0.1",
    path: "/bun-jobs",
  });
  closing.push(() => server.stop(true));
  show("url", server.url.href);
  const plain = await tryOne(server.url.href);
  check(
    "a worker runs a job through it",
    await completes(plain.queue, plain.id),
  );
  const health = await Promise.all(
    ["/healthz", "/readyz", "/bun-jobs/healthz", "/elsewhere"].map(
      async (path) => (await fetch(new URL(path, server.url))).status,
    ),
  );
  checkEqual(
    "/healthz and /readyz at the root and under the path; 404 elsewhere",
    health,
    [200, 200, 200, 404],
  );

  step("2. No port given: PORT from the environment");
  const before = process.env.PORT;
  process.env.PORT = "0";
  const fromEnv = serveHttp(executor, { hostname: "127.0.0.1" });
  closing.push(() => fromEnv.stop(true));
  if (before === undefined) {
    delete process.env.PORT;
  } else {
    process.env.PORT = before;
  }
  check(
    "it listens on the port the system chose",
    fromEnv.port > 0,
    fromEnv.port,
  );

  step("3. Options it refuses before anything listens");
  await checkRejects(
    "a path without its leading slash",
    () => serveHttp(executor, { port: 0, path: "bun-jobs" }),
    { name: "ConfigError", message: /path must be a path starting with "\/"/ },
  );
  await checkRejects(
    "a port out of range",
    () => serveHttp(executor, { port: 70_000 }),
    {
      name: "ConfigError",
      message: /port must be a whole number from 0 to 65535/,
    },
  );
  await checkRejects(
    "tls without its key",
    () => serveHttp(executor, { port: 0, tls: { cert: "pem" } as never }),
    { name: "ConfigError", message: /tls must be \{ cert, key/ },
  );
  await checkRejects(
    "a worker's client certificate without its key",
    () =>
      jobs.remoteWorker("refused", {
        url: "https://executor.example.com/jobs",
        secret,
        tls: { cert: "pem" },
      }),
    { name: "ConfigError", message: /tls.cert and tls.key go together/ },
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
    show("openssl is not available: the HTTPS steps are skipped");
  } else {
    const [ca, cert, key, clientCert, clientKey] = await Promise.all(
      ["ca.pem", "server.pem", "server.key", "client.pem", "client.key"].map(
        (name) => Bun.file(file(name)).text(),
      ),
    );

    step(
      "4. HTTPS: a worker trusting the private CA gets through; one without it does not",
    );
    const https = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      path: "/bun-jobs",
      tls: { cert, key },
    });
    closing.push(() => https.stop(true));
    const httpsUrl = `https://127.0.0.1:${https.port}/bun-jobs`;
    const trusting = await tryOne(httpsUrl, { tls: { ca } });
    check(
      "trusting the CA: the job completes",
      await completes(trusting.queue, trusting.id),
    );
    errors.length = 0;
    const untrusting = await tryOne(httpsUrl);
    check(
      "without it: the job waits and the worker says why",
      await refused(untrusting.queue, untrusting.id),
      errors,
    );
    show("its error", errors[0]);

    step("5. serverName: the name the certificate is checked against");
    const named = await tryOne(httpsUrl, {
      tls: { ca, serverName: "executor.test" },
    });
    check(
      "the certificate's name: the job completes",
      await completes(named.queue, named.id),
    );
    errors.length = 0;
    const misnamed = await tryOne(httpsUrl, {
      tls: { ca, serverName: "other.test" },
    });
    check(
      "another name: refused",
      await refused(misnamed.queue, misnamed.id),
      errors,
    );

    step(
      "6. Mutual TLS: with tls.ca, the executor wants a client certificate its CA signed",
    );
    const mutual = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert, key, ca },
    });
    closing.push(() => mutual.stop(true));
    const mutualUrl = `https://127.0.0.1:${mutual.port}/`;
    const showing = await tryOne(mutualUrl, {
      tls: { ca, cert: clientCert, key: clientKey },
    });
    check(
      "with the worker's certificate: the job completes",
      await completes(showing.queue, showing.id),
    );
    errors.length = 0;
    const bare = await tryOne(mutualUrl, { tls: { ca } });
    check(
      "without one: refused during the handshake",
      await refused(bare.queue, bare.id),
      errors,
    );
  }

  step("7. stop(): nothing listens after it");
  const stopping = serveHttp(executor, { port: 0, hostname: "127.0.0.1" });
  await stopping.stop();
  const after = await fetch(new URL("/healthz", stopping.url)).then(
    () => "answered",
    () => "refused",
  );
  checkEqual("a request after stop() is refused", after, "refused");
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
