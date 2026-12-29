/**
 * `requireIsolation` on a worker gateway queue: only executors that declare
 * enough isolation in their `hello` serve it; the others are refused with
 * `ISOLATION_REQUIRED` (WebSocket close `4403`).
 *
 * ```bash
 * bun 09-integrations/worker-gateway-isolation.ts
 * EXAMPLE_DRIVER=sqlite bun 09-integrations/worker-gateway-isolation.ts
 * ```
 *
 * The check trusts what an executor holding the key declares about itself,
 * and cannot verify it: a policy guard against a misconfigured executor, not
 * proof of isolation.
 *
 * It checks:
 *
 * - an executor that declares nothing is refused, and logs
 *   `ISOLATION_REQUIRED`; the worker's log says what it lacks;
 * - one that declares too little (a container with an open network) is
 *   refused, naming the egress;
 * - one that declares more than required (gVisor, one per job, no network)
 *   is accepted and runs the job;
 * - `createRemoteExecutor({ isolation })` refuses a key it does not know.
 */
import type { RemoteExecutorOptions } from "@bunnery/jobs/remote";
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

title("requireIsolation: only executors that declare enough");

const secret = "example-secret-not-a-real-one-0123456789";

/** What the worker logged as warnings: the refusals and their reasons. */
const warnings: string[] = [];
const jobs = new BunJobs({
  namespace: exampleNamespace("worker-gateway-isolation"),
  driver: createDriver(exampleDriver()),
  logger: (event) => {
    if (event.level === "warn") warnings.push(event.message);
  },
});
const gateway = createWorkerGateway({
  jobs,
  keys: [{ kid: "2026-12", secret }],
  queues: {
    uploads: {
      pollInterval: 10,
      maxBlock: 20,
      requireIsolation: { boundary: "container", egress: "none" },
    },
  },
});
const app = new BunHttpAdapter();
app.use(gateway.basePath, gateway.router);
gateway.attach(app);
const server = await app.listen(0, "127.0.0.1");
const url = `ws://127.0.0.1:${server.port}${gateway.basePath}/queues/uploads`;

const dialers: RemoteDialer[] = [];
/** Dials with an executor that declares `isolation`, logging into `logged`. */
function dialWith(
  name: string,
  logged: string[],
  isolation?: RemoteExecutorOptions["isolation"],
) {
  const executor = createRemoteExecutor({
    secret,
    name,
    ...(isolation === undefined ? {} : { isolation }),
    onLog: (_level, message) => logged.push(message),
    handlers: { scan: () => ({ clean: true }) },
  });
  const dialer = dialWebSocket(executor, { url });
  dialers.push(dialer);
  return dialer;
}

try {
  step("1. An executor that declares no isolation is refused");
  {
    const logged: string[] = [];
    dialWith("plain-executor", logged);
    await waitFor("the refusal", () =>
      logged.some((line) => line.includes("ISOLATION_REQUIRED")),
    );
    show("the executor logs", logged.at(-1));
    check(
      "it names the code",
      logged.some((line) =>
        line.includes("refused this executor (ISOLATION_REQUIRED)"),
      ),
      logged,
    );
    const reason = warnings.find((line) =>
      line.includes("(ISOLATION_REQUIRED)"),
    );
    show("the worker logs", reason);
    check(
      "the worker's log says what it lacks",
      reason?.includes(
        'requireIsolation is not met: the executor lacks a "container" boundary (it declares "none")',
      ) === true,
      reason,
    );
    check(
      "and that no declaration counts as none",
      reason?.includes("it declares no isolation, which counts as none") ===
        true,
      reason,
    );
  }

  step("2. One that declares too little is refused, naming the shortfall");
  {
    const logged: string[] = [];
    const before = warnings.length;
    dialWith("open-network-executor", logged, {
      boundary: "container",
      perJob: true,
      egress: "open",
    });
    await waitFor("the refusal", () => warnings.length > before);
    const reason = warnings.at(-1);
    show("the worker logs", reason);
    check(
      "egress names what it declares",
      reason?.includes('egress "none" or stricter (it declares "open")') ===
        true,
      reason,
    );
    check(
      "the boundary is enough, so it is not named",
      reason?.includes("boundary") === false,
      reason,
    );
  }

  step("3. One that declares more than required runs the job");
  {
    const logged: string[] = [];
    dialWith("sandboxed-executor", logged, {
      boundary: "gvisor",
      perJob: true,
      egress: "none",
    });
    const uploads = jobs.queue("uploads");
    const job = await uploads.add("scan", { file: "report.pdf" });
    await waitFor(
      "the job completed",
      async () => (await uploads.getJob(job.id))?.state === "completed",
      { timeout: 20_000 },
    );
    const done = await uploads.getJob(job.id);
    show("its result", done?.returnValue);
    checkEqual("it ran", done?.returnValue, { clean: true });
  }

  step("4. What createRemoteExecutor({ isolation }) refuses");
  {
    const refused = (isolation: RemoteExecutorOptions["isolation"]) => {
      try {
        createRemoteExecutor({ secret, handlers: {}, isolation });
        return "accepted";
      } catch (error) {
        return error instanceof ConfigError ? error.message : String(error);
      }
    };
    // Not a fresh literal, as a value read from a config file arrives: a
    // key the executor does not know is refused, never ignored.
    const withNetwork = {
      boundary: "container",
      perJob: true,
      egress: "none",
      network: "none",
    } as const;
    const message = refused(withNetwork);
    show("an unknown key", message);
    check(
      "it names the key and what it takes",
      message.includes(
        'isolation has an unknown key "network": it takes boundary, perJob and egress',
      ),
      message,
    );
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
