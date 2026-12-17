/**
 * `pgTextArray`: the array literal's text, character for character. That a
 * server reads each one back as the array given is the round trip in
 * `sqlSuite.ts` ("a text[] literal reads back as the array it was made from").
 */
import { describe, expect, test } from "bun:test";
import { pgTextArray } from "../../lib/drivers/pg-array";

describe("pgTextArray", () => {
  const cases: readonly (readonly [string, (string | null)[], string])[] = [
    ["no elements", [], "{}"],
    ["plain words, quoted all the same", ["a", "b"], '{"a","b"}'],
    ["the empty string", [""], '{""}'],
    ["null, and the word", [null, "NULL", "null"], '{NULL,"NULL","null"}'],
    ["commas and braces", ["a,b", "{a}", "{}"], '{"a,b","{a}","{}"}'],
    ["a double quote", ['a"b'], String.raw`{"a\"b"}`],
    ["a backslash", ["a\\b", "\\"], String.raw`{"a\\b","\\"}`],
    ["both, next to each other", ['\\"'], String.raw`{"\\\""}`],
    ["a single quote, as it is", ["it's"], `{"it's"}`],
    ["white space", [" a ", "\t", "\n"], '{" a ","\t","\n"}'],
    ["non-ASCII", ["é", "日本", "🙂"], '{"é","日本","🙂"}'],
    ["a replacement pattern", ["$&", "$1"], '{"$&","$1"}'],
  ];
  for (const [label, values, literal] of cases) {
    test(label, () => {
      expect(pgTextArray(values)).toBe(literal);
    });
  }
});
