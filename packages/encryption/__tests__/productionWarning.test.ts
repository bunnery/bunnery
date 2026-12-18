/**
 * `encryptedRoute()` with `required: false` while `NODE_ENV` is `production`
 * logs one warning when it is made: plain requests are then accepted and
 * answered in plain text. Not in development, not with `required: true`, and
 * once for each decryptor however many routes it covers. The warning holds
 * no key and nothing of a request. It goes to the `logger` option when one is
 * given, named `bun-encryption` there too, and to the console when not.
 */
import process from "node:process";
import type { LogEvent } from "@bunnery/common";
import { createTestLogger } from "@bunnery/common";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";

const WARNING =
  "encryptedRoute(): required is false while NODE_ENV is production, so requests that are not encrypted are accepted and answered in plain text. Set required: true once every client encrypts";

const before = process.env.NODE_ENV;
let warn: ReturnType<typeof spyOn<Console, "warn">>;
beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  if (before === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = before;
});

/** The warnings logged since the test began, without their time. */
function warnings(): string[] {
  return warn.mock.calls.map(([line]) => String(line).replace(/^\S+ /, ""));
}

describe("encryptedRoute() with required: false", () => {
  it("warns once in production, when it is made", () => {
    process.env.NODE_ENV = "production";
    const { privateKey } = pair();
    const decryptor = createDecryptor({ keys: privateKey });
    encryptedRoute(decryptor, { required: false });
    expect(warnings()).toEqual([`WARN  [bun-encryption] ${WARNING}`]);
    // Once for the decryptor, however many routes it covers.
    encryptedRoute(decryptor, { required: false });
    encryptedRoute(decryptor, { required: false, maxBytes: 10 });
    expect(warnings()).toHaveLength(1);
    // Another decryptor is another warning.
    encryptedRoute(createDecryptor({ keys: privateKey }), { required: false });
    expect(warnings()).toHaveLength(2);
    // Nothing of the key is in it.
    expect(warn.mock.calls.join("\n")).not.toContain(privateKey.slice(5, 30));
  });

  it("does not warn with required: true, nor outside production", () => {
    const { privateKey } = pair();
    process.env.NODE_ENV = "production";
    encryptedRoute(createDecryptor({ keys: privateKey }));
    encryptedRoute(createDecryptor({ keys: privateKey }), { required: true });
    for (const environment of ["development", "test", undefined]) {
      if (environment === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = environment;
      encryptedRoute(createDecryptor({ keys: privateKey }), {
        required: false,
      });
    }
    expect(warnings()).toEqual([]);
    // Control: the same spy sees the warning once production says so.
    process.env.NODE_ENV = "production";
    encryptedRoute(createDecryptor({ keys: privateKey }), { required: false });
    expect(warnings()).toEqual([`WARN  [bun-encryption] ${WARNING}`]);
  });

  it("does not warn for options it refuses", () => {
    process.env.NODE_ENV = "production";
    const decryptor = createDecryptor({ keys: pair().privateKey });
    expect(() =>
      encryptedRoute(decryptor, { required: false, path: "/x" as never }),
    ).toThrow(TypeError);
    expect(() =>
      encryptedRoute(decryptor, {
        required: false,
        replay: { store: {} as never },
      }),
    ).toThrow(TypeError);
    expect(warnings()).toEqual([]);
  });
});

describe("encryptedRoute()'s logger option", () => {
  it("takes the warning in place of the console, once, under the package's name", () => {
    process.env.NODE_ENV = "production";
    const { privateKey } = pair();
    const decryptor = createDecryptor({ keys: privateKey });
    const { logger, events } = createTestLogger({ name: "app" });
    encryptedRoute(decryptor, { required: false, logger });
    encryptedRoute(decryptor, { required: false, logger });
    expect(
      events.map(({ level, name, message }) => ({ level, name, message })),
    ).toEqual([{ level: "warn", name: "bun-encryption", message: WARNING }]);
    expect(warnings()).toEqual([]);
    // Nothing of the key is in it.
    expect(JSON.stringify(events)).not.toContain(privateKey.slice(5, 30));
  });

  it("takes a console-like object, and a function that takes each record", () => {
    process.env.NODE_ENV = "production";
    const { privateKey } = pair();
    const lines: string[] = [];
    const consoleLike = {
      log: (line: unknown) => lines.push(`log ${String(line)}`),
      warn: (line: unknown) => lines.push(`warn ${String(line)}`),
      error: (line: unknown) => lines.push(`error ${String(line)}`),
    };
    encryptedRoute(createDecryptor({ keys: privateKey }), {
      required: false,
      logger: consoleLike,
    });
    expect(lines.map((line) => line.replace(/^(\w+) \S+ /, "$1 "))).toEqual([
      `warn WARN  [bun-encryption] ${WARNING}`,
    ]);
    const records: LogEvent[] = [];
    encryptedRoute(createDecryptor({ keys: privateKey }), {
      required: false,
      logger: (event) => records.push(event),
    });
    expect(records.map(({ name, message }) => [name, message])).toEqual([
      ["bun-encryption", WARNING],
    ]);
    expect(warnings()).toEqual([]);
  });

  it("logs nothing to it with required: true, nor outside production", () => {
    const { privateKey } = pair();
    const { logger, events } = createTestLogger();
    process.env.NODE_ENV = "production";
    encryptedRoute(createDecryptor({ keys: privateKey }), { logger });
    process.env.NODE_ENV = "development";
    encryptedRoute(createDecryptor({ keys: privateKey }), {
      required: false,
      logger,
    });
    expect(events).toEqual([]);
  });

  it("refuses a value that is not a logger, and warns nowhere", () => {
    process.env.NODE_ENV = "production";
    const decryptor = createDecryptor({ keys: pair().privateKey });
    for (const logger of [null, 42, "warn", true, {}, { warn: "yes" }])
      expect(() =>
        encryptedRoute(decryptor, { required: false, logger: logger as never }),
      ).toThrow(
        new TypeError(
          "logger must be a Logger, a function that takes each record, a console-like object, or a pino, bunyan, winston, consola, log4js, tslog or NestJS logger",
        ),
      );
    expect(warnings()).toEqual([]);
    // Left out, it is the console, as before.
    encryptedRoute(decryptor, { required: false, logger: undefined });
    expect(warnings()).toEqual([`WARN  [bun-encryption] ${WARNING}`]);
  });
});
