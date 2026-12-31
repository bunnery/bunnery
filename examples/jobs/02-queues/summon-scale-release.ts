/**
 * The release to zero of a scale-style summoner, and the rules that guard
 * it: what a refused release does, when none is tried, and why no unit is
 * summoned while one is in flight.
 *
 * ```bash
 * bun 02-queues/summon-scale-release.ts
 * ```
 *
 * A scale-style summoner (`style: "scale"`, a pool or a service whose count
 * is set) is released to zero once its queues have been idle for
 * `scaleDown.after`. The release is a call to the platform like a summon,
 * and can fail like one. Summoning needs a backend another process can
 * reach, so on the memory driver this runs on a temporary SQLite file.
 *
 * The points that are easy to get wrong:
 *
 * - **A refused release opens the circuit at once**: an `auth` or
 *   `misconfigured` `ProviderError` is recorded as `release:<code>`,
 *   announced as a `summon` event with no attempt id, and told to
 *   `onSummonFailed`, as a summon's would be.
 * - **No release while the circuit is open**: it would fail as the summons
 *   did. After `circuit.resetAfter` one release is tried.
 * - **No summon while a release is in flight**: the unit it started would
 *   be stopped by that release as it boots, so a check meanwhile is skipped
 *   as `pending`.
 * - **Any other failure is thrown** by the check, and counts nothing.
 */
import type {
  JobsDriver,
  SummonCheckResult,
  SummonEventPayload,
  SummonFailure,
} from "@bunnery/jobs";
import { createTestLogger } from "@bunnery/common";
import {
  BunQueue,
  createDriver,
  defineSummoner,
  ProviderError,
  SummonController,
} from "@bunnery/jobs";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";

title("Releasing a scale-style summoner to zero, and what guards it");

const driver: JobsDriver = createDriver(crossProcessDriver());
await driver.connect();
/** What the controllers log, collected rather than printed. */
const { logger, events: logged } = createTestLogger();

/** How long the circuit stays open here, in ms. */
const RESET_AFTER = 1_500;

/** A check's outcome, or `skipped <reason>`. */
const said = (result: SummonCheckResult): string =>
  result.action === "summoned"
    ? result.outcome
    : result.action === "skipped"
      ? `skipped ${result.reason}`
      : result.action;

/** What the platform does with the next release. */
let answer: "ok" | "auth" | "hang" | "crash" = "ok";
/** How many releases reached the platform. */
let releases = 0;
/** How many summons reached the platform. */
let summons = 0;
/** Lets a hanging release finish. */
let finishRelease: () => void = () => {};

/** A scale-style summoner: sets a pool's count, then back to zero. */
const summoner = defineSummoner({
  kind: "example-pool",
  style: "scale",
  invoke: () => {
    summons += 1;
    return Promise.resolve({ status: "started", handles: ["pool"] });
  },
  release: async () => {
    releases += 1;
    if (answer === "auth") {
      throw new ProviderError("the platform refused the key", "auth", {
        platformCode: "401",
      });
    }
    if (answer === "crash") throw new Error("the platform's API is down");
    if (answer === "hang") {
      await new Promise<void>((resolve) => {
        finishRelease = resolve;
      });
    }
  },
});

const namespace = exampleNamespace("summon-scale-release");
const failures: SummonFailure[] = [];
const controllers: SummonController[] = [];

/** A controller on `renders`, with every trigger off. */
function controller(): SummonController {
  const built = new SummonController({
    driver,
    logger,
    namespace,
    queue: "renders",
    summoner,
    triggers: { onAdd: false, events: false, poll: false },
    cooldown: 0,
    backoff: { initial: 1, max: 1 },
    circuit: { resetAfter: RESET_AFTER },
    // No idle time required: the release follows as soon as the queue is
    // idle and the attempt has settled.
    scaleDown: { after: 0 },
    // The attempt here never registers: lost, and off the pending list, soon.
    bootBudget: 300,
    onSummonFailed: (failure) => {
      failures.push(failure);
    },
  });
  controllers.push(built);
  return built;
}

const heard: SummonEventPayload[] = [];
const listener = new BunQueue("renders", {
  namespace,
  driver,
  logger,
  subscribe: true,
});
listener.on("summon", (event) => heard.push(event));
await listener.connect();
const queue = new BunQueue("renders", { namespace, driver, logger });

try {
  step("1. Set to one for a waiting job; released once the queue is idle");
  const pool = controller();
  const job = await queue.add("render", {});
  checkEqual("the job raises the count", said(await pool.check()), "started");
  await queue.remove(job.id);
  await waitFor(
    "the release, once the attempt has settled",
    async () => said(await pool.check()) === "released",
  );
  checkEqual("one release reached the platform", releases, 1);

  step("2. A release refused with auth opens the circuit at once");
  // Summon again so there is something to release.
  const again = await queue.add("render", {});
  checkEqual(
    "summoned again",
    said(await pool.check({ force: true })),
    "started",
  );
  await queue.remove(again.id);
  answer = "auth";
  await waitFor("the refused release", async () => {
    await pool.check();
    return releases === 2;
  });
  const status = await pool.status();
  show("last", status.last);
  check(
    "the circuit is open",
    status.circuitOpenUntil !== undefined &&
      status.circuitOpenUntil > Date.now(),
    status,
  );
  checkEqual(
    "recorded as release:<code>, with no attempt id",
    [status.last?.id, status.last?.outcome, status.last?.detail],
    ["", "failed", "release:PROVIDER_AUTH"],
  );
  await waitFor("the summon event", () =>
    heard.some((event) => event.detail === "release:PROVIDER_AUTH"),
  );
  check(
    "announced as a summon event with no attempt id",
    heard.some(
      (event) =>
        event.id === "" &&
        event.outcome === "failed" &&
        event.detail === "release:PROVIDER_AUTH",
    ),
    heard,
  );
  check(
    "told to onSummonFailed",
    failures.some((failure) => failure.detail === "release:PROVIDER_AUTH"),
    failures,
  );
  check(
    "logged as one error",
    logged.filter(
      (event) =>
        event.level === "error" &&
        event.message.includes("refused the release to zero"),
    ).length === 1,
    logged.map((event) => event.message),
  );

  step("3. No release while the circuit is open; one after resetAfter");
  answer = "ok";
  const held = releases;
  checkEqual("a check while it is open", said(await pool.check()), "none");
  checkEqual("tried no release", releases, held);
  await waitFor(
    "the trial release after resetAfter",
    async () => said(await pool.check()) === "released",
  );
  checkEqual("one release was tried, and taken", releases, held + 1);

  step("4. No summon while a release is in flight");
  const next = await queue.add("render", {});
  checkEqual("summoned", said(await pool.check({ force: true })), "started");
  await queue.remove(next.id);
  answer = "hang";
  const inFlight = (async () => {
    // Waits for the attempt to settle, then hangs in the platform's call.
    for (;;) {
      const result = await pool.check();
      if (said(result) === "released") return;
      await Bun.sleep(20);
    }
  })();
  await waitFor("the release to start", () => releases === held + 2);
  const other = controller();
  const waiting = await queue.add("render", {});
  const before = summons;
  checkEqual(
    "another controller's check meanwhile",
    said(await other.check({ force: true })),
    "skipped pending",
  );
  checkEqual("summoned nothing", summons, before);
  finishRelease();
  await inFlight;
  checkEqual(
    "once the release is done, the job is summoned for",
    said(await other.check({ force: true })),
    "started",
  );
  await queue.remove(waiting.id);

  step("5. Any other failure is thrown, and counts nothing");
  answer = "crash";
  const crashed = controller();
  await waitFor("the attempt to settle", async () => {
    try {
      await crashed.check();
    } catch {
      return true;
    }
    return false;
  });
  const after = await crashed.status();
  check(
    "the circuit stays closed",
    after.circuitOpenUntil === undefined ||
      after.circuitOpenUntil <= Date.now(),
    after,
  );
  await checkRejects(
    "the next check throws the platform's error",
    () => crashed.check(),
    {
      message: /the platform's API is down/,
    },
  );
} finally {
  answer = "ok";
  finishRelease();
  for (const one of controllers) await one.close().catch(() => {});
  await listener.close();
  await queue.close();
  await driver.close();
}

summary();
