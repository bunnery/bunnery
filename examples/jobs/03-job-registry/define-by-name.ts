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
 * does for any string, with `job.data` typed by its schema:
 *
 * - the job runs on the registry worker beside the typed definitions;
 * - `definitions()` lists it as a `RuntimeJobDefinition`, whose `visit()`
 *   hands the definition, with its own types, to a function that works for
 *   any of them;
 * - `options.schema` checks the data where a job is added and before the
 *   handler runs, as `define()`'s does;
 * - defining a name again replaces the definition;
 * - it refuses what `define()` refuses: an empty name, a bad `concurrency`.
 */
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

/** What an audit job carries, checked by its schema. */
const Audit = z.object({ action: z.string().min(1) });
/** What a reindex job carries, checked by its schema. */
const Reindex = z.object({ index: z.string() });

/** One handler found at run time, as a framework would read it. */
interface Discovered<TData> {
  /** The job's name. */
  name: string;
  /** What checks its data. */
  schema: z.ZodType<TData>;
  /** Its attempts. */
  attempts: number;
}

/** Handlers found at run time, each with its own schema. */
const audit: Discovered<z.infer<typeof Audit>> = {
  name: "audit",
  schema: Audit,
  attempts: 3,
};
const reindex: Discovered<z.infer<typeof Reindex>> = {
  name: "reindex",
  schema: Reindex,
  attempts: 1,
};

title("defineByName: names known at run time");

const jobs = new BunJobs<Jobs>({
  namespace: exampleNamespace("define-by-name"),
  driver: exampleDriver(),
});
/** What each handler saw, in order. */
const seen: string[] = [];

/** The attempts a name was defined with, declared or defined by name. */
function attemptsOf(wanted: string): number | undefined {
  return jobs.definitions().find(({ name }) => name === wanted)?.options
    .attempts;
}

jobs.define("welcome", (job) => {
  seen.push(`welcome:${job.data.to}`);
});

/* ------------------------------------------------------------------ */
step("Each discovered name, defined beside the typed one");

/** Defines one discovered handler: its data typed by its own schema. */
function defineDiscovered<TData>({
  name,
  schema,
  attempts,
}: Discovered<TData>): void {
  jobs.defineByName(
    name,
    (job) => {
      // `job.data` is the schema's output, checked before the handler ran.
      seen.push(`${name}:${JSON.stringify(job.data)}`);
    },
    { attempts, schema: { data: schema } },
  );
}
defineDiscovered(audit);
defineDiscovered(reindex);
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

/* ------------------------------------------------------------------ */
step("definitions() lists them as visitor entries");

const auditEntry = jobs.definitions().find(({ name }) => name === "audit");
check(
  "a name defined at run time has visit()",
  auditEntry !== undefined && "visit" in auditEntry,
);
if (auditEntry !== undefined && "visit" in auditEntry) {
  // The visitor gets the definition with its own types, whatever they are.
  checkEqual(
    "visit() hands back the definition",
    auditEntry.visit((definition) => definition.name),
    "audit",
  );
}
const welcome = jobs.definitions().find(({ name }) => name === "welcome");
check(
  "a declared one is a plain definition",
  welcome !== undefined && !("visit" in welcome),
);

await jobs.start();
try {
  // The registry queue, viewed with the audit job's own payload type: what
  // its schema takes, so the schema is what checks it.
  const registry = jobs.queue<z.input<typeof Audit>, void>("jobs");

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
