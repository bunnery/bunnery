/**
 * The Summon panel when the provider is at its own ceiling, in a real
 * browser: the `at-capacity` outcome, the "At capacity until" row, and what
 * "Summon now…" does about it, against a real `createJobsApi` and a summoner
 * configured in this process.
 * Drives headless Chrome; skips visibly without it.
 *
 * ```bash
 * bun 06-browser/summon-at-capacity.ts
 * ```
 *
 * The summoner is made up and starts nothing that runs. Summoning needs a
 * backend another process can reach, so on the memory driver this runs on a
 * temporary SQLite file.
 *
 * The points that are easy to get wrong:
 *
 * - **At capacity is not a failure.** The Last outcome reads "At capacity",
 *   the failures stay at 0 and the attempt's budget is given back; the
 *   panel adds an "At capacity until" row, the provider's `retryAfterMs`
 *   ahead.
 * - **"Skip the cooldown", ticked when the dialog opens, also lifts the
 *   ceiling's hold**, for an operator who has just raised the platform's
 *   limit: the provider is asked again.
 * - **With it unticked, "Summon now…" respects the hold**: the toast says
 *   "Nothing summoned: the provider is at its own ceiling", and the
 *   provider is not called.
 * - **A start does not clear the hold.** The row stays until its time
 *   passes or "Reset…" clears it, so later automatic checks still wait.
 */
import type { SummonRequest } from "@bunnery/jobs";
import type { SummonResult } from "@bunnery/jobs/provider";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import {
  BunJobs,
  createJobsApi,
  defineSummoner,
  JOBS_API_ACTIONS,
} from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { button, chromeOrSkip, openView, textOf } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { gone, poll, toast } from "./helpers/page";

title("The Summon panel at the provider's ceiling (at-capacity)");

/** How long the platform asks to be left alone once full, in ms. */
const RETRY_AFTER_MS = 600_000;

/** Whether the platform is full: an operator raises its limit in step 3. */
let full = true;
/** Every request the platform was sent. */
const calls: SummonRequest[] = [];

const summoner = defineSummoner({
  kind: "example-full-account",
  invoke: (request: SummonRequest): Promise<SummonResult> => {
    calls.push(request);
    return Promise.resolve(
      full
        ? {
            status: "at-capacity",
            reason: "AccountUnitLimit",
            retryAfterMs: RETRY_AFTER_MS,
          }
        : { status: "started", handles: [`unit-${calls.length}`] },
    );
  },
});

const jobs = new BunJobs({
  namespace: exampleNamespace("summon-at-capacity-ui"),
  driver: crossProcessDriver(),
  logger: noopLogger,
  summon: {
    renders: {
      summoner,
      // Nothing summons by itself: every attempt here is a press.
      triggers: { onAdd: false, events: false, poll: false },
      // No cooldown, so the only hold "Skip the cooldown" lifts is the ceiling's.
      cooldown: 0,
      budget: { perHour: 5, perDay: 20 },
    },
  },
});
await jobs.queue("renders").add("render", { page: 1 });

const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  // queues.summon is an opt-in action: "Summon now…" needs it.
  actions: [...JOBS_API_ACTIONS],
  authorize: () => true,
});
const ui = jobsUi({ api, basePath: "/jobs", logger: noopLogger });
const app = new BunHttpAdapter();
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
await app.listen(0);
const origin = `http://127.0.0.1:${app.server!.port}`;

const chromePath = chromeOrSkip();
const pageConsole: string[] = [];
const shutdown = async () => {
  await app.close();
  await jobs.close();
};
const view = await openView(chromePath, pageConsole, shutdown);

/** The Summon panel. */
const PANEL = '[data-testid="queue-summon"]';
/** The open dialog. */
const DIALOG = "dialog[open]";

/**
 * Presses "Summon now…", sets "Skip the cooldown" (ticked when the dialog
 * opens) to `skipCooldown`, and confirms.
 */
async function summonNow(skipCooldown: boolean): Promise<boolean> {
  const opened = await view.evaluate<boolean>(
    button(PANEL, "Summon now…", true),
  );
  if (!opened) return false;
  const set = await view.evaluate<boolean | null>(
    poll(`(() => {
      for (const label of document.querySelectorAll("${DIALOG} label")) {
        if (label.textContent.trim() !== "Skip the cooldown") continue;
        const box = document.getElementById(label.htmlFor);
        if (!box) return null;
        if (box.checked !== ${skipCooldown}) box.click();
        return box.checked === ${skipCooldown} ? true : null;
      }
      return null;
    })()`),
  );
  if (set !== true) return false;
  return view.evaluate<boolean>(button(DIALOG, "Summon now", true));
}

try {
  await view.navigate(`${origin}/jobs/queues/renders?panel=summon`);
  checkEqual(
    "the panel opens with no attempt yet",
    await view.evaluate<string | null>(textOf('[data-testid="summon-last"]')),
    "None yet",
  );

  /* ---------------------------------------------------------------- */
  step("1. Summon now (Skip the cooldown ticked, as it opens): at-capacity");

  const before = Date.now();
  check("Summon now… pressed and confirmed", await summonNow(true));
  const first = await view.evaluate<[string, string] | null>(
    toast("At capacity"),
  );
  show("toast", first);
  check(
    'the toast names the outcome: "At capacity: attempt …"',
    first?.[0].startsWith("At capacity: attempt ") === true,
    first,
  );
  checkEqual(
    "Last outcome reads At capacity, with the provider's reason",
    await view.evaluate<boolean | null>(
      poll(`(() => {
        const text = document.querySelector('[data-testid="summon-last"]')?.textContent ?? "";
        return text.includes("At capacity") ? text.includes("— AccountUnitLimit") : null;
      })()`),
    ),
    true,
  );
  checkEqual(
    "the At capacity until row shows, and the failures stay at 0",
    await view.evaluate<[boolean, string | null]>(`(async () => [
      Boolean(document.querySelector('[data-testid="summon-capacity"]')),
      document.querySelector('[data-testid="summon-failures"]')?.textContent.trim() ?? null,
    ])()`),
    [true, "0"],
  );
  const status = await jobs.summonController("renders").status();
  check(
    "capacityUntil is the provider's retryAfterMs ahead",
    status.capacityUntil !== undefined &&
      status.capacityUntil >= before + RETRY_AFTER_MS &&
      status.capacityUntil <= Date.now() + RETRY_AFTER_MS,
    status.capacityUntil,
  );
  checkEqual("the attempt's budget was given back", status.budget?.hour, 0);
  checkEqual("the provider was asked once", calls.length, 1);

  /* ---------------------------------------------------------------- */
  step("2. Summon now, Skip the cooldown unticked: held back");

  check(
    "Summon now… pressed, Skip the cooldown unticked, confirmed",
    await summonNow(false),
  );
  const held = await view.evaluate<[string, string] | null>(
    toast("Nothing summoned"),
  );
  checkEqual(
    "the toast says why",
    held?.[0],
    "Nothing summoned: the provider is at its own ceiling",
  );
  checkEqual("the provider was not called", calls.length, 1);

  /* ---------------------------------------------------------------- */
  step("3. The limit is raised: Summon now with Skip the cooldown");

  full = false;
  check(
    "Summon now… pressed, Skip the cooldown left ticked, confirmed",
    await summonNow(true),
  );
  const started = await view.evaluate<[string, string] | null>(
    toast("Started"),
  );
  show("toast", started);
  check(
    'the toast: "Started: attempt …"',
    started?.[0].startsWith("Started: attempt ") === true,
    started,
  );
  checkEqual("the provider was asked again", calls.length, 2);
  checkEqual(
    "the At capacity until row is still there: a start does not clear it",
    await view.evaluate<boolean>(
      poll(`(() => {
        const last = document.querySelector('[data-testid="summon-last"]')?.textContent ?? "";
        if (!last.includes("Started")) return null;
        return Boolean(document.querySelector('[data-testid="summon-capacity"]'));
      })()`),
    ),
    true,
  );

  /* ---------------------------------------------------------------- */
  step("4. Reset… clears the hold");

  check(
    "Reset… pressed and confirmed",
    (await view.evaluate<boolean>(button(PANEL, "Reset…", true))) &&
      (await view.evaluate<boolean>(button(DIALOG, "Reset", true))),
  );
  check(
    "the At capacity until row is gone",
    await view.evaluate<boolean>(gone('[data-testid="summon-capacity"]')),
  );
  checkEqual(
    "and the controller agrees",
    (await jobs.summonController("renders").status()).capacityUntil,
    undefined,
  );
  check(
    "no CSP violation",
    !pageConsole.some((line) => line.includes("Content Security Policy")),
    pageConsole,
  );
} finally {
  view.close();
  await shutdown();
}

summary();
