import { describe, expect, it } from "bun:test";
import type { JsonValue } from "../lib/index";
import { parseJson } from "../lib/index";

describe("parseJson", () => {
  it("answers what JSON.parse answers, typed as a JsonValue", () => {
    for (const text of [
      '{"a":[1,"x",null,true]}',
      "[]",
      '"s"',
      "1.5",
      "null",
    ]) {
      const value: JsonValue = parseJson(text);
      expect(value).toEqual(JSON.parse(text));
    }
  });

  it("keeps an own __proto__ key as data, as JSON.parse does", () => {
    const value = parseJson('{"__proto__":{"polluted":true}}');
    expect(
      typeof value === "object" &&
        value !== null &&
        Object.hasOwn(value, "__proto__"),
    ).toBe(true);
    expect(Reflect.get({}, "polluted")).toBeUndefined();
  });

  it("passes the reviver to JSON.parse, innermost first", () => {
    const seen: string[] = [];
    const value = parseJson('{"a":{"b":2},"c":3}', function (key, member) {
      seen.push(key);
      return typeof member === "number" ? member * 10 : member;
    });
    expect(value).toEqual({ a: { b: 20 }, c: 30 });
    expect(seen).toEqual(["b", "a", "c", ""]);
  });

  it("throws JSON.parse's SyntaxError for text that is not JSON", () => {
    expect(() => parseJson("{")).toThrow(SyntaxError);
  });
});
