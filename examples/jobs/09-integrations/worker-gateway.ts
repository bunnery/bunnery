/**
 * The worker gateway on an application's router: one path, many queues,
 * for executors that dial in.
 *
 * ```bash
 * bun 09-integrations/worker-gateway.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/worker-gateway.ts
 * ```
 *
 * `createWorkerGateway({ jobs, keys, queues })` gives each named queue a
 * remote worker, mounted at `app.use(gateway.basePath, gateway.router)` and
 * `gateway.attach(app)`. Executors dial `<basePath>/queues/<queue>` with
 * `dialWebSocket`; the gateway needs no port and no listener of its own.
 *
 * It checks:
 *
 * - two queues served from one path, each job run by the executor that
 *   dialled its queue;
 * - `/healthz` answers `200` with each queue's session count;
 * - a plain `GET` of a queue's path is `426`, saying how to dial; an unknown
 *   queue is `404`;
 * - `gateway.info`: the path, the bindings, the key ids, each queue's path
 *   and open sockets;
 * - the option refusals a mistake meets;
 * - `close()` drains: `/healthz` is `503` at once, the running job finishes
 *   and is stored, a new dial is refused, and `close()` is idempotent.
 */
import type { WorkerGatewayOptions } from "@bunnery/jobs/gateway";
import type { RemoteDialer } from "@bunnery/jobs/remote/serve";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, ConfigError, createDriver } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("The worker gateway: many queues on one application");

// The gateway and its executors hold the same key: `openssl rand -base64 48`.
const secret = "example-secret-not-a-real-one-0123456789";

const jobs = new BunJobs({
  namespace: exampleNamespace("worker-gateway"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

/** Lets the `reports` handler finish when the example says so. */
let release: () => void = () => {};
const gate = () =>
  new Promise<void>((resolve) => {
    release = resolve;
  });
let held = Promise.resolve();

const gateway = createWorkerGateway({
  jobs,
  basePath: "/jobs-gateway",
  keys: [{ kid: "2026-12", secret }],
  queues: {
    reports: { pollInterval: 10, maxBlock: 20 },
    emails: { pollInterval: 10, maxBlock: 20 },
  },
});
const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
const server = await app.listen(0, "127.0.0.1");
const base = `http://127.0.0.1:${server.port}${gateway.basePath}`;
const dialUrl = (queue: string) =>
  `ws://127.0.0.1:${server.port}${gateway.basePath}/queues/${queue}`;

/** The month a report job's data names. */
function readMonth(data: unknown): string {
  return typeof data === "object" &&
    data !== null &&
    "month" in data &&
    typeof data.month === "string"
    ? data.month
    : "missing";
}

/** The address an email job's data names. */
function readTo(data: unknown): string {
  return typeof data === "object" &&
    data !== null &&
    "to" in data &&
    typeof data.to === "string"
    ? data.to
    : "missing";
}

/** What the executors logged. */
const logged: string[] = [];
const dialers: RemoteDialer[] = [];
/** An executor for one queue's jobs, dialling that queue. */
function executorFor(queue: string) {
  const executor = createRemoteExecutor({
    secret,
    name: `${queue}-executor`,
    onLog: (_level, message) => logged.push(message),
    handlers: {
      render: async (job) => {
        await held;
        return { queue, month: readMonth(job.data) };
      },
      send: (job) => ({ queue, to: readTo(job.data) }),
    },
  });
  const dialer = dialWebSocket(executor, { url: dialUrl(queue) });
  dialers.push(dialer);
  return dialer;
}

/** Waits for `id` to reach `state` and resolves its stored record. */
async function reached(
  queue: ReturnType<typeof jobs.queue>,
  id: string,
  state: "active" | "completed",
) {
  await waitFor(
    `job ${id} ${state}`,
    async () => (await queue.getJob(id))?.state === state,
    { timeout: 20_000 },
  );
  return (await queue.getJob(id))!;
}

try {
  step("1. Two queues, one path: each executor dials its queue");
  {
    executorFor("reports");
    executorFor("emails");
    const report = await jobs
      .queue("reports")
      .add("render", { month: "2026-12" });
    const email = await jobs
      .queue("emails")
      .add("send", { to: "ada@example.com" });
    const done = await reached(jobs.queue("reports"), report.id, "completed");
    const sent = await reached(jobs.queue("emails"), email.id, "completed");
    show("reports", done.returnValue);
    show("emails", sent.returnValue);
    checkEqual("the report ran on the reports executor", done.returnValue, {
      queue: "reports",
      month: "2026-12",
    });
    checkEqual("the email ran on the emails executor", sent.returnValue, {
      queue: "emails",
      to: "ada@example.com",
    });
  }

  step("2. /healthz counts each queue's sessions");
  {
    const health = await fetch(`${base}/healthz`);
    const body = await health.text();
    show(`GET /healthz → ${health.status}`, body);
    checkEqual("200 while serving", health.status, 200);
    checkEqual(
      "each queue has its executor's session",
      body,
      '{"status":"ok","queues":{"reports":{"sessions":1},"emails":{"sessions":1}}}',
    );
  }

  step("3. What a request that is not an executor's dial gets");
  {
    const plain = await fetch(`${base}/queues/reports`);
    const text = await plain.text();
    show(`GET /queues/reports → ${plain.status}`, text);
    checkEqual("a plain GET is 426", plain.status, 426);
    check(
      "it says how to dial",
      text.includes("over a WebSocket, with the subprotocol bun-jobs.v1"),
      text,
    );
    const unknown = await fetch(`${base}/queues/invoices`);
    const missing = await unknown.text();
    show(`GET /queues/invoices → ${unknown.status}`, missing);
    checkEqual("an unknown queue is 404", unknown.status, 404);
    check(
      "it names the queue",
      missing.includes('serves no queue named "invoices"'),
      missing,
    );
  }

  step("4. gateway.info");
  {
    const { info } = gateway;
    show("info", info);
    checkEqual("the keys' ids, not the secrets", info.keys, ["2026-12"]);
    checkEqual("the bindings", info.bindings, ["ws-reverse"]);
    checkEqual(
      "each queue's path",
      info.queues.emails.path,
      "/jobs-gateway/queues/emails",
    );
    check("open sockets per queue", info.queues.reports.sockets > 0, info);
  }

  step("5. The refusals a mistake meets");
  {
    const refused = (options: Partial<WorkerGatewayOptions>) => {
      try {
        createWorkerGateway({
          jobs,
          keys: [{ kid: "k", secret }],
          queues: { reports: {} },
          ...options,
        });
        return "accepted";
      } catch (error) {
        return error instanceof ConfigError ? error.message : String(error);
      }
    };
    const short = refused({ keys: [{ kid: "k", secret: "too-short" }] });
    show("a short secret", short);
    check(
      "a secret under 32 bytes",
      short.includes("must be at least 32 bytes"),
      short,
    );
    // Not a fresh literal, as a mistake in a shared config would arrive.
    const withUrl = {
      reports: { concurrency: 4, url: "https://executor.example.com" },
    };
    const url = refused({ queues: withUrl });
    show("a queue with a url", url);
    check(
      "a queue takes no executor address",
      url.includes("queues.reports does not take url"),
      url,
    );
    const none = refused({ queues: {} });
    show("no queues", none);
    check(
      "at least one queue",
      none.includes("needs queues: at least one queue to serve"),
      none,
    );
  }

  step("6. close() drains: the running job finishes first");
  {
    held = gate();
    const reports = jobs.queue("reports");
    const job = await reports.add("render", { month: "2027-01" });
    await reached(reports, job.id, "active");
    const closing = gateway.close();
    const health = await fetch(`${base}/healthz`);
    show(`GET /healthz while closing → ${health.status}`, await health.text());
    checkEqual("503 from the moment close() starts", health.status, 503);
    check("info says closed", gateway.info.closed);
    release();
    await closing;
    const done = await reports.getJob(job.id);
    show("the job in flight", done?.state);
    checkEqual("it completed", done?.state, "completed");
    const again = await fetch(`${base}/queues/reports`, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-protocol": "bun-jobs.v1",
      },
    });
    show(`a new dial → ${again.status}`, await again.text());
    checkEqual("a new dial is refused with 503", again.status, 503);
    await gateway.close();
    check("close() again resolves", true);
  }
} finally {
  await Promise.all(dialers.map((dialer) => dialer.stop(true)));
  await gateway.close();
  await app.close();
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
