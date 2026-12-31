/**
 * A summoner's isolation in the jobs UI: what a provider declares, on its
 * card on the **Providers** screen and on a queue's Summon panel, and what a
 * queue's policy requires (`requireIsolation`), in the panel's Policy block.
 * In a real browser, against a real `createJobsApi`.
 *
 * ```bash
 * bun 06-browser/summon-isolation.ts
 * EXAMPLE_DRIVER=postgres EXAMPLE_POSTGRES_URL=postgres://… bun 06-browser/summon-isolation.ts
 * EXAMPLE_BROWSER=0 bun 06-browser/summon-isolation.ts   # skip on purpose
 * ```
 *
 * Like the other browser examples it drives headless Chrome through
 * `Bun.WebView` and **skips** (prints `skipped:` and exits 0) when there is
 * no `Bun.WebView`, no Chrome, or Chrome will not start.
 *
 * The provider is "Cirrus", made up, written with `defineComputeProvider`.
 * Its config says which isolation it declares, so three instances of it
 * declare three things: a MicroVM per job with restricted network access, a
 * container shared by a unit's jobs, and nothing. Nothing is summoned: every
 * trigger is off. Summoning needs a backend another process can reach, so on
 * the memory driver this runs on a temporary SQLite file.
 *
 * What it shows:
 *
 * - **A provider card names what it declares**, in words: the boundary,
 *   whether each job has its own, and the network access. One that declares
 *   nothing reads "Not declared, so none is promised".
 * - **The Summon panel shows the same declaration** (`summon-isolation`) for
 *   the queue's summoner.
 * - **The Policy block names what the queue requires**
 *   (`summon-policy-require-isolation`): the weakest boundary accepted
 *   ("a virtual machine or MicroVM", since a MicroVM meets `"vm"`), then one
 *   per job and the most open network access, when the policy asks for them.
 *   A string `requireIsolation` is a boundary alone; no requirement reads
 *   "none", tagged "default", since the policy left it unset.
 */
import type {
  SummonCapabilities,
  SummonIsolation,
} from "@bunnery/jobs/provider";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi, JOBS_API_ACTIONS } from "@bunnery/jobs";
import {
  COMPUTE_PROVIDER_API,
  defineComputeProvider,
  toStandardSchema,
} from "@bunnery/jobs/provider";
import { jobsUi } from "@bunnery/ui/jobs";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { chromeOrSkip, openView, waitForSelector } from "../shared/browser";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { poll } from "./helpers/page";

// Decide whether to skip before printing anything: run-all.ts recognises a
// skip by the output *starting* with `skipped:`.
const chromePath = chromeOrSkip();

/* --- the provider: its config names the isolation it declares ------- */

/** Cirrus's config: the isolation it declares, if any. */
interface CirrusConfig {
  /** What the platform keeps apart; absent, it declares nothing. */
  isolation?: SummonIsolation;
}

/** What Cirrus declares it can do, isolation aside. */
const CAPABILITIES: SummonCapabilities = {
  style: "launch",
  dedupe: { kind: "none" },
  passes: "argv",
  bootBudgetMs: 30_000,
  shutdown: { signal: "SIGTERM", graceMs: 10_000 },
  maxLifetimeMs: null,
  enforcesLifetime: false,
};

const cirrus = defineComputeProvider<CirrusConfig, CirrusConfig>({
  name: "bun-jobs-provider-cirrus",
  version: "1.0.0",
  kind: "cirrus",
  displayName: "Cirrus",
  apiVersion: {
    core: COMPUTE_PROVIDER_API.core,
    summon: COMPUTE_PROVIDER_API.summon,
  },
  config: toStandardSchema<CirrusConfig, CirrusConfig>((input) => ({
    value: input ?? {},
  })),
  summon: (config) => ({
    capabilities:
      config.isolation === undefined
        ? CAPABILITIES
        : { ...CAPABILITIES, isolation: config.isolation },
    summon: () => Promise.resolve({ status: "started", handles: [] }),
  }),
});

// Held to the end: the provider registry keeps each instance by a WeakRef.
const held = [
  cirrus({
    isolation: { boundary: "microvm", perJob: true, egress: "restricted" },
  }), // ~1
  cirrus({
    isolation: { boundary: "container", perJob: false, egress: "open" },
  }), // ~2
  cirrus({}), // ~3: declares nothing
] as const;
const [sealed, shared, silent] = held;
await Promise.all(held.map((provider) => provider.ready));

/** An instance's id: `name@version~n`, the nth instance of it in this process. */
const idOf = (n: number) => `bun-jobs-provider-cirrus@1.0.0~${n}`;

/** Every trigger off: nothing here summons anything. */
const NO_TRIGGERS = { onAdd: false, events: false, poll: false } as const;

const jobs = new BunJobs({
  namespace: exampleNamespace("examples-ui-summon-isolation"),
  driver: crossProcessDriver(),
  logger: noopLogger,
  summon: {
    // Asks for a VM-class boundary per job with restricted network access
    // at most: a MicroVM per job with restricted access meets it.
    untrusted: {
      summoner: sealed,
      requireIsolation: { boundary: "vm", perJob: true, egress: "restricted" },
      triggers: NO_TRIGGERS,
    },
    // A boundary alone, the string form.
    reports: {
      summoner: shared,
      requireIsolation: "container",
      triggers: NO_TRIGGERS,
    },
    // No requirement, and a summoner that declares nothing.
    exports: { summoner: silent, triggers: NO_TRIGGERS },
  },
});
for (const queue of ["untrusted", "reports", "exports"]) {
  await jobs.queue(queue).add("render", {});
}

/* --- the server: one API and its UI --------------------------------- */

const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  authorize: () => true,
  // The provider screen needs the opt-in `providers.read`.
  actions: [...JOBS_API_ACTIONS],
  logger: noopLogger,
});
const ui = jobsUi({ api, basePath: "/jobs", logger: noopLogger });
const app = new BunHttpAdapter(0, { logger: noopLogger });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
await app.listen(0);
const origin = app.url.replace(/\/$/, "");
// Build the bundle before the browser asks.
await (await fetch(`${origin}${ui.basePath}`)).arrayBuffer();

/** Winds everything down; safe to call more than once. */
async function shutdown(view?: Bun.WebView): Promise<void> {
  view?.close();
  await app.close();
  await api.close();
  await jobs.purge();
  await jobs.close();
}

const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, shutdown);

title("A summoner's isolation, declared and required, in Chrome");
show("Chrome", chromePath);
show("serving", `${origin}${ui.basePath}/providers`);

/** Opens `path` under the UI and waits for `selector`. */
async function open(path: string, selector: string): Promise<boolean> {
  await view.navigate(`${origin}${ui.basePath}${path}`);
  return view.evaluate<boolean>(waitForSelector(selector));
}

/**
 * Page-side: the value of the row labelled `label` inside `scope`, its hint
 * left out, once it is there; `null` after the deadline.
 */
function rowValue(scope: string, label: string): string {
  return poll(
    `(() => {
      const root = document.querySelector(${JSON.stringify(scope)});
      if (!root) return null;
      for (const row of root.querySelectorAll(".kv-row")) {
        if (row.querySelector("dt").textContent.trim() !== ${JSON.stringify(label)}) continue;
        const value = row.querySelector("dd");
        return (value.firstChild ? value.firstChild.textContent : "").trim();
      }
      return null;
    })()`,
  );
}

/** Page-side: the trimmed text of `selector`, once it is not empty. */
function textWhen(selector: string): string {
  return poll(
    `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() || null`,
  );
}

try {
  /* ---------------------------------------------------------------- */
  step("The Providers screen: each card names what its provider declares");

  check(
    "the Providers screen shows the three cards",
    await open("/providers", `[data-testid="provider-${idOf(3)}"]`),
    pageConsole,
  );
  const cards: [number, string][] = [
    [1, "MicroVM, one per job, restricted network access"],
    [2, "Container, shared by a unit's jobs, open network access"],
    [3, "Not declared, so none is promised"],
  ];
  for (const [n, expected] of cards) {
    const declared = await view.evaluate<string | null>(
      rowValue(`[data-testid="provider-${idOf(n)}"]`, "Isolation"),
    );
    show(`~${n}`, declared);
    checkEqual(`card ~${n}'s Isolation row`, declared, expected);
  }

  /* ---------------------------------------------------------------- */
  step(
    "A queue's Summon panel: the summoner's declaration, and the policy's requirement",
  );

  const panels: [string, string, string][] = [
    [
      "untrusted",
      "MicroVM, one per job, restricted network access",
      "a virtual machine or MicroVM, one per job, restricted network access at most",
    ],
    [
      "reports",
      "Container, shared by a unit's jobs, open network access",
      "a container or stronger",
    ],
    // Left unset: the Policy block tags the value as the default.
    ["exports", "Not declared, so none is promised", "none default"],
  ];
  for (const [queue, declared, required] of panels) {
    check(
      `${queue}' Summon panel shows its policy`,
      await open(
        `/queues/${queue}?panel=summon`,
        '[data-testid="summon-policy-require-isolation"]',
      ),
      pageConsole,
    );
    const seen = [
      await view.evaluate<string | null>(
        textWhen('[data-testid="summon-isolation"]'),
      ),
      await view.evaluate<string | null>(
        textWhen('[data-testid="summon-policy-require-isolation"]'),
      ),
    ];
    show(queue, seen);
    checkEqual(
      `${queue}: what its summoner declares, then what its policy requires`,
      seen,
      [declared, required],
    );
  }
  checkEqual(
    "the Policy block's row is labelled Isolation required",
    await view.evaluate<string | null>(
      rowValue('[data-testid="summon-policy"]', "Isolation required"),
    ),
    "none default",
  );

  // Read last, so every instance stays referenced for the whole run.
  checkEqual("every instance is still held", held.length, 3);
} catch (error) {
  console.log(`page console:\n${pageConsole.join("\n")}`);
  throw error;
} finally {
  await shutdown(view);
}

summary();
