/**
 * A backend the app cannot reach at start-up: `await jobs.start()` rejects.
 *
 * ```bash
 * bun 06-failures/backend-unreachable.ts
 * ```
 *
 * `jobs.start()` resolves once its worker is ready: connected to the
 * backend, its queue created. When the backend cannot be reached (a wrong
 * URL, a server that is down, a SQLite file in a directory that does not
 * exist), it rejects with the driver's `DriverError`, so start-up code can
 * report it and exit, rather than serving on while a worker that never
 * started brings the process down later. Nothing is left running, and a
 * later `start()` tries again.
 */
import { BunJobs, DriverError } from "@bunnery/jobs";
import { join } from "node:path";
import process from "node:process";
import { exampleDriver, exampleNamespace, tempDir } from "../shared/backend";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("A backend the app cannot reach at start-up");

/* ------------------------------------------------------------------ */
step("start() on a SQLite file in a directory that does not exist");

const missing = join(tempDir("unreachable"), "no-such-dir", "jobs.sqlite");
const down = new BunJobs({
  namespace: exampleNamespace("unreachable"),
  driver: { type: "sql", url: missing },
  logger: () => {},
});
down.define("sendEmail", async () => "sent");

const unhandled: unknown[] = [];
process.on("unhandledRejection", (reason) => unhandled.push(reason));

let refused: unknown;
try {
  await down.start();
} catch (error) {
  // What start-up code does with it: report, and exit non-zero.
  refused = error;
}
show(
  "start() rejected with",
  refused instanceof DriverError
    ? `${refused.name} (${refused.driver}, ${refused.operation}): ${refused.message}`
    : refused,
);
check(
  "start() rejects with the driver's DriverError",
  refused instanceof DriverError,
);
await Bun.sleep(100);
checkEqual("and nothing is left to reject unhandled later", unhandled, []);
await down.close();

/* ------------------------------------------------------------------ */
step("A reachable backend: start() resolves once the worker is ready");

const jobs = new BunJobs({
  namespace: exampleNamespace("reachable"),
  driver: exampleDriver(),
});
let sent = 0;
jobs.define("sendEmail", async () => {
  sent++;
  return "sent";
});
const worker = await jobs.start({ pollInterval: 10 });
const job = await jobs.now("sendEmail", { to: "ada@example.com" });
const result = await new Promise<unknown>((resolve) => {
  worker.on("completed", (done, value) => {
    if (done.id === job.id) {
      resolve(value);
    }
  });
});
checkEqual("its job runs", [result, sent], ["sent", 1]);
await jobs.purge();
await jobs.close();

summary();
