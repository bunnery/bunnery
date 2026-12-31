import { describe, expect, test } from "bun:test";
import { readReply, replyList, replyText } from "../lib/drivers/redis/replies";

describe("Redis replies", () => {
  test("readReply keeps scalars, nil, arrays and maps", () => {
    expect(readReply("a")).toBe("a");
    expect(readReply(3)).toBe(3);
    expect(readReply(3n)).toBe(3n);
    expect(readReply(true)).toBe(true);
    expect(readReply(null)).toBeNull();
    expect(readReply(undefined)).toBeNull();
    expect(readReply(["a", [1, null], { f: "v" }])).toEqual([
      "a",
      [1, null],
      { f: "v" },
    ]);
  });

  test("readReply refuses what no Redis reply can be", () => {
    expect(() => readReply(() => 1)).toThrow(TypeError);
    expect(() => readReply(Symbol("x"))).toThrow(TypeError);
    expect(() => readReply([1, () => 1])).toThrow(TypeError);
    expect(() => readReply({ f: Symbol("x") })).toThrow(TypeError);
  });

  test("replyList answers an array as it is and anything else empty", () => {
    expect(replyList(["a", 1])).toEqual(["a", 1]);
    expect(replyList("a")).toEqual([]);
    expect(replyList(null)).toEqual([]);
    expect(replyList(undefined)).toEqual([]);
  });

  test("replyText spells scalars and answers nil, arrays and maps as null", () => {
    expect(replyText("a")).toBe("a");
    expect(replyText(12)).toBe("12");
    expect(replyText(12n)).toBe("12");
    expect(replyText(false)).toBe("false");
    expect(replyText(null)).toBeNull();
    expect(replyText(undefined)).toBeNull();
    expect(replyText(["a"])).toBeNull();
    expect(replyText({ f: "v" })).toBeNull();
  });
});
