/**
 * `fromWinston` against the real winston: an `Error` logged through it
 * reaches winston's `json` format with its message and stack, where it used
 * to print as `"error": {}` (bunnery/bunnery#1423). winston is a development
 * dependency of the repository; without it installed, the suite skips and
 * says so.
 */
import { describe, expect, it } from "bun:test";
import { fromWinston } from "../lib/logging";

/** The part of winston this test uses. */
interface WinstonModule {
  createLogger: (options: {
    format: unknown;
    transports: unknown[];
  }) => Parameters<typeof fromWinston>[0];
  format: ((
    transform: (info: Record<string | symbol, unknown>) => unknown,
  ) => () => unknown) & {
    combine: (...formats: unknown[]) => unknown;
    json: () => unknown;
  };
  transports: { Console: new (options: { silent: boolean }) => unknown };
}

// A specifier in a variable, so the check does not need winston's types.
const specifier = "winston";
const winston = await import(specifier).then(
  (module: { default?: WinstonModule } & WinstonModule) =>
    module.default ?? module,
  () => undefined,
);

describe.skipIf(winston === undefined)(
  `fromWinston on the real winston${winston === undefined ? " (winston is not installed: skipped)" : ""}`,
  () => {
    it("prints a logged Error's message and stack through format.json()", () => {
      const w = winston as WinstonModule;
      const lines: string[] = [];
      const capture = w.format((info) => {
        lines.push(String(info[Symbol.for("message")]));
        return info;
      });
      const logger = w.createLogger({
        format: w.format.combine(w.format.json(), capture()),
        transports: [new w.transports.Console({ silent: true })],
      });

      fromWinston(logger).error("payment failed", {
        error: new Error("timed out"),
        orderId: "o-1",
      });

      expect(lines).toHaveLength(1);
      const record = JSON.parse(lines[0] ?? "{}") as {
        message: string;
        orderId: string;
        error: { name: string; message: string; stack: string };
      };
      expect(record.message).toBe("payment failed");
      expect(record.orderId).toBe("o-1");
      expect(record.error.name).toBe("Error");
      expect(record.error.message).toBe("timed out");
      expect(record.error.stack).toContain("Error: timed out");
    });
  },
);
