/**
 * Two Nest applications: one serves the jobs management API with an
 * encrypted live-events socket, and another service reacts to its failures
 * over that socket, with `connectJobsLive()` of `@bunnery/jobs/api/contract`.
 *
 * ```bash
 * bun 16-encryption/jobs-live-client.ts   # from examples/nest
 * ```
 *
 * - **The API**: `BunJobsApiModule.forRoot({ websocket: { encryption: {
 *   decryptor } } })` ([`modules/jobs-api`](./modules/jobs-api)). Its socket
 *   takes only encrypted clients.
 * - **The watcher** ([`modules/failure-alerts`](./modules/failure-alerts)): a
 *   provider that connects in `onApplicationBootstrap` and closes in
 *   `beforeApplicationShutdown`, sending its token from `createSocket`.
 * - **A restart of the API** closes the socket `1001`; the watcher
 *   reconnects by itself. The new API cannot replay what the old one sent
 *   (a new `epoch`), so the watcher is told of an `epoch-changed` gap once
 *   the new API holds its subscription again, where a real one reads the
 *   failed jobs over HTTP; failures from then on arrive as before.
 * - The proxy between the two reads no queue, job or error.
 */
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { startProxy } from "../../encryption/shared/proxy";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { FailureAlertsModule } from "./modules/failure-alerts/failure-alerts.module";
import { FailureAlertsService } from "./modules/failure-alerts/failure-alerts.service";
import { JobsApiModule } from "./modules/jobs-api/jobs-api.module";
import "reflect-metadata";

title("A Nest service watching an encrypted jobs API");

const keys = generateEncryptionKeys({ id: "nest-jobs" });
const TOKEN = "demo-token-not-a-real-secret";
const driver = new MemoryDriver();
const jobs = new BunJobs({
  namespace: "nest-jobs-live",
  driver,
  publishEvents: true,
});
const worker = jobs.worker<{ to: string }>(
  "mail",
  async (job) => {
    throw new Error(`The mail server refused ${job.data.to}`);
  },
  { concurrency: 1, pollInterval: 25 },
);
const running = worker.run();

/** Starts the API's application on `port` (0 for a free one). */
async function startApi(port = 0) {
  const app = await NestFactory.create(
    JobsApiModule.forRoot(jobs, keys.privateKey, TOKEN),
    new BunHttpAdapter(port),
    { logger: false },
  );
  await app.listen(port);
  return { app, port: Number(new URL(await app.getUrl()).port) };
}

step("The API, behind a proxy");
let api = await startApi();
const proxy = startProxy(`http://127.0.0.1:${api.port}`);

step("The watcher, connecting at bootstrap");
const watcher = await NestFactory.createApplicationContext(
  FailureAlertsModule.forRoot({
    url: `${proxy.url.replace(/^http/, "ws")}/admin/jobs/ws`,
    publicKey: keys.publicKey,
    token: TOKEN,
    queues: ["mail"],
  }),
  { logger: false },
);
await watcher.init();
const alerts = watcher.get(FailureAlertsService);
try {
  await alerts.ready; // the server holds its subscription
  checkEqual("live", alerts.state().state, "live");

  step("A job fails");
  await jobs
    .queue("mail")
    .add("send", { to: "ada@example.com" }, { jobId: "m1", attempts: 1 });
  await waitFor("the alert", () => alerts.alerts.length === 1);
  show("alerts", alerts.alerts);
  checkEqual("the alert", alerts.alerts[0], {
    queue: "mail",
    jobId: "m1",
    message: "The mail server refused ada@example.com",
  });
  check(
    "the proxy read none of it",
    !proxy.saw("ada@example.com") && !proxy.saw('"failed"'),
  );

  step("The API restarts; the watcher reconnects");
  await api.app.close();
  await waitFor("the 1001", () => alerts.state().reason === "going-away");
  show("while the API is down", alerts.state());
  await jobs
    .queue("mail")
    .add("send", { to: "grace@example.com" }, { jobId: "m2", attempts: 1 });
  api = await startApi(api.port);
  // The new API has a new epoch: it cannot replay what the old one sent, so
  // the watcher is told of a gap, and a real one reads the failed jobs over
  // HTTP. The gap comes once the new API holds the subscription (`live`
  // comes earlier, at its greeting), so a job that fails from then on
  // arrives as before.
  await waitFor("told of the gap", () => alerts.gaps.length === 1);
  checkEqual("live again", alerts.state().state, "live");
  await jobs
    .queue("mail")
    .add("send", { to: "alan@example.com" }, { jobId: "m3", attempts: 1 });
  await waitFor("the third alert", () =>
    alerts.alerts.some((alert) => alert.jobId === "m3"),
  );
  checkEqual(
    "still alerting after the restart",
    alerts.alerts.at(-1)?.jobId,
    "m3",
  );
  checkEqual("and told of the gap", alerts.gaps, ["epoch-changed"]);
} finally {
  step("Shutdown: the watcher closes its connection");
  await watcher.close();
  checkEqual("closed", alerts.state().state, "closed");
  await proxy.close();
  await api.app.close();
  await worker.close();
  await running;
  await jobs.close();
}

summary();
