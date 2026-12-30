/**
 * The readers for what drivers read back from outside the program
 * (`lib/core/wire.ts`): each answers the shape it checks, and anything else
 * reads as `undefined` (or throws, for a tag list), never trusted. Every
 * accepted case has a malformed twin as its negative control.
 */
import { describe, expect, it } from "bun:test";
import type { BusMessage } from "../../lib/core/types";
import {
  deliverBusText,
  deliverBusValue,
  errorCode,
  parseTags,
  readBusMessage,
  readLockBody,
  readStampBody,
  readStringArray,
} from "../../lib/core/wire";

describe("readStringArray", () => {
  it("copies an array of strings", () => {
    const given = ["a", "b"];
    const read = readStringArray(given);
    expect(read).toEqual(["a", "b"]);
    expect(read).not.toBe(given);
  });
  it("refuses anything else", () => {
    for (const value of [["a", 1], "a", { 0: "a" }, null, undefined]) {
      expect(readStringArray(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});

describe("readBusMessage", () => {
  const good: BusMessage = {
    type: "set",
    namespace: "ns",
    at: 5,
    keys: ["k"],
    origin: "o",
  };
  it("reads a well-formed message", () => {
    expect(readBusMessage(good)).toEqual(good);
    expect(readBusMessage({ type: "clear", namespace: "ns", at: 1 })).toEqual({
      type: "clear",
      namespace: "ns",
      at: 1,
    });
  });
  it("refuses an unknown type, a missing namespace, a non-finite at, or ill-typed members", () => {
    for (const value of [
      { ...good, type: "explode" },
      { ...good, namespace: 3 },
      { type: "set", at: 5 },
      { ...good, at: Number.NaN },
      { ...good, at: "5" },
      { ...good, keys: ["k", 2] },
      { ...good, tags: "t" },
      { ...good, origin: 1 },
      null,
      [good],
    ]) {
      expect(readBusMessage(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});

describe("deliverBusText and deliverBusValue", () => {
  /** What one delivery called. */
  const deliver = (text: string): string[] => {
    const calls: string[] = [];
    deliverBusText(
      text,
      (message: BusMessage) => calls.push(`message:${message.type}`),
      () => calls.push("gap"),
    );
    return calls;
  };
  it("hands a readable message on", () => {
    expect(deliver('{"type":"delete","namespace":"ns","at":1}')).toEqual([
      "message:delete",
    ]);
  });
  it("reports JSON it cannot read as a gap", () => {
    expect(deliver('{"type":"delete","at":1}')).toEqual(["gap"]);
  });
  it("skips text that is not JSON", () => {
    expect(deliver("not json")).toEqual([]);
  });
  it("reads a parsed value the same way", () => {
    const calls: string[] = [];
    const onMessage = (message: BusMessage): void => {
      calls.push(message.type);
    };
    deliverBusValue({ type: "clear", namespace: "n", at: 2 }, onMessage, () =>
      calls.push("gap"),
    );
    deliverBusValue({ type: "clear" }, onMessage, () => calls.push("gap"));
    expect(calls).toEqual(["clear", "gap"]);
  });
});

describe("readStampBody and readLockBody", () => {
  it("read their bodies", () => {
    expect(readStampBody({ at: 1, until: 2 })).toEqual({ at: 1, until: 2 });
    expect(readLockBody({ owner: "o", expiresAt: 3 })).toEqual({
      owner: "o",
      expiresAt: 3,
    });
  });
  it("refuse a body missing a field or with one ill-typed", () => {
    for (const value of [{ at: 1 }, { at: 1, until: "2" }, null, 7]) {
      expect(readStampBody(value), JSON.stringify(value)).toBeUndefined();
    }
    for (const value of [
      { owner: "o" },
      { owner: 1, expiresAt: 3 },
      { owner: "o", expiresAt: Infinity },
      null,
    ]) {
      expect(readLockBody(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});

describe("parseTags", () => {
  it("reads a stored tag list", () => {
    expect(parseTags('["a","b"]')).toEqual(["a", "b"]);
    expect(parseTags("[]")).toEqual([]);
  });
  it("throws on text that is not JSON, and on JSON that is not a list of strings", () => {
    expect(() => parseTags("[")).toThrow(SyntaxError);
    expect(() => parseTags('{"a":1}')).toThrow(TypeError);
    expect(() => parseTags('["a",1]')).toThrow(
      "a stored tag list is not an array of strings",
    );
  });
});

describe("errorCode", () => {
  it("answers a string or number code", () => {
    expect(errorCode(Object.assign(new Error("x"), { code: "EEXIST" }))).toBe(
      "EEXIST",
    );
    expect(errorCode({ code: 1205 })).toBe(1205);
  });
  it("answers nothing for no code, or a code of another type", () => {
    expect(errorCode(new Error("x"))).toBeUndefined();
    expect(errorCode({ code: { nested: 1 } })).toBeUndefined();
    expect(errorCode("EEXIST")).toBeUndefined();
    expect(errorCode(null)).toBeUndefined();
  });
});
