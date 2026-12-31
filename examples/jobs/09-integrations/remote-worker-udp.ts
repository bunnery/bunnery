/**
 * A remote worker and its executor over UDP, experimental: `serveUdp()` on
 * the executor's side, a `udp:` url (or `udpExecute()`) on the worker's.
 *
 * ```bash
 * bun 09-integrations/remote-worker-udp.ts
 * ```
 *
 * Every attempt, its progress and its outcome travel as binary frames, one
 * per datagram, each MAC'd, numbered and sealed, loopback included. The
 * session makes the datagrams reliable and ordered: it acknowledges what
 * arrives, sends again what is lost, and cuts a large message into
 * fragments. `serveUdp(executor, options)` from `@bunnery/jobs/remote/serve`
 * takes:
 *
 * - `port`: defaults to 7443; `0` lets the system choose;
 * - `hostname`: defaults to `"0.0.0.0"`;
 * - `healthPort`: required, `/healthz` and `/readyz` over HTTP on a TCP
 *   port, since a platform's health check cannot reach UDP;
 * - `maxDatagramBytes` (1,200, at most 1,452) and `recvBufferBytes`.
 *
 * Experimental: tested on loopback only, with a secure channel of its own
 * that wants review, no path-MTU discovery and no forward secrecy.
 *
 * Step 3 puts a relay in front of the executor that drops every fourth
 * datagram; step 4 restarts the executor, which answers the worker's next
 * datagram with a stateless reset, so the worker opens a new session at
 * once.
 */
import { BunJobs, createDriver } from "@bunnery/jobs";
import { udpExecute } from "@bunnery/jobs/providers/udp";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveUdp } from "@bunnery/jobs/remote/serve";
import process from "node:process";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("serveUdp: a remote executor over UDP (experimental)");

const secret = "example-secret-not-a-real-one-0123456789";
const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: {
    thumbnail: async (job) => {
      await job.updateProgress(50);
      return { size: JSON.stringify(job.data).length };
    },
  },
});

const jobs = new BunJobs({
  namespace: exampleNamespace("remote-udp"),
  driver: createDriver(exampleDriver()),
});

/** Everything to close at the end, last first. */
const closing: (() => unknown)[] = [];
let queues = 0;

/** A worker on a queue of its own, against `target`. */
function workerOn(target: Record<string, unknown>) {
  const queue = `thumbs-${++queues}`;
  const worker = jobs.remoteWorker(
    queue,
    { secret, health: { canary: false }, ...target },
    { pollInterval: 10, maxBlock: 20 },
  );
  void worker.run();
  closing.push(() => worker.close({ force: true }));
  return queue;
}

/** Adds a job and answers its record once it completes, or `undefined` after `ms`. */
async function completes(queue: string, data: unknown, ms = 10_000) {
  const job = await jobs.queue(queue).add("thumbnail", data);
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const record = await jobs.queue(queue).getJob(job.id);
    if (record?.state === "completed") {
      return record;
    }
    await Bun.sleep(20);
  }
  return undefined;
}

/** A UDP relay on loopback in front of `port` that drops every `nth` datagram, both ways. */
async function lossyRelay(port: number, nth: number) {
  let client: { port: number; address: string } | undefined;
  let count = 0;
  let dropped = 0;
  const keep = () => {
    if (++count % nth === 0) {
      dropped += 1;
      return false;
    }
    return true;
  };
  /** Sends toward the worker, once the front socket is open. */
  let toWorker: (
    data: Uint8Array,
    port: number,
    address: string,
  ) => void = () => {};
  const upstream = await Bun.udpSocket({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (_socket, data) => {
        if (client !== undefined && keep()) {
          toWorker(data, client.port, client.address);
        }
      },
    },
  });
  const front = await Bun.udpSocket({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (_socket, data, fromPort, fromAddress) => {
        client = { port: fromPort, address: fromAddress };
        if (keep()) {
          upstream.send(data, port, "127.0.0.1");
        }
      },
    },
  });
  toWorker = (data, port, address) => {
    front.send(data, port, address);
  };
  return {
    port: front.port,
    dropped: () => dropped,
    close: () => {
      front.close();
      upstream.close();
    },
  };
}

try {
  step("1. serveUdp() and a udp: url");
  const server = await serveUdp(executor, {
    port: 0,
    hostname: "127.0.0.1",
    healthPort: 0,
  });
  closing.push(() => server.stop(true));
  show(`executor at udp://127.0.0.1:${server.port}`);
  const plain = workerOn({ url: `udp://127.0.0.1:${server.port}` });
  const first = await completes(plain, { photo: 1 });
  checkEqual("the job completes", first?.returnValue, { size: 11 });
  checkEqual("its progress arrived", first?.progress, 50);

  step("2. udpExecute(), and a job larger than one datagram");
  const provided = workerOn({
    provider: udpExecute({
      url: `udp://127.0.0.1:${server.port}`,
      maxMessageBytes: 65_536,
    }),
  });
  const big = "x".repeat(20_000);
  const large = await completes(provided, { big });
  checkEqual(
    "a 20 KB job, cut into fragments and joined, completes",
    large?.returnValue,
    { size: JSON.stringify({ big }).length },
  );

  step("3. Through a relay that drops every fourth datagram");
  const relay = await lossyRelay(server.port, 4);
  closing.push(() => relay.close());
  const lossy = workerOn({ url: `udp://127.0.0.1:${relay.port}` });
  const results = await Promise.all(
    [1, 2, 3, 4, 5].map((n) => completes(lossy, { n }, 20_000)),
  );
  check(
    "every job completes",
    results.every((record) => record?.state === "completed"),
  );
  check("the relay dropped datagrams", relay.dropped() > 0, relay.dropped());

  step("4. The executor restarts: a stateless reset, then a new session");
  const port = server.port;
  await server.stop(true);
  const restarted = await serveUdp(executor, {
    port,
    hostname: "127.0.0.1",
    healthPort: 0,
  });
  closing.push(() => restarted.stop(true));
  const again = await completes(plain, { photo: 2 }, 15_000);
  checkEqual(
    "the worker's next job completes on the restarted executor",
    again?.returnValue,
    { size: 11 },
  );

  step("5. Health over HTTP on its own TCP port");
  const health = await fetch(
    `http://127.0.0.1:${restarted.healthPort}/healthz`,
  );
  checkEqual("/healthz answers 200", health.status, 200);

  step("6. What it refuses");
  await checkRejects(
    "serveUdp() without a healthPort",
    () => serveUdp(executor, { port: 0 } as never),
    { code: "CONFIG", message: /healthPort is required/ },
  );
  await checkRejects(
    "a udp target whose keepaliveMs is over 25 s",
    () =>
      jobs.remoteWorker("refused", {
        url: "udp://127.0.0.1:7443",
        secret,
        heartbeat: { keepaliveMs: 30_000 },
      }),
    {
      code: "CONFIG",
      message:
        /^udp needs keepaliveMs ≤ 25000: NATs forget a UDP flow after 30 s$/,
    },
  );
} finally {
  for (const close of closing.reverse()) {
    await close();
  }
  await jobs.purge();
  await jobs.close({ timeout: 1_000 });
}

summary();
process.exit(process.exitCode ?? 0);
