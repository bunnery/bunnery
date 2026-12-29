/**
 * Worker gateways on two hosts behind a load balancer that reads each
 * one's `/healthz`: a deploy that closes one host moves its executors to
 * the other.
 *
 * ```bash
 * bun 09-integrations/worker-gateway-load-balancer.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/worker-gateway-load-balancer.ts
 * ```
 *
 * The balancer here is a small TCP relay standing in for a real one: for
 * each new connection it asks every host's `/healthz` and relays to the
 * first that answers `200`.
 *
 * It checks:
 *
 * - both hosts answer `200`, and the executor's session lands on the first;
 * - a job runs through it;
 * - `close()` on that host: its `/healthz` is `503` at once, its sessions
 *   end with `4503` (`DRAINING`), and the executor dials again through the
 *   balancer, which now sends it to the second host;
 * - the next job runs there, and the executor logged no refusal.
 */
import type { RemoteDialer } from "@bunnery/jobs/remote/serve";
import type { Socket, TCPSocketListener } from "bun";
import process from "node:process";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createDriver } from "@bunnery/jobs";
import { createWorkerGateway } from "@bunnery/jobs/gateway";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Worker gateways behind a load balancer");

const secret = "example-secret-not-a-real-one-0123456789";

const jobs = new BunJobs({
  namespace: exampleNamespace("worker-gateway-load-balancer"),
  driver: createDriver(exampleDriver()),
  logger: () => {},
});

/** One application host: its server, and its gateway on it. */
async function host() {
  const gateway = createWorkerGateway({
    jobs,
    keys: [{ kid: "2026-12", secret }],
    queues: { reports: { pollInterval: 10, maxBlock: 20 } },
  });
  const app = new BunHttpAdapter();
  app.use(gateway.basePath, gateway.router);
  gateway.attach(app);
  const server = await app.listen(0, "127.0.0.1");
  return { gateway, app, port: Number(server.port) };
}

/** A relay's side of one connection: the host it reached, and what waits for it. */
interface Leg {
  /** The connection to the chosen host, once open. */
  peer?: Socket;
  /** What the executor sent before it was open. */
  held: Uint8Array[];
}

/** A TCP load balancer over `ports`, health-checked per connection. */
function balancer(ports: readonly number[]) {
  const pick = async () => {
    for (const port of ports) {
      const health = await fetch(
        `http://127.0.0.1:${port}/jobs-gateway/healthz`,
      ).catch(() => undefined);
      if (health?.status === 200) return port;
    }
    return undefined;
  };
  const listener: TCPSocketListener<Leg> = Bun.listen<Leg>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        down.data = { held: [] };
        void pick().then((port) => {
          if (port === undefined) {
            down.end();
            return;
          }
          void Bun.connect({
            hostname: "127.0.0.1",
            port,
            socket: {
              open(up) {
                down.data.peer = up;
                for (const chunk of down.data.held.splice(0)) up.write(chunk);
              },
              data(_up, chunk) {
                down.write(chunk);
              },
              close() {
                down.end();
              },
            },
          });
        });
      },
      data(down, chunk) {
        if (down.data.peer === undefined) down.data.held.push(chunk);
        else down.data.peer.write(chunk);
      },
      close(down) {
        down.data.peer?.end();
      },
    },
  });
  return listener;
}

const first = await host();
const second = await host();
const lb = balancer([first.port, second.port]);
const logged: string[] = [];
let dialer: RemoteDialer | undefined;

/** Adds a job and resolves once it completed. */
async function runOne(month: string) {
  const reports = jobs.queue("reports");
  const job = await reports.add("render", { month });
  await waitFor(
    `job ${job.id} completed`,
    async () => (await reports.getJob(job.id))?.state === "completed",
    { timeout: 20_000 },
  );
  return reports.getJob(job.id);
}

try {
  step("1. Both hosts healthy: the session lands on the first");
  {
    for (const [name, { port }] of [
      ["first", first],
      ["second", second],
    ] as const) {
      const health = await fetch(
        `http://127.0.0.1:${port}/jobs-gateway/healthz`,
      );
      show(`${name} host /healthz → ${health.status}`, await health.text());
      checkEqual(`the ${name} host is healthy`, health.status, 200);
    }
    const executor = createRemoteExecutor({
      secret,
      name: "reports-executor",
      onLog: (_level, message) => logged.push(message),
      handlers: { render: () => ({ pages: 12 }) },
    });
    dialer = dialWebSocket(executor, {
      url: `ws://127.0.0.1:${lb.port}/jobs-gateway/queues/reports`,
      sessions: 1,
    });
    await waitFor(
      "a session on the first host",
      () => first.gateway.info.queues.reports.sockets > 0,
    );
    show("sockets", {
      first: first.gateway.info.queues.reports.sockets,
      second: second.gateway.info.queues.reports.sockets,
    });
    checkEqual(
      "none on the second",
      second.gateway.info.queues.reports.sockets,
      0,
    );
    const done = await runOne("2026-12");
    checkEqual("a job runs through it", done?.returnValue, { pages: 12 });
  }

  step("2. A deploy closes the first host: the executor moves");
  {
    const closing = first.gateway.close();
    const health = await fetch(
      `http://127.0.0.1:${first.port}/jobs-gateway/healthz`,
    );
    show(`first host /healthz → ${health.status}`, await health.text());
    checkEqual("503 at once", health.status, 503);
    await closing;
    await waitFor(
      "a session on the second host",
      () => second.gateway.info.queues.reports.sockets > 0,
      { timeout: 20_000 },
    );
    show(
      "sockets on the second host",
      second.gateway.info.queues.reports.sockets,
    );
    checkEqual(
      "none left on the first host",
      first.gateway.info.queues.reports.sockets,
      0,
    );
    const done = await runOne("2027-01");
    checkEqual("the next job runs there", done?.returnValue, { pages: 12 });
    const refusals = logged.filter((line) => line.includes("refused"));
    checkEqual("the executor logged no refusal", refusals, []);
  }
} finally {
  await dialer?.stop(true);
  lb.stop(true);
  for (const { gateway, app } of [first, second]) {
    await gateway.close();
    await app.close();
  }
  await jobs.purge();
  await jobs.close();
}

summary();
process.exit(process.exitCode ?? 0);
