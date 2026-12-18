/**
 * `encryptedRoute()` with `required: false` while `NODE_ENV` is `production`
 * logs one warning when it is made: plain requests are then accepted and
 * answered in plain text. Not in development, not with `required: true`, and
 * once for each decryptor however many routes it covers. The warning holds
 * no key and nothing of a request.
 */
import process from "node:process";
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
