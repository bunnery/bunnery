/**
 * Executors that dial in over UDP, experimental (binding `udp-reverse`): the
 * worker listens with a target `listen` on a `udp:` address (or
 * `udpListen()` naming its own), and the executor dials out to it with
 * `dialUdp()`. For an executor with no inbound path: behind NAT, or on a
 * platform with ingress off.
 *
 * ```bash
 * bun 09-integrations/remote-worker-udp-listen.ts
 * ```
 *
 * Each connection id an executor opens is one session, one sealed binary
 * frame per datagram, made reliable by the session. `dialUdp(executor,
 * options)` from `@bunnery/jobs/remote/serve` resolves to the dialler and
 * takes:
 *
 * - `url`: the worker's address;
 * - `name`: what its `hello` carries, which the worker's `executors` must
 *   list;
 * - `sessions` (1), `healthPort` (optional), `abandonAfterMs` (60 s),
 *   `maxDatagramBytes` (1,200), `window` (32) and `recvBufferBytes`.
 *
 * The executor's `hello` must fit one 1,200-byte datagram, about 1,120
 * bytes of JSON: step 4 shows an executor with too many handlers refused at
 * every dial. Experimental: tested on loopback only, with a secure channel
 * of its own that wants review, no path-MTU discovery and no forward
 * secrecy.
 */
import process from "node:process";
import { getPort } from "@bunnery/common";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { udpListen } from "@bunnery/jobs/providers/udp";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialUdp } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("dialUdp: executors that dial in to a listening worker over UDP");

const secret = "example-secret-not-a-real-one-0123456789";

/** What each executor logged at warn or above: a refusal is one line. */
const executorLines: string[] = [];
function executorNamed(name: string, extraHandlers = 0) {
  const extra = Object.fromEntries(
    Array.from({ length: extraHandlers }, (_, n) => [
      `a-rather-long-handler-name-${n}`,
      async () => n,
    ]),
  );
  return createRemoteExecutor({
    secret,
    name,
    handlers: {
      thumbnail: async (job) => {
        await job.updateProgress(50);
        return { size: (job.data as number) * 2 };
      },
      ...extra,
    },
    onLog: (level, message) => {
      if (level === "warn" || level === "error") {
        executorLines.push(message);
      }
    },
  });
}

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-udp-listen"),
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

try {
  step("1. A worker listening on loopback UDP, and no executor yet");
  const url = `udp://127.0.0.1:${await getPort()}`;
  const plain = listening({ listen: { url, executors: ["thumbnails"] } });
  const waiting = await jobs.queue(plain.queue).add("thumbnail", 21);
  check(
    "with no executor connected, the job waits",
    !(await completes(plain.queue, waiting.id, 300)),
  );

  step("2. dialUdp(): the executor dials out, and the job runs");
  const dialer = await dialUdp(executorNamed("thumbnails"), {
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
    "udp-reverse",
  );

  step("3. udpListen() with its own address, and three sessions");
  const own = `udp://127.0.0.1:${await getPort()}`;
  const viaProvider = listening({
    provider: udpListen({ url: own, maxMessageBytes: 32 * 1024 }),
  });
  const three = await dialUdp(executorNamed("thumbnails"), {
    url: own,
    sessions: 3,
  });
  closing.push(() => three.stop(true));
  await waitFor("three sessions", () => three.sessions === 3);
  const many = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((n) =>
      jobs.queue(viaProvider.queue).add("thumbnail", n),
    ),
  );
  const ran = await Promise.all(
    many.map((job) => completes(viaProvider.queue, job.id)),
  );
  check("six jobs run over the three sessions", ran.every(Boolean));

  step("4. A hello that does not fit one datagram is refused at every dial");
  const crowded = await dialUdp(executorNamed("thumbnails", 60), { url: own });
  closing.push(() => crowded.stop(true));
  await waitFor("the executor's refusal line", () =>
    executorLines.some((line) =>
      line.includes("a datagram's hello carries at most 1120"),
    ),
  );
  show(
    "logged",
    executorLines.find((line) => line.includes("carries at most 1120")),
  );
  check("the crowded executor is not connected", !crowded.connected);

  step("5. A name the worker does not list: a signed EXECUTOR_UNKNOWN");
  const intruder = await dialUdp(executorNamed("intruder"), { url });
  closing.push(() => intruder.stop(true));
  await waitFor("the executor's refusal line", () =>
    executorLines.some((line) => line.includes("(EXECUTOR_UNKNOWN)")),
  );
  show(
    "logged",
    executorLines.find((line) => line.includes("(EXECUTOR_UNKNOWN)")),
  );
  check("it is not connected", !intruder.connected);

  step("6. Options refused before anything listens or dials");
  await checkRejects(
    "listen.tls on a udp: address",
    () =>
      jobs.remoteWorker("refused", {
        secret,
        listen: { url, tls: { cert: "placeholder", key: "placeholder" } },
      }),
    {
      name: "ConfigError",
      message: /a udp session is sealed with the secret/,
    },
  );
  await checkRejects(
    "a udp: listen whose keepaliveMs is over 25 s",
    () =>
      jobs.remoteWorker("refused", {
        secret,
        listen: url,
        heartbeat: { keepaliveMs: 30_000 },
      }),
    { name: "ConfigError", message: /udp needs keepaliveMs ≤ 25000/ },
  );
  await checkRejects(
    "dialUdp with 65 sessions",
    () => dialUdp(executorNamed("x"), { url, sessions: 65 }),
    { name: "ConfigError", message: /sessions must be a whole number/ },
  );
  await checkRejects(
    "dialUdp with a tcp: url",
    () => dialUdp(executorNamed("x"), { url: "tcp://127.0.0.1:7443" }),
    { name: "ConfigError", message: /the scheme must be udp:, not tcp:/ },
  );

  step("7. stop(): the executor drains, for good, and lets go");
  await dialer.stop();
  checkEqual("no session is connected after stop()", dialer.connected, false);
} finally {
  for (const close of closing.reverse()) {
    await close();
  }
  await jobs.purge();
  await jobs.close({ timeout: 1_000 });
}

summary();
process.exit(process.exitCode ?? 0);
