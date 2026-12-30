import { describe, expect, it } from "bun:test";
import { readAddOptions } from "../lib/queue/BunQueue";
import { ConfigError } from "../lib/shared/errors";

// The options argument of `add()` and `now()`, as an untyped caller may pass
// it: the overloads type it, and this reader refuses what they would not.
describe("readAddOptions", () => {
  it("answers no options for undefined, and the object itself otherwise", () => {
    expect(readAddOptions(undefined)).toBeUndefined();
    const options = { priority: 3 };
    expect(readAddOptions(options)).toBe(options);
  });

  it("refuses a value that is not an object, naming its type", () => {
    for (const [value, type] of [
      [5, "number"],
      ["fast", "string"],
      [null, "null"],
      [[1], "array"],
    ] as const) {
      let caught: Error | undefined;
      try {
        readAddOptions(value);
      } catch (error) {
        if (error instanceof Error) {
          caught = error;
        }
      }
      expect(caught, `options ${String(value)}`).toBeInstanceOf(ConfigError);
      expect(caught?.message).toBe("A job's options must be an object");
      expect(
        caught instanceof ConfigError ? caught.context : undefined,
      ).toEqual({ type });
    }
  });
});
