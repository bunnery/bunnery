/**
 * The internal readers of better-auth's own objects (`lib/read.ts`): each
 * value of another kind reads as absent, and a call to a method better-auth
 * does not have is refused by name, never made.
 */
import { describe, expect, test } from "bun:test";
import {
  callMethod,
  callMethodSync,
  hasMethod,
  readFlag,
  readMember,
  readObjects,
  readStringAt,
  readStrings,
  readStringsAt,
} from "../lib/read";

describe("the readers", () => {
  test("read each kind, and anything else as absent", () => {
    const record = {
      name: "ada",
      count: 3,
      on: true,
      nested: { id: "n1" },
      list: ["a", 1, "b", null],
      objects: [{ id: "x" }, "y", null, { id: "z" }],
    };
    expect(readStringAt(record, "name")).toBe("ada");
    expect(readStringAt(record, "count")).toBeUndefined();
    expect(readStringAt(undefined, "name")).toBeUndefined();
    expect(readFlag(record, "on")).toBe(true);
    expect(readFlag(record, "name")).toBeUndefined();
    expect(readMember(record, "nested")).toEqual({ id: "n1" });
    expect(readMember(record, "name")).toBeUndefined();
    expect(readStringsAt(record, "list")).toEqual(["a", "b"]);
    expect(readStringsAt(record, "name")).toEqual([]);
    expect(readStrings("a,b")).toEqual([]);
    expect(readObjects(record.objects)).toEqual([{ id: "x" }, { id: "z" }]);
    expect(readObjects(record)).toEqual([]);
  });

  test("a method is called on its object and its answer read; a missing one is refused by name", async () => {
    const target = {
      factor: 2,
      double(value: number) {
        return value * this.factor;
      },
      async later(value: string) {
        return { value };
      },
    };
    expect(hasMethod(target, "double")).toBe(true);
    expect(hasMethod(target, "factor")).toBe(false);
    expect(hasMethod(undefined, "double")).toBe(false);
    expect(
      callMethodSync("here()", target, "double", [], (answer) =>
        typeof answer === "number" ? answer : -1,
      ),
    ).toBeNaN();
    expect(
      await callMethod("here()", target, "later", ["x"], (answer) =>
        readStringAt(readMember({ answer }, "answer"), "value"),
      ),
    ).toBe("x");
    expect(() =>
      callMethodSync("here()", target, "factor", [], () => null),
    ).toThrow("here(): better-auth has no factor() here");
    await expect(
      callMethod("here()", undefined, "later", [], () => null),
    ).rejects.toThrow("here(): better-auth has no later() here");
  });
});
