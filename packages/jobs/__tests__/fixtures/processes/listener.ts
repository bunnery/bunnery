import process from "node:process";
import { noopLogger } from "@kingsleyweb/bun-common";
import type { DriverConfig } from "../../../lib/index";
import { BunJobs, BunQueue } from "../../../lib/index";

/**
 * A process whose only work is listening for events: a queue with
 * `subscribe: true` (`LISTEN=queue`), a `JobsNotifier` (`LISTEN=notifier`), or,
 * as the control, a queue that does not subscribe (`LISTEN=none`). It never
 * calls `process.exit` and never awaits at the top level: whether it stays
 * up, and whether it goes away once closed, is what is being tested, and Bun
 * keeps a process alive on a top-level await that never settles, spinning a
 * core (oven-sh/bun#33283).
 *
 * `DB` names a SQLite file; without it the memory driver is used.
 */

const namespace = `listener-${process.pid}`;
const driver: DriverConfig = process.env.DB
  ? { type: "sql", url: `sqlite://${process.env.DB}` }
  : { type: "memory" };
const listen = process.env.LISTEN ?? "queue";

const queue = new BunQueue("mail", {
  namespace,
  driver,
  logger: noopLogger,
  subscribe: listen === "queue",
});
const jobs = new BunJobs({ namespace, driver, logger: noopLogger });

process.once("SIGTERM", () => {
  void Promise.all([queue.close(), jobs.close()]).then(() => {
    console.log(JSON.stringify({ event: "closed" }));
  });
});

void (async () => {
  await queue.connect();
  if (listen === "notifier") {
    const notifier = await jobs.notifier({ queues: ["mail"] });
    notifier.on("event", () => {});
  }
  console.log(JSON.stringify({ event: "listening" }));
})();
