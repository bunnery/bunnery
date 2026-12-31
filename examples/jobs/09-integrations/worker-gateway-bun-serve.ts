/**
 * The worker gateway on a plain `Bun.serve`, with no router: the host's
 * `fetch` hands each request to `gateway.upgrade(req, server)` first, and
 * `gateway.handler` is the server's `websocket`.
 *
 * ```bash
 * bun 09-integrations/worker-gateway-bun-serve.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/worker-gateway-bun-serve.ts
 * ```
 *
 * It checks:
 *
 * - `upgrade()` answers `null` for every request that is not an executor's
 *   dial, so the host's own routes keep working;
 * - an executor dials in and the queue's job runs;
 * - the dials it refuses, as `Response`s the host returns: `404` for an
 *   unknown queue, `400` (a problem body) for an upgrade without the
 *   `bun-jobs.v1` subprotocol, `503` after `close()`.
 */
import type { RemoteDialer } from "@bunnery/jobs/remote/serve";
import process from "node:process";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("The worker gateway on a plain Bun.serve");

const secret = "example-secret-not-a-real-one-0123456789";

const jobs = new BunJobs({
  namespace: exampleNamespace("worker-gateway-bun-serve"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});
const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret }],
  queues: { reports: { pollInterval: 10, maxBlock: 20 } },
});

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req, server) {
    const answer = await gateway.upgrade(req, server);
    if (answer === undefined) return undefined;
    if (answer !== null) return answer;
    return new Response("the host's own page");
  },
  websocket: gateway.handler,
});
const origin = `127.0.0.1:${server.port}`;

/** The headers of a WebSocket upgrade, with or without the subprotocol. */
function upgradeHeaders(protocol?: string): Record<string, string> {
  return {
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    ...(protocol === undefined ? {} : { "sec-websocket-protocol": protocol }),
  };
}

/** The month a job's data names. */
function readMonth(data: unknown): string {
  return typeof data === "object" &&
    data !== null &&
    "month" in data &&
    typeof data.month === "string"
    ? data.month
    : "unknown";
}

let dialer: RemoteDialer | undefined;
try {
  step("1. The host's own routes: upgrade() answers null");
  {
    const page = await fetch(`http://${origin}/`);
    const text = await page.text();
    show(`GET / → ${page.status}`, text);
    checkEqual("the host answers its own page", text, "the host's own page");
    const plain = await fetch(
      `http://${origin}${gateway.basePath}/queues/reports`,
    );
    show(`GET a queue's path → ${plain.status}`, await plain.text());
    checkEqual(
      "a plain GET is not a dial: the host answers it",
      plain.status,
      200,
    );
  }

  step("2. An executor dials in and runs the queue's job");
  {
    const executor = createRemoteExecutor({
      secret,
      name: "reports-executor",
      onLog: () => {},
      handlers: { render: (job) => ({ month: readMonth(job.data) }) },
    });
    dialer = dialWebSocket(executor, {
      url: `ws://${origin}${gateway.basePath}/queues/reports`,
    });
    const reports = jobs.queue("reports");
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
  }

  step("3. The dials it refuses, as Responses");
  {
    const unknown = await fetch(
      `http://${origin}${gateway.basePath}/queues/invoices`,
      { headers: upgradeHeaders("bun-jobs.v1") },
    );
    show(`an unknown queue → ${unknown.status}`, await unknown.text());
    checkEqual("404", unknown.status, 404);
    const bare = await fetch(
      `http://${origin}${gateway.basePath}/queues/reports`,
      { headers: upgradeHeaders() },
    );
    const problem = await bare.text();
    show(`no bun-jobs.v1 → ${bare.status}`, problem);
    checkEqual("400", bare.status, 400);
    check(
      "a problem body that says how to dial",
      problem.includes("offers the subprotocol bun-jobs.v1"),
      problem,
    );
    await dialer.stop(true);
    await gateway.close();
    const closed = await fetch(
      `http://${origin}${gateway.basePath}/queues/reports`,
      { headers: upgradeHeaders("bun-jobs.v1") },
    );
    const drained = await closed.text();
    show(`after close() → ${closed.status}`, drained);
    checkEqual("503", closed.status, 503);
    check("DRAINING", drained.includes('"code":"DRAINING"'), drained);
  }
} finally {
  await dialer?.stop(true);
  await gateway.close();
  await server.stop(true);
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
