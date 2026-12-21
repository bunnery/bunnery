import { jsonClone } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import { copyJson } from "../lib/drivers/json-copy";
import { BunQueue, MemoryDriver } from "../lib/index";
import { testNamespace } from "./helpers";

/** A small seeded generator, so a failing case can be run again. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Keys that could reach a prototype or an accessor, among ordinary ones. */
const KEYS = [
  "a",
  "b",
  "",
  "0",
  "10",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "hasOwnProperty",
  "length",
  "then",
];

/** JSON text of a random value; as text, so `__proto__` is an own key. */
function jsonText(next: () => number, depth = 0): string {
  const pick = Math.floor(next() * (depth > 4 ? 5 : 8));
  const length = Math.floor(next() * 5);
  switch (pick) {
    case 0:
      return "null";
    case 1:
      return String(next() > 0.5);
    case 2:
      return JSON.stringify((next() - 0.5) * 1e6);
    case 3:
    case 4:
      return JSON.stringify(["", "text", "ünï\u2028", '"quoted"'][length % 4]);
    case 5:
      return `[${Array.from({ length }, () => jsonText(next, depth + 1)).join(",")}]`;
    default:
      return `{${Array.from({ length }, () => `${JSON.stringify(KEYS[Math.floor(next() * KEYS.length)])}:${jsonText(next, depth + 1)}`).join(",")}}`;
  }
}

/** Every object and array under `value`, itself included. */
function nested(value: unknown, found = new Set<object>()): Set<object> {
  if (typeof value === "object" && value !== null) {
    found.add(value);
    for (const key of Object.keys(value)) {
      nested(Object.getOwnPropertyDescriptor(value, key)!.value, found);
    }
  }
  return found;
}

describe("copyJson", () => {
  it("gives what jsonClone gives, sharing nothing with the value", () => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const next = random(seed);
    for (let i = 0; i < 3_000; i++) {
      const text = jsonText(next);
      const value = JSON.parse(text) as unknown;
      const copy = copyJson(value);
      const label = `seed ${seed}, case ${i}: ${text}`;
      // The text covers the order of the keys and an own `__proto__` key too.
      expect(JSON.stringify(copy), label).toBe(JSON.stringify(value));
      const originals = nested(value);
      for (const object of nested(copy)) {
        expect(originals.has(object), label).toBe(false);
        expect(Object.getPrototypeOf(object), label).toBe(
          Array.isArray(object) ? Array.prototype : Object.prototype,
        );
      }
    }
  });

  it("keeps a __proto__ key as data, at any depth", () => {
    const value = JSON.parse(
      '{"__proto__":{"admin":true},"in":[{"__proto__":{"admin":true}}]}',
    ) as { in: object[]; admin?: boolean };
    const copy = copyJson(value);
    expect(copy.admin).toBeUndefined();
    expect((copy.in[0] as { admin?: boolean }).admin).toBeUndefined();
    expect(Object.hasOwn(copy, "__proto__")).toBe(true);
    expect(Object.hasOwn(copy.in[0], "__proto__")).toBe(true);
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
  });

  it("ignores an enumerable key somebody added to Object.prototype", () => {
    // eslint-disable-next-line no-extend-native -- the pollution under test, undone below
    Object.defineProperty(Object.prototype, "planted", {
      value: { x: 1 },
      enumerable: true,
      configurable: true,
    });
    try {
      expect(Object.hasOwn(copyJson({ a: { b: 1 } }), "planted")).toBe(false);
    } finally {
      delete (Object.prototype as { planted?: unknown }).planted;
    }
  });

  it("copies a value nested deeper than it walks itself", () => {
    const depth = 2_000;
    const text = `${'{"a":['.repeat(depth)}1${"]}".repeat(depth)}`;
    const value = jsonClone<unknown, unknown>(JSON.parse(text));
    const copy = copyJson(value);
    expect(JSON.stringify(copy)).toBe(text);
    const originals = nested(value);
    expect([...nested(copy)].some((object) => originals.has(object))).toBe(
      false,
    );
  });
});

describe("the memory driver's copies", () => {
  it("share nothing between the stored job, a claim and two reads", async () => {
    const driver = new MemoryDriver();
    const q = { ns: testNamespace("json-copy"), queue: "work" };
    const queue = new BunQueue<{ list: { n: number }[]; when: unknown }>(
      "work",
      { namespace: q.ns, driver },
    );
    const added = await queue.add(
      "a",
      { list: [{ n: 1 }], when: new Date(0) },
      { backoff: { type: "fixed", delay: 1_000 }, attempts: 3 },
    );
    const now = Date.now();
    const claimed = await driver.claimJob(q, {
      token: "t",
      workerId: "w",
      lockMs: 10_000,
      now,
    });
    await driver.failJob(
      q,
      added.id,
      "t",
      { name: "Error", message: "no" },
      { retry: true, runAt: now + 60_000 },
      now,
      5,
    );
    const first = await driver.getJob(q, added.id);
    const second = await driver.getJob(q, added.id);
    const listed = await driver.getJobs(q, [added.id]);

    expect(first?.data).toEqual({
      list: [{ n: 1 }],
      when: "1970-01-01T00:00:00.000Z",
    });
    expect(first?.stacktrace).toHaveLength(1);
    expect(second).toEqual(first);
    expect(listed[0]).toEqual(first);
    const seen = new Set<object>();
    for (const record of [claimed, first, second, listed[0]]) {
      expect(record).not.toBeNull();
      for (const object of nested(record)) {
        expect(seen.has(object)).toBe(false);
        seen.add(object);
      }
    }
    await queue.close();
  });
});
