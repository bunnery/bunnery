import { readFileSync } from "node:fs";
/**
 * What a `logger` option defaults to, pinned to what the README says.
 *
 * The README's option tables said "no-op" for `BunQueue`, `BunQueueWorker`,
 * `BunJobs` and `BunRunner` while every one of them wrote to the console:
 * `resolveLogger(undefined)` is @bunnery/common's `createLogger()`, a console sink
 * at `info`. The default is deliberate (some records are warnings about the
 * caller's own configuration), so the README moved, and this keeps the two
 * together: a change to either side fails here until the other follows (#1001).
 */
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import {
  BunJobs,
  BunQueue,
  BunRunner,
  createJobsLogger,
  MemoryDriver,
} from "../lib/index";

/** The README, read once. */
const README = readFileSync(new URL("../README.md", import.meta.url), "utf8");

/** What the README's tables must say the default is. */
const DOCUMENTED_DEFAULT = "the console, at `info`";

/** The option tables that carry a `logger` row, by heading. */
const TABLES = [
  "### Queue options",
  "### Worker options",
  "### BunJobs options",
  "### Runner options",
];

/** The `logger` row's default cell in the first table after `heading`. */
function loggerDefaultAfter(heading: string): string | undefined {
  const start = README.indexOf(`\n${heading}\n`);
  expect(start).toBeGreaterThan(-1);
  const rest = README.slice(start + heading.length + 2).split("\n");
  const first = rest.findIndex((line) => line.startsWith("|"));
  for (const line of rest.slice(first)) {
    if (!line.startsWith("|")) {
      break;
    }
    const cells = line
      .slice(1, -1)
      .split(" | ")
      .map((cell) => cell.trim());
    if (cells[0] === "`logger`") {
      return cells[2];
    }
  }
  return undefined;
}

let spies: { mockRestore: () => void }[] = [];

afterEach(() => {
  for (const spy of spies) {
    spy.mockRestore();
  }
  spies = [];
});

/** Captures what reaches `console.warn` and `console.debug` while `run` runs. */
function captureConsole(run: () => void): { warn: string[]; debug: string[] } {
  const seen = { warn: [] as string[], debug: [] as string[] };
  const warn = spyOn(console, "warn").mockImplementation((line: unknown) => {
    seen.warn.push(String(line));
  });
  const debug = spyOn(console, "debug").mockImplementation((line: unknown) => {
    seen.debug.push(String(line));
  });
  spies.push(warn, debug);
  run();
  return seen;
}

describe("the logger option's default", () => {
  it("is documented as the console, at info, in every option table", () => {
    for (const heading of TABLES) {
      expect({ heading, default: loggerDefaultAfter(heading) }).toEqual({
        heading,
        default: DOCUMENTED_DEFAULT,
      });
    }
  });

  it("writes to the console at info and above, as the README says", () => {
    const driver = new MemoryDriver();
    const jobs = new BunJobs({ namespace: "logger-default", driver });
    const queue = new BunQueue("mail", {
      namespace: "logger-default",
      driver,
    });
    const runner = new BunRunner({
      id: "tick",
      namespace: "logger-default",
      file: new URL("./fixtures/handlers/echo.ts", import.meta.url),
      executionMode: "in-process",
      driver,
    });
    // What BunQueueWorker and RunnerController resolve their option through.
    const shared = createJobsLogger(undefined, { namespace: "logger-default" });

    for (const [owner, logger] of [
      ["BunJobs", jobs.logger],
      ["BunQueue", queue.logger],
      ["BunRunner", runner.logger],
      ["createJobsLogger", shared],
    ] as const) {
      expect({ owner, level: logger.level }).toEqual({ owner, level: "info" });
      const seen = captureConsole(() => {
        logger.warn(`${owner} warns`);
        logger.debug(`${owner} debugs`);
      });
      expect({
        owner,
        warned: seen.warn.some((line) => line.includes(`${owner} warns`)),
      }).toEqual({
        owner,
        warned: true,
      });
      expect({ owner, debug: seen.debug }).toEqual({ owner, debug: [] });
    }
  });

  it("is silenced by a sink that drops every record, as the README says", () => {
    const jobs = new BunJobs({
      namespace: "logger-default",
      driver: new MemoryDriver(),
      logger: () => {},
    });
    const seen = captureConsole(() => {
      jobs.logger.warn("dropped");
    });
    expect(seen.warn).toEqual([]);
  });
});
