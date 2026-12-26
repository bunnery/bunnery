/**
 * @bunnery/common's `fromNestLogger` (and `resolveLogger`) over a real Nest
 * `Logger` with a context of its own, as `BunJobsModule`'s default
 * `new Logger("BunJobs")`: a named child's record reaches Nest's output once,
 * under the logger's own context, with the name in its fields (#1432).
 */
import type { LoggerService } from "@nestjs/common";
import { fromNestLogger, resolveLogger } from "@bunnery/common";
import { ConsoleLogger, Logger } from "@nestjs/common";
import { afterEach, describe, expect, it } from "bun:test";

/** What Nest's console printer was asked to print, one entry per call. */
const printed: unknown[][] = [];

/** A console printer that records instead of writing. */
class Recording extends ConsoleLogger implements LoggerService {
  override warn(message: unknown, ...rest: unknown[]): void {
    printed.push([message, ...rest]);
  }
}

afterEach(() => {
  printed.length = 0;
  Logger.overrideLogger(new ConsoleLogger());
});

/** Nest's printer, as ConsoleLogger reads its arguments: the messages, then a trailing context. */
function lines(): { context: unknown; messages: unknown[] }[] {
  return printed.map((args) => {
    const last = args.at(-1);
    return typeof last === "string" && args.length > 1
      ? { context: last, messages: args.slice(0, -1) }
      : { context: undefined, messages: args };
  });
}

describe("fromNestLogger over a Nest Logger with its own context", () => {
  for (const [label, adapt] of [
    ["fromNestLogger", fromNestLogger],
    ["resolveLogger", resolveLogger],
  ] as const) {
    it(`${label}: a named record is one message, under the logger's context`, () => {
      Logger.overrideLogger(new Recording());
      const logger = adapt(new Logger("BunJobs"));
      logger.child({}, { name: "jobs:orders" }).warn("live events stopped", {
        a: 1,
      });
      expect(lines()).toEqual([
        {
          context: "BunJobs",
          messages: ["live events stopped", { a: 1, name: "jobs:orders" }],
        },
      ]);
    });
  }

  it("a Nest Logger without a context takes the name as its context, as before", () => {
    Logger.overrideLogger(new Recording());
    fromNestLogger(new Logger())
      .child({}, { name: "jobs" })
      .warn("three: named", { a: 1 });
    expect(lines()).toEqual([
      { context: "jobs", messages: ["three: named", { a: 1 }] },
    ]);
  });
});
