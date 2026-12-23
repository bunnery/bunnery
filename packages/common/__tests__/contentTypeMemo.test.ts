/**
 * What a `Content-Type` becomes when a response is sent is worked out once per
 * value and reused. These check that a reused answer is the same as a fresh
 * one, that one response's type never reaches another, and that many or long
 * values are still answered correctly.
 */
import { describe, expect, it } from "bun:test";
import { BunRouter } from "../lib/BunRouter";

const router = new BunRouter();
router.get("/set", (req, res) => {
  res.set("Content-Type", String(req.query.type)).send("x");
});
router.get("/raw", (req, res) => {
  res.setHeader("Content-Type", String(req.query.type)).send("x");
});
router.get("/json", (req, res) => {
  res.setHeader("Content-Type", String(req.query.type)).json({});
});

/** The `Content-Type` that `route` answers for `type`. */
async function typeFrom(route: string, type: string): Promise<string | null> {
  const response = await router.fetch(
    `/${route}?type=${encodeURIComponent(type)}`,
  );
  return response.headers.get("content-type");
}

/** Values and what each route answers for them. */
const TYPES: [type: string, set: string, raw: string, json: string][] = [
  [
    "html",
    "text/html; charset=utf-8",
    "html",
    "application/json;charset=utf-8",
  ],
  [
    "text/csv",
    "text/csv; charset=utf-8",
    "text/csv; charset=utf-8",
    "text/csv; charset=utf-8",
  ],
  [
    "text/csv; charset=latin1; header=present",
    "text/csv; charset=utf-8; header=present",
    "text/csv; charset=utf-8; header=present",
    "text/csv; charset=utf-8; header=present",
  ],
  [
    "Text/CSV",
    "text/csv; charset=utf-8",
    "text/csv; charset=utf-8",
    "text/csv; charset=utf-8",
  ],
];

describe("a Content-Type worked out before", () => {
  it("answers the same again, in any order", async () => {
    for (const order of [TYPES, TYPES.toReversed(), TYPES]) {
      for (const [type, set, raw, json] of order) {
        expect(await typeFrom("set", type)).toBe(set);
        expect(await typeFrom("raw", type)).toBe(raw);
        expect(await typeFrom("json", type)).toBe(json);
      }
    }
  });

  it("answers each of many values with its own", async () => {
    // More than are kept, twice, so some are worked out again.
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 600; i++) {
        expect(await typeFrom("raw", `application/v${i}`)).toBe(
          `application/v${i}; charset=utf-8`,
        );
      }
    }
  });

  it("answers a long value, however often it comes", async () => {
    const long = `text/plain; note=${"n".repeat(500)}`;
    for (let i = 0; i < 3; i++) {
      expect(await typeFrom("raw", long)).toBe(`${long}; charset=utf-8`);
    }
  });
});
