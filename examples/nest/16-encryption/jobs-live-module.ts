/**
 * `BunJobsLiveModule` and `@OnJobsLiveEvent()` of `@bunnery/nest/jobs`: a
 * Nest service that pages someone for each failed job of another service's
 * jobs API, over its encrypted live socket.
 *
 * ```bash
 * bun 16-encryption/jobs-live-module.ts   # from examples/nest
 * ```
 *
 * `jobs-live-client.ts` builds the same watcher by hand. Here the module does
 * it ([`modules/failure-pager`](./modules/failure-pager)):
 *
 * - **`forRootAsync`** builds `connectJobsLive()`'s options from injected
 *   configuration: the address, the public key (`encryptor`) and a bearer
 *   token sent by `createSocket`.
 * - **`@OnJobsLiveEvent([channel], { events: ["failed"] })`** on a provider's
 *   method is a subscription, made at bootstrap before the client connects.
 * - **A handler that rejects is logged,** and the other handlers and the
 *   socket go on.
 * - **`@InjectJobsLive()`** gives the client: its state, and `position()`,
 *   which the service saves when it stops. Started again with it as
 *   `resumeFrom`, it pages for what failed while it was down.
 * - The proxy between the two reads no queue, job or error.
 */
import type { LoggerService } from "@nestjs/common";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { BunJobs, MemoryDriver } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { startProxy } from "../../encryption/shared/proxy";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import { FailurePagerModule } from "./modules/failure-pager/failure-pager.module";
import { FailurePagerService } from "./modules/failure-pager/failure-pager.service";
import { JobsApiModule } from "./modules/jobs-api/jobs-api.module";
import "reflect-metadata";

title("A Nest service paging for an encrypted jobs API's failures");

const keys = generateEncryptionKeys({ id: "nest-jobs" });
const TOKEN = "demo-token-not-a-real-secret";
const jobs = new BunJobs({
  namespace: "nest-jobs-live-module",
  driver: new MemoryDriver(),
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
/** Adds a mail job that fails at once. */
const send = (jobId: string, to: string) =>
  jobs.queue("mail").add("send", { to }, { jobId, attempts: 1 });

step("The API, behind a proxy");
const api = await NestFactory.create(
  JobsApiModule.forRoot(jobs, keys.privateKey, TOKEN),
  new BunHttpAdapter(0),
  { logger: false },
);
await api.listen(0);
const proxy = startProxy(await api.getUrl());
const config = {
  url: `${proxy.url.replace(/^http/, "ws")}/admin/jobs/ws`,
  publicKey: keys.publicKey,
  token: TOKEN,
};

/** What the pager's application logged at `error`. */
const errors: string[] = [];
const logger: LoggerService = {
  log: () => {},
  warn: () => {},
  error: (message: unknown) => errors.push(String(message)),
};

step("The pager, connecting at bootstrap");
let pager = await NestFactory.createApplicationContext(
  FailurePagerModule.forRoot(config),
  { logger },
);
let service = pager.get(FailurePagerService);
try {
  // The decorated methods' subscription is the module's own; a second hold
  // of the same channel and filter shares it, and is `ready` with it.
  const probe = service.live.subscribe([jobsLiveChannels.queue("mail")], {
    events: ["failed"],
  });
  await probe.ready;
  probe.unsubscribe();
  checkEqual("live", service.live.snapshot().state, "live");

  step("A job fails: a page, and the buggy handler logged");
  await send("m1", "ada@example.com");
  await waitFor("the page", () => service.pages.length === 1);
  show("pages", service.pages);
  checkEqual("the page", service.pages, [
    { jobId: "m1", message: "The mail server refused ada@example.com" },
  ]);
  await waitFor("the logged error", () => errors.length === 1);
  checkEqual("the rejecting handler, logged", errors, [
    "FailurePagerService.audit failed on a failed event: the audit log is down (m1)",
  ]);
  check(
    "the proxy read none of it",
    !proxy.saw("ada@example.com") && !proxy.saw('"failed"'),
  );

  step("The pager stops, saving its position; two jobs fail meanwhile");
  const saved = service.live.position();
  show("saved", saved);
  await pager.close();
  checkEqual("closed at shutdown", service.live.snapshot().state, "closed");
  await send("m2", "grace@example.com");
  await send("m3", "alan@example.com");
  await waitFor(
    "both failed",
    async () => (await jobs.queue("mail").count("dead")) === 3,
  );

  step("Started again from it: it pages for what it missed");
  pager = await NestFactory.createApplicationContext(
    FailurePagerModule.forRoot(config, saved),
    { logger },
  );
  service = pager.get(FailurePagerService);
  await waitFor("both pages", () => service.pages.length === 2);
  checkEqual(
    "m2 and m3, replayed by the server",
    service.pages.map((page) => page.jobId),
    ["m2", "m3"],
  );
} finally {
  await pager.close();
  await proxy.close();
  await api.close();
  await worker.close();
  await running;
  await jobs.close();
}

summary();
