/**
 * Adding the app's schedules on every start, with `immediately`.
 *
 * ```bash
 * bun 04-scheduling/schedules-on-every-start.ts
 * ```
 *
 * An app that adds its schedules each time it starts adds the same keyed
 * series again and again. That is safe: the series is updated, and its next
 * occurrence is scheduled once, whatever the number of starts or producers.
 *
 * `immediately: true` runs the series once when it is *created*, then follows
 * the schedule. A start that finds the series already stored does not run it
 * again: the report below runs once at the first start, not once per
 * restart. Remove the series and it is created afresh, running at once.
 */
import { BunQueue, BunQueueWorker, createDriver } from "@bunnery/jobs";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { checkEqual, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Adding the app's schedules on every start");

const driver = createDriver(exampleDriver());
const namespace = exampleNamespace("on-start");
const queue = new BunQueue<{ start: number }, string>("reports", {
  namespace,
  driver,
});

/** What the app does at each start: add its schedules. */
async function addSchedules(start: number) {
  return await queue.add(
    "hourly-report",
    { start },
    { repeat: { every: "1 hour", key: "hourly-report", immediately: true } },
  );
}

const runs: number[] = [];
const worker = new BunQueueWorker<{ start: number }, string>(
  "reports",
  async (job) => {
    runs.push(job.data.start);
    return "sent";
  },
  { namespace, driver, pollInterval: 10 },
);
void worker.run();

/* ------------------------------------------------------------------ */
step("the first start creates the series, which runs at once");

const first = await addSchedules(1);
show("first occurrence due in (ms)", first.runAt - Date.now());
await waitFor("the first run", () => runs.length === 1);
checkEqual("it ran once", runs, [1]);

/* ------------------------------------------------------------------ */
step("three restarts add the same series again");

const later = [];
for (const start of [2, 3, 4]) {
  later.push(await addSchedules(start));
}
await Bun.sleep(200);
show(
  "next occurrence due in (min)",
  Math.round((later[2].runAt - Date.now()) / 60_000),
);
checkEqual(
  "no restart runs it again; the next run is an hour from the first",
  [runs, later[2].runAt > Date.now() + 59 * 60_000],
  [[1], true],
);
const [series] = await queue.listRepeatables();
checkEqual("the series carries the last start's data", series?.data, {
  start: 4,
});

/* ------------------------------------------------------------------ */
step("removed, the series is created afresh: it runs at once again");

await queue.removeRepeatable("hourly-report");
await addSchedules(5);
await waitFor("the run after re-creating", () => runs.length === 2);
checkEqual("it ran at once", runs, [1, 5]);

await worker.close();
await queue.removeRepeatable("hourly-report");
await queue.close();
await driver.purge(namespace);
await driver.close();

summary();
