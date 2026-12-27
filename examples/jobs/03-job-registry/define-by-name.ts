/**
 * `jobs.defineByName()`: a job whose name is known only at run time, on a
 * typed context, with its data checked by a schema.
 *
 * ```bash
 * bun 03-job-registry/define-by-name.ts
 * ```
 *
 * A framework that reads job names from decorators or a config file cannot
 * call `define()` on a `BunJobs<Jobs>`: `define()` takes only the names the
 * map declares. `defineByName(name, handler, options?)` does what `define()`
 * does for any string, with `job.data` typed `unknown`:
 *
 * - the job runs on the registry worker beside the typed definitions;
 * - `options.schema` checks the data where a job is added and before the
 *   handler runs, as `define()`'s does;
 * - defining a name again replaces the definition;
 * - it refuses what `define()` refuses: an empty name, a bad `concurrency`.
 */
import type { Job } from "@bunnery/jobs";
import { BunJobs, ConfigError, JobDataValidationError } from "@bunnery/jobs";
import { z } from "zod";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { exampleDriver, exampleNamespace } from "../shared/backend";
import { step, title, waitFor } from "../shared/console";

/** The names this service declares at compile time. */
interface Jobs {
  /** A typed job: the recipient in, nothing out. */
  welcome: { data: { to: string }; result: void };
}

/** Handlers found at run time, as a framework would read them. */
const discovered = [
  {
    name: "audit",
    schema: z.object({ action: z.string().min(1) }),
    attempts: 3,
  },
  {
    name: "reindex",
    schema: z.object({ index: z.string() }),
    attempts: 1,
  },
];

title("defineByName: names known at run time");

const jobs = new BunJobs<Jobs>({
  namespace: exampleNamespace("define-by-name"),
  driver: exampleDriver(),
});
/** What each handler saw, in order. */
const seen: string[] = [];

/**
 * The attempts a name was defined with. `definitions()` on a typed context
 * names the declared jobs, so the name is read as a plain string here: a name
 * defined at run time is in the list as well.
 */
function attemptsOf(wanted: string): number | undefined {
  for (const { name, options } of jobs.definitions()) {
    const defined: string = name;
    if (defined === wanted) {
      return options.attempts;
    }
  }
  return undefined;
}

jobs.define("welcome", (job) => {
  seen.push(`welcome:${job.data.to}`);
});

/* ------------------------------------------------------------------ */
step("Each discovered name, defined beside the typed one");

for (const { name, schema, attempts } of discovered) {
  jobs.defineByName(
    name,
    (job: Job<unknown, unknown>) => {
      // `job.data` is `unknown`: the schema checked it before the handler ran.
      seen.push(`${name}:${JSON.stringify(job.data)}`);
    },
    { attempts, schema: { data: schema } },
  );
}
checkEqual(
  "definitions() lists all three, with their options",
  jobs
    .definitions()
    .map(({ name, options }): [string, number | undefined] => [
      name,
      options.attempts,
    ])
    .toSorted(([a], [b]) => a.localeCompare(b)),
  [
    ["audit", 3],
    ["reindex", 1],
    ["welcome", undefined],
  ],
);

await jobs.start();
try {
  // The registry queue without the job map: names known at run time.
  const registry = jobs.queue<unknown, unknown>("jobs");

  /* ---------------------------------------------------------------- */
  step("They run on the registry worker");

  await jobs.now("welcome", { to: "ada@example.com" });
  await registry.add("audit", { action: "sign-in" });
  await waitFor("both jobs", () => seen.length === 2);
  check("the typed handler ran", seen.includes("welcome:ada@example.com"));
  check(
    "the handler defined by name ran",
    seen.includes('audit:{"action":"sign-in"}'),
  );

  /* ---------------------------------------------------------------- */
  step("The schema checks what is added");

  await checkRejects(
    "an empty action is refused where it is added",
    () => registry.add("audit", { action: "" }),
    { name: JobDataValidationError.name },
  );

  /* ---------------------------------------------------------------- */
  step("Defining a name again replaces it");

  jobs.defineByName("reindex", async () => undefined, { attempts: 5 });
  checkEqual("the second definition's options win", attemptsOf("reindex"), 5);

  /* ---------------------------------------------------------------- */
  step("What define() refuses, it refuses");

  await checkRejects(
    "an empty name",
    () => jobs.defineByName("", async () => undefined),
    { name: ConfigError.name },
  );
  await checkRejects(
    "a concurrency below 1",
    () => jobs.defineByName("x", async () => undefined, { concurrency: 0 }),
    { name: ConfigError.name },
  );
} finally {
  await jobs.close();
}
summary();
