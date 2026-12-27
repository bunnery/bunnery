import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  BunJobs,
  ConfigError,
  JobDataValidationError,
  MemoryDriver,
} from "../lib/index";
import { testNamespace, waitFor } from "./helpers";

/**
 * `defineByName()`: a definition under a name known only at run time, on a
 * context of any job map, as a framework module registers the handlers it
 * discovers. It does what `define()` does.
 */

/** The job map of the typed context below. */
interface AppJobs {
  /** A declared job. */
  welcome: { data: { email: string }; result: string };
}

const contexts: BunJobs<AppJobs>[] = [];

afterEach(async () => {
  await Promise.allSettled(contexts.map((jobs) => jobs.close()));
  contexts.length = 0;
});

/** A typed context on its own memory driver, tracked for cleanup. */
function makeJobs(): BunJobs<AppJobs> {
  const jobs = new BunJobs<AppJobs>({
    namespace: testNamespace("by-name"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  contexts.push(jobs);
  return jobs;
}

/** The payload of the reports defined by a runtime name below. */
interface Report {
  /** The month reported on. */
  month: string;
}

/** The payload of the invoices defined by a runtime name below. */
interface Invoice {
  /** The invoice's total. */
  total: number | string;
}

/** A name only known at run time, as a decorator's metadata gives it. */
function discovered(name: string): string {
  return name;
}

/** The names `jobs.definitions()` lists, as plain strings. */
function definedNames(jobs: BunJobs<AppJobs>): string[] {
  return jobs.definitions().map((entry): string => entry.name);
}

describe("defineByName()", () => {
  it("defines a job by a runtime name on a typed context, and the registry worker runs it", async () => {
    const jobs = makeJobs();
    const seen: Report[] = [];
    const name = discovered("discovered-report");
    expect(
      jobs.defineByName<Report, string>(
        name,
        async (job) => {
          seen.push(job.data);
          return "done";
        },
        { attempts: 4 },
      ),
    ).toBe(jobs);

    expect(definedNames(jobs)).toEqual([name]);
    expect(jobs.definitions()[0]?.options.attempts).toBe(4);

    await jobs.start({ pollInterval: 5, maxBlock: 10 });
    await jobs.queue<Report, string>("jobs").add(name, { month: "2026-12" });
    await waitFor(() => seen.length === 1, { timeout: 8_000 });
    expect(seen).toEqual([{ month: "2026-12" }]);
  }, 20_000);

  it("checks the data with the schema, where a job is added", async () => {
    const jobs = makeJobs();
    jobs.defineByName(discovered("invoice"), async () => "sent", {
      schema: { data: z.object({ total: z.number() }) },
    });
    await expect(
      jobs.queue<Invoice, string>("jobs").add("invoice", { total: "twelve" }),
    ).rejects.toBeInstanceOf(JobDataValidationError);
    const ok = await jobs
      .queue<Invoice, string>("jobs")
      .add("invoice", { total: 12 });
    expect(ok.data).toEqual({ total: 12 });
  });

  it("replaces a definition of the same name, as define() does", () => {
    const jobs = makeJobs();
    jobs.defineByName(discovered("sync"), async () => "first", { attempts: 2 });
    jobs.defineByName(discovered("sync"), async () => "second", {
      attempts: 7,
    });
    expect(definedNames(jobs).filter((name) => name === "sync")).toHaveLength(
      1,
    );
    const attempts = jobs.definitions().map((entry) => entry.options.attempts);
    expect(attempts).toEqual([7]);
  });

  it("lists the job as a visitor entry, which hands the definition back with its handler", async () => {
    const jobs = makeJobs();
    const handler = async (job: { data: Report }): Promise<string> =>
      job.data.month;
    jobs.defineByName<Report, string>(discovered("monthly"), handler);
    const [entry] = jobs.definitions();
    expect(entry !== undefined && "visit" in entry).toBe(true);
    if (entry === undefined || !("visit" in entry)) return;
    expect(
      entry.visit((definition) => Object.is(definition.handler, handler)),
    ).toBe(true);
    expect(entry.visit((definition) => definition.name)).toBe("monthly");
    // Not data: the entry serialises as a definition always has.
    expect(Object.keys(entry)).not.toContain("visit");
    expect(JSON.stringify(entry)).not.toContain("visit");
  });

  it("is a declared entry again once define() replaces it", () => {
    const jobs = makeJobs();
    jobs.defineByName<{ email: string }, string>(
      discovered("welcome"),
      async () => "by name",
    );
    expect("visit" in (jobs.definitions()[0] ?? {})).toBe(true);
    jobs.define("welcome", async (job) => job.data.email);
    const [entry] = jobs.definitions();
    expect(entry !== undefined && "visit" in entry).toBe(false);
  });

  it("refuses what define() refuses: an empty name, a bad concurrency", () => {
    const jobs = makeJobs();
    expect(() =>
      jobs.defineByName(discovered(""), async () => undefined),
    ).toThrow(ConfigError);
    expect(() =>
      jobs.defineByName(discovered("x"), async () => undefined, {
        concurrency: 0,
      }),
    ).toThrow(/concurrency for "x" must be a whole number of at least 1/);
  });
});
