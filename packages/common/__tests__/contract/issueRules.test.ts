import type { StandardSchemaV1 } from "../../lib/types/standardSchema";
import { type } from "arktype";
import { describe, expect, it } from "bun:test";
import * as v from "valibot";
import * as yup from "yup";
import { z } from "zod";
import { BunRouter } from "../../lib/BunRouter";
import { toStandardSchema, validate } from "../../lib/BunValidate";
import { validateStandard } from "../../lib/contract/issues";

/**
 * A validation issue's machine rule (`keyword`, `params`): read from zod 4,
 * valibot 1 and arktype 2's own issues, or given by the schema itself, and
 * never carrying the received value.
 */

/** The first issue's rule (and its path), from validating `value` with `schema` under `body`. */
async function ruleOf(
  schema: StandardSchemaV1,
  value: Record<string, string | number | number[]>,
): Promise<{
  keyword?: string;
  params?: Readonly<Record<string, string | number | boolean>>;
  path: string;
}> {
  const outcome = await validateStandard(schema, value, "body");
  if (outcome.ok) throw new Error("expected the value to fail");
  const [first] = outcome.issues;
  const out: {
    keyword?: string;
    params?: Readonly<Record<string, string | number | boolean>>;
    path: string;
  } = { path: first.path };
  if (first.keyword !== undefined) out.keyword = first.keyword;
  if (first.params !== undefined) out.params = first.params;
  return out;
}

const LONG = "x".repeat(70);

/** One row: a library's schema, a failing value, and the rule expected. */
type Row = readonly [
  name: string,
  schema: StandardSchemaV1,
  value: Record<string, string | number | number[]>,
  keyword: string,
  params?: Readonly<Record<string, string | number | boolean>>,
];

const ROWS: readonly Row[] = [
  // zod 4
  [
    "zod max length",
    z.object({ a: z.string().max(64) }),
    { a: LONG },
    "maxLength",
    { limit: 64 },
  ],
  [
    "zod min length",
    z.object({ a: z.string().min(3) }),
    { a: "q" },
    "minLength",
    { limit: 3 },
  ],
  [
    "zod maximum",
    z.object({ a: z.number().max(9) }),
    { a: 12 },
    "maximum",
    { limit: 9 },
  ],
  [
    "zod exclusive minimum",
    z.object({ a: z.number().gt(3) }),
    { a: 3 },
    "exclusiveMinimum",
    { limit: 3 },
  ],
  [
    "zod max items",
    z.object({ a: z.array(z.number()).max(1) }),
    { a: [1, 2] },
    "maxItems",
    { limit: 1 },
  ],
  [
    "zod multiple of",
    z.object({ a: z.number().multipleOf(5) }),
    { a: 3 },
    "multipleOf",
    { limit: 5 },
  ],
  [
    "zod pattern",
    z.object({ a: z.string().regex(/^a/) }),
    { a: "b" },
    "pattern",
    { pattern: "^a" },
  ],
  [
    "zod email",
    z.object({ a: z.email() }),
    { a: "b" },
    "format",
    { format: "email" },
  ],
  [
    "zod url",
    z.object({ a: z.url() }),
    { a: "b" },
    "format",
    { format: "uri" },
  ],
  ["zod required", z.object({ a: z.string() }), {}, "required"],
  [
    "zod type",
    z.object({ a: z.string() }),
    { a: 1 },
    "type",
    { type: "string" },
  ],
  [
    "zod integer",
    z.object({ a: z.int() }),
    { a: 1.5 },
    "type",
    { type: "integer" },
  ],
  ["zod enum", z.object({ a: z.enum(["x", "y"]) }), { a: "q" }, "enum"],
  [
    "zod const",
    z.object({ a: z.literal("x") }),
    { a: "q" },
    "const",
    { value: "x" },
  ],
  // valibot 1
  [
    "valibot max length",
    v.object({ a: v.pipe(v.string(), v.maxLength(64)) }),
    { a: LONG },
    "maxLength",
    { limit: 64 },
  ],
  [
    "valibot max items",
    v.object({ a: v.pipe(v.array(v.number()), v.maxLength(1)) }),
    { a: [1, 2] },
    "maxItems",
    { limit: 1 },
  ],
  [
    "valibot minimum",
    v.object({ a: v.pipe(v.number(), v.minValue(3)) }),
    { a: 1 },
    "minimum",
    { limit: 3 },
  ],
  [
    "valibot exclusive minimum",
    v.object({ a: v.pipe(v.number(), v.gtValue(3)) }),
    { a: 3 },
    "exclusiveMinimum",
    { limit: 3 },
  ],
  [
    "valibot pattern",
    v.object({ a: v.pipe(v.string(), v.regex(/^a/)) }),
    { a: "b" },
    "pattern",
    { pattern: "^a" },
  ],
  [
    "valibot email",
    v.object({ a: v.pipe(v.string(), v.email()) }),
    { a: "b" },
    "format",
    { format: "email" },
  ],
  ["valibot required", v.object({ a: v.string() }), {}, "required"],
  [
    "valibot type",
    v.object({ a: v.string() }),
    { a: 1 },
    "type",
    { type: "string" },
  ],
  ["valibot enum", v.object({ a: v.picklist(["x", "y"]) }), { a: "q" }, "enum"],
  // arktype 2
  [
    "arktype max length",
    type({ a: "string <= 64" }),
    { a: LONG },
    "maxLength",
    { limit: 64 },
  ],
  [
    "arktype min length",
    type({ a: "string >= 2" }),
    { a: "q" },
    "minLength",
    { limit: 2 },
  ],
  [
    "arktype max items",
    type({ a: "number[] <= 1" }),
    { a: [1, 2] },
    "maxItems",
    { limit: 1 },
  ],
  [
    "arktype exclusive minimum",
    type({ a: "number > 3" }),
    { a: 3 },
    "exclusiveMinimum",
    { limit: 3 },
  ],
  [
    "arktype multiple of",
    type({ a: "number % 5" }),
    { a: 3 },
    "multipleOf",
    { limit: 5 },
  ],
  [
    "arktype integer",
    type({ a: "number.integer" }),
    { a: 1.5 },
    "type",
    { type: "integer" },
  ],
  [
    "arktype pattern",
    type({ a: /^a/ }),
    { a: "b" },
    "pattern",
    { pattern: "^a" },
  ],
  ["arktype required", type({ a: "string" }), {}, "required"],
  ["arktype type", type({ a: "string" }), { a: 1 }, "type"],
];

describe("validation issues name their rule", () => {
  for (const [name, schema, value, keyword, params] of ROWS) {
    it(name, async () => {
      const found = await ruleOf(schema, value);
      expect(found.path, "the issue's path").toBe("a");
      expect(found.keyword, "the keyword").toBe(keyword);
      expect(found.params, "the params").toEqual(params);
    });
  }

  it("yup names no rule, so both members are left out", async () => {
    const outcome = await validateStandard(
      yup.object({ a: yup.string().max(64) }),
      { a: LONG },
      "body",
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(Object.keys(outcome.issues[0]).sort()).toEqual([
      "message",
      "path",
      "target",
    ]);
  });

  it("never carries the received value, from any vendor", async () => {
    const marker = "MARKER-received-value-0001";
    const schemas: readonly StandardSchemaV1[] = [
      z.object({ a: z.string().max(4) }),
      v.object({ a: v.pipe(v.string(), v.maxLength(4)) }),
      type({ a: "string <= 4" }),
      z.object({ a: z.enum(["x", "y"]) }),
      type({ a: "'x' | 'y'" }),
    ];
    for (const schema of schemas) {
      const outcome = await validateStandard(schema, { a: marker }, "body");
      expect(outcome.ok).toBe(false);
      if (outcome.ok) continue;
      for (const issue of outcome.issues) {
        expect(JSON.stringify(issue.params ?? {})).not.toContain(marker);
        expect(issue.keyword ?? "").not.toContain(marker);
      }
    }
  });

  it('keeps the rule under messages: "generic", which replaces only the message', async () => {
    const outcome = await validateStandard(
      z.object({ a: z.string().max(4) }),
      { a: "too long" },
      "body",
      undefined,
      undefined,
      { messages: "generic" },
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]).toMatchObject({
      message: "Invalid value (too_big)",
      keyword: "maxLength",
      params: { limit: 4 },
    });
  });
});

describe("a schema's own rule", () => {
  /** A schema whose every failure is the issue `issue`. */
  const failing = (
    issue: StandardSchemaV1.Issue & {
      readonly keyword?: string;
      readonly params?: Readonly<Record<string, string | number | boolean>>;
    },
  ) => toStandardSchema<{ name: string }>(() => ({ issues: [issue] }));

  it("is passed on as it is given, before any vendor's", async () => {
    const schema = failing({
      message: "Use at most 64 characters",
      path: ["name"],
      keyword: "maxLength",
      params: { limit: 64 },
    });
    const outcome = await validateStandard(schema, { name: LONG }, "body");
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]).toEqual({
      target: "body",
      message: "Use at most 64 characters",
      path: "name",
      keyword: "maxLength",
      params: { limit: 64 },
    });
  });

  it("ignores a keyword that is not a short identifier", async () => {
    for (const keyword of ["", "max length", "x".repeat(65), "1st"]) {
      const outcome = await validateStandard(
        failing({ message: "No", path: ["name"], keyword }),
        { name: "q" },
        "body",
      );
      if (outcome.ok) throw new Error("expected a failure");
      expect(outcome.issues[0].keyword, JSON.stringify(keyword)).toBe(
        undefined,
      );
    }
  });

  it("drops params that repeat the received value, or are not flat", async () => {
    const outcome = await validateStandard(
      toStandardSchema(() => ({
        issues: [
          {
            message: "No",
            path: ["name"],
            keyword: "custom",
            // A nested value, a function's, an overlong text and the
            // received value itself go; the rest stays.
            params: Object.fromEntries([
              ["limit", 4],
              ["strict", true],
              ["echo", "MARKER-secret-name"],
              ["nested", { a: 1 }],
              ["long", "y".repeat(300)],
              ["bad name", "x"],
            ]),
          },
        ],
      })),
      { name: "MARKER-secret-name" },
      "body",
    );
    if (outcome.ok) throw new Error("expected a failure");
    expect(outcome.issues[0].params).toEqual({ limit: 4, strict: true });
  });

  it("keeps at most 16 params", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 20 }, (_, n) => [`p${n}`, n + 100]),
    );
    const outcome = await validateStandard(
      failing({ message: "No", keyword: "custom", params: many }),
      {},
      "body",
    );
    if (outcome.ok) throw new Error("expected a failure");
    expect(Object.keys(outcome.issues[0].params ?? {})).toHaveLength(16);
  });
});

describe("the validation answer carries the rule", () => {
  it("validate()'s respond 400 names keyword and params beside the message", async () => {
    const router = new BunRouter();
    router.post(
      "/teams",
      validate(
        { body: z.object({ name: z.string().max(8) }) },
        { onFailure: "respond" },
      ),
      (_req, res) => res.json({ ok: true }),
    );
    const response = await router.fetch("/teams", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "far too long a name" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      issues: [
        {
          target: "body",
          path: "name",
          keyword: "maxLength",
          params: { limit: 8 },
        },
      ],
    });
  });
});
