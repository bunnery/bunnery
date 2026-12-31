/**
 * Executors that dial in over TCP, TLS or a Unix socket (binding
 * `tcp-reverse`): the worker listens, with a target `listen` on a `tcp:`,
 * `tcp+tls:` or `unix:` address (or `tcpListen()` naming its own), and the
 * executor dials out to it with `dialTcp()`. For an executor with no
 * inbound path: behind NAT, or on a platform with ingress off.
 *
 * ```bash
 * bun 09-integrations/remote-worker-tcp-listen.ts
 * ```
 *
 * The worker claims only what the connected executors have room for: with
 * none connected, a job waits. `dialTcp(executor, options)` from
 * `@bunnery/jobs/remote/serve` takes:
 *
 * - `url`: the worker's address;
 * - `name`: what its `hello` carries, which the worker's `listen.executors`
 *   must list;
 * - `tls`: `{ ca?, serverName?, cert?, key? }`, for `tcp+tls:`;
 * - `sessions` (1), `healthPort`, `abandonAfterMs` (60 s),
 *   `maxBufferedBytes` (4 MiB) and `maxFrameBytes` (16 MiB).
 *
 * A worker that does not list the executor's name sends it a signed refusal
 * naming `EXECUTOR_UNKNOWN`; the executor logs it with its code and dials
 * again only after 30 s.
 *
 * The certificate is made with `openssl` in a temporary directory and
 * removed at the end; the TLS step is skipped without `openssl`.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { getPort } from "@bunnery/common";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { tcpListen } from "@bunnery/jobs/providers/tcp";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialTcp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("dialTcp: executors that dial in to a listening worker over TCP");

const secret = "example-secret-not-a-real-one-0123456789";

/** What each executor logged: a refusal is one line. */
const executorLines: string[] = [];
function executorNamed(name: string) {
  return createRemoteExecutor({
    secret,
    name,
    handlers: {
      thumbnail: async (job) => {
        await job.updateProgress(50);
        return { size: (job.data as number) * 2 };
      },
    },
    onLog: (level, message) => {
      if (level === "warn" || level === "error") {
        executorLines.push(message);
      }
    },
  });
}

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-tcp-listen"),
  driver: createDriver(exampleDriver()),
});

/** Everything to close at the end, last first. */
const closing: (() => unknown)[] = [];
let queues = 0;

/** A worker on a queue of its own, listening as `target` says. */
function listening(target: Record<string, unknown>) {
  const queue = `thumbs-${++queues}`;
  const worker = jobs.remoteWorker(
    queue,
    { secret, health: { canary: false }, ...target },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  closing.push(() => worker.close({ force: true }));
  return { queue, worker };
}

/** Whether a job's state is `completed` within `ms`. */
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

const dir = await mkdtemp(join(tmpdir(), "bunnery-remote-tcp-listen-"));
try {
  step("1. A worker listening on loopback TCP, and no executor yet");
  const url = `tcp://127.0.0.1:${await getPort()}`;
  const plain = listening({ listen: { url, executors: ["thumbnails"] } });
  const waiting = await jobs.queue(plain.queue).add("thumbnail", 21);
  check(
    "with no executor connected, the job waits",
    !(await completes(plain.queue, waiting.id, 300)),
  );

  step("2. dialTcp(): the executor dials out, and the job runs");
  const dialer = dialTcp(executorNamed("thumbnails"), {
    url,
    healthPort: 0,
  });
  closing.push(() => dialer.stop(true));
  await waitFor("the executor's session", () => dialer.connected);
  show("sessions", dialer.sessions);
  check(
    "the waiting job runs through it",
    await completes(plain.queue, waiting.id),
  );
  const done = await jobs.queue(plain.queue).getJob(waiting.id);
  checkEqual(
    "its result and progress came back on the session",
    [done?.returnValue, done?.progress],
    [{ size: 42 }, 50],
  );
  checkEqual(
    "the worker's record names the binding",
    plain.worker.target.remote?.binding,
    "tcp-reverse",
  );

  step("3. tcpListen() with its own address: a Unix socket, two sessions");
  const socket = `unix://${join(dir, "worker.sock")}`;
  const viaProvider = listening({ provider: tcpListen({ url: socket }) });
  const two = dialTcp(executorNamed("thumbnails"), {
    url: socket,
    sessions: 2,
  });
  closing.push(() => two.stop(true));
  await waitFor("two sessions", () => two.sessions === 2);
  const overUnix = await jobs.queue(viaProvider.queue).add("thumbnail", 4);
  check(
    "a job runs over the socket",
    await completes(viaProvider.queue, overUnix.id),
  );

  step("4. A name the worker does not list: a signed EXECUTOR_UNKNOWN");
  const intruder = dialTcp(executorNamed("intruder"), { url });
  closing.push(() => intruder.stop(true));
  await waitFor("the executor's refusal line", () =>
    executorLines.some((line) => line.includes("(EXECUTOR_UNKNOWN)")),
  );
  show(
    "logged",
    executorLines.find((line) => line.includes("(EXECUTOR_UNKNOWN)")),
  );
  check("it is not connected", !intruder.connected);

  step("5. Options refused before anything listens or dials");
  await checkRejects(
    "a target with listen and tcpListen both",
    () =>
      jobs.remoteWorker("refused", {
        secret,
        listen: url,
        provider: tcpListen({ url }),
      }),
    { name: "ConfigError", message: /takes listen or a provider/ },
  );
  await checkRejects(
    "listen on tcp+tls: without a certificate",
    () =>
      jobs.remoteWorker("refused", {
        secret,
        listen: "tcp+tls://0.0.0.0:7443",
      }),
    { name: "ConfigError", message: /needs tls \{ cert, key \}/ },
  );
  await checkRejects(
    "dialTcp with tls on a plain tcp: url",
    () => dialTcp(executorNamed("x"), { url, tls: { ca: "placeholder" } }),
    { name: "ConfigError", message: /tls is for a tcp\+tls: url/ },
  );
  await checkRejects(
    "dialTcp with 65 sessions",
    () => dialTcp(executorNamed("x"), { url, sessions: 65 }),
    { name: "ConfigError", message: /sessions must be a whole number/ },
  );

  const key = join(dir, "worker.key");
  const cert = join(dir, "worker.pem");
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
    "/CN=worker.test",
    "-addext",
    "subjectAltName=DNS:worker.test,IP:127.0.0.1",
    "-keyout",
    key,
    "-out",
    cert,
  ]);
  if (made) {
    step("6. tcp+tls: the worker's certificate, trusted by the executor");
    const pem = await readFile(cert, "utf8");
    const tlsUrl = `tcp+tls://127.0.0.1:${await getPort()}`;
    const secure = listening({
      listen: {
        url: tlsUrl,
        tls: { cert: pem, key: await readFile(key, "utf8") },
      },
    });
    const overTls = dialTcp(executorNamed("thumbnails"), {
      url: tlsUrl,
      tls: { ca: pem, serverName: "worker.test" },
    });
    closing.push(() => overTls.stop(true));
    await waitFor("the TLS session", () => overTls.connected);
    const job = await jobs.queue(secure.queue).add("thumbnail", 1);
    check("a job runs over TLS", await completes(secure.queue, job.id));
  } else {
    step("6. (skipped: openssl is not available)");
  }

  step("7. stop(): the executor drains, for good, and lets go");
  await dialer.stop();
  checkEqual("no session is connected after stop()", dialer.connected, false);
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
