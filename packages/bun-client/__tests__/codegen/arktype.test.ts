/**
 * The arktype emitter (`bun-client generate --arktype`, #978), under both
 * arktype majors: arktype 2 (the catalog's) and arktype 3 (`arktype3`, an
 * aliased devDependency).
 *
 * - the golden modules, regenerated with the CLI from the package directory
 *   (the `arktype3` copies are the same modules importing `arktype3`):
 *
 *   ```bash
 *   F=__tests__/codegen/fixtures
 *   bun lib/codegen/cli.ts generate --openapi $F/corpus.openapi.json --out $F/corpus.gen.ts --arktype $F/corpus.arktype.gen.ts
 *   bun lib/codegen/cli.ts generate --module $F/app.ts --out $F/app.gen.ts --arktype $F/app.arktype.gen.ts
 *   for n in corpus app; do sed 's/^import { \(.*\) } from "arktype";/import { \1 } from "arktype3";/' $F/$n.arktype.gen.ts > $F/$n.arktype3.gen.ts; done
 *   ```
 * - what each keyword becomes, and what is left unchecked with a warning;
 * - intersections no value satisfies, which arktype refuses to build, are
 *   written `never` (with the refusal itself as the control);
 * - every module of a run of random documents loads on both majors;
 * - the generated schemas accept and reject what the server's own do;
 * - the round trip through `router.fetch()`, on both majors;
 * - `schemasFromArktype` (`./arktype`).
 */
import type { StandardSchemaV1 } from "@kingsleyweb/bun-contract";
import type { SchemaSource } from "../../lib/index";
import type { Routes } from "./fixtures/app.gen";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { type as type2 } from "arktype";
import { type as type3 } from "arktype3";
import { precompiledHeader } from "../../lib/codegen/arktype";
import { generateRoutes, loadDocuments } from "../../lib/codegen/index";
import { schemasFromArktype } from "../../lib/arktype";
import { createClient, ValidationError } from "../../lib/index";
import { sse } from "../../lib/sse";
import * as app2 from "./fixtures/app.arktype.gen";
import * as app3 from "./fixtures/app.arktype3.gen";
import * as corpus2 from "./fixtures/corpus.arktype.gen";
import * as corpus3 from "./fixtures/corpus.arktype3.gen";
import { ADA, Address, buildRouter, Problem, User } from "./fixtures/app";
import { manifest } from "./fixtures/app.gen";
import { randomDocument } from "./fixtures/randomDocument";
import { sweepDocument } from "./fixtures/sweep";
import { zodSweepDocument } from "./fixtures/zodSweep";

const FIXTURES = join(import.meta.dir, "fixtures");

/** A fixture's text. */
const text = (name: string) => Bun.file(join(FIXTURES, name)).text();

/** Each major's `type`, by name. */
const MAJORS = [
  ["arktype 2", type2],
  ["arktype 3", type3],
] as const;

/** Whether a Standard Schema accepts `value` (synchronously, as arktype's do). */
function accepts(schema: unknown, value: unknown): boolean {
  const result = (schema as StandardSchemaV1)["~standard"].validate(value);
  if (result instanceof Promise) throw new Error("expected a sync schema");
  return result.issues === undefined;
}

/** The arktype module `generateRoutes` writes for `document`. */
function arktypeOf(document: object): {
  code: string;
  warnings: readonly { at: string; message: string }[];
} {
  return generateRoutes(document, { arktype: { routesModule: "./api.gen" } })
    .arktype!;
}

/** A one-route document whose request body is `schema`. */
function bodyDocument(schema: unknown, components: object = {}): object {
  return {
    openapi: "3.1.0",
    info: { title: "t", version: "1" },
    paths: {
      "/x": {
        post: {
          requestBody: {
            required: true,
            content: { "application/json": { schema } },
          },
          responses: { "204": { description: "none" } },
        },
      },
    },
    components: { schemas: components },
  };
}

/** A folder beside the fixtures for modules written by a test, so `arktype`, `arktype3` and the package resolve from it. */
const LOADS = join(import.meta.dir, `.arktype-load-${process.pid}`);
afterAll(() => rm(LOADS, { recursive: true, force: true }));

/**
 * Writes `code` (an arktype module) once per major and imports each: the
 * error each threw, or `undefined` for one that loaded.
 */
async function loadOnBoth(
  name: string,
  code: string,
): Promise<{ v2: string | undefined; v3: string | undefined }> {
  await mkdir(LOADS, { recursive: true });
  const result: { v2: string | undefined; v3: string | undefined } = {
    v2: undefined,
    v3: undefined,
  };
  for (const [key, specifier] of [
    ["v2", "arktype"],
    ["v3", "arktype3"],
  ] as const) {
    const file = join(LOADS, `${name}.${key}.ts`);
    await writeFile(
      file,
      code
        .replace(/from "arktype";/, `from "${specifier}";`)
        .replace("@kingsleyweb/bun-client/arktype", "../../../lib/arktype"),
    );
    try {
      await import(file);
    } catch (error) {
      result[key] = (error as Error).message;
    }
  }
  return result;
}

describe("golden modules", () => {
  it("writes the corpus golden", async () => {
    const document = (await Bun.file(
      join(FIXTURES, "corpus.openapi.json"),
    ).json()) as object;
    const result = generateRoutes(document, {
      arktype: { routesModule: "./corpus.gen" },
    });
    expect(result.arktype!.code).toBe(await text("corpus.arktype.gen.ts"));
    expect(result.arktype!.code).toContain(`typesHash: ${result.hash}\n`);
  });

  it("writes the fixture app's golden", async () => {
    const loaded = await loadDocuments({ module: join(FIXTURES, "app.ts") });
    const result = generateRoutes(loaded.openapi, {
      ...(loaded.asyncapi === undefined ? {} : { asyncapi: loaded.asyncapi }),
      documentWarnings: loaded.warnings,
      arktype: { routesModule: "./app.gen" },
    });
    expect(result.arktype!.code).toBe(await text("app.arktype.gen.ts"));
  });

  it.each(["corpus", "app"])(
    "the arktype 3 copy differs only in its import (%s)",
    async (name) => {
      const two = await text(`${name}.arktype.gen.ts`);
      const three = await text(`${name}.arktype3.gen.ts`);
      expect(three).not.toBe(two);
      expect(three.replace('from "arktype3";', 'from "arktype";')).toBe(two);
    },
  );

  it("leaves the route map and the zod module untouched (control: the same code without the option)", async () => {
    const document = (await Bun.file(
      join(FIXTURES, "corpus.openapi.json"),
    ).json()) as object;
    const both = generateRoutes(document, {
      zod: { routesModule: "./x" },
      arktype: { routesModule: "./x" },
    });
    expect(both.code).toBe(generateRoutes(document).code);
    expect(both.zod!.code).toBe(
      generateRoutes(document, { zod: { routesModule: "./x" } }).zod!.code,
    );
    expect(generateRoutes(document).arktype).toBeUndefined();
  });

  it("parses each definition once, at load: no type-level parsing (type.raw)", async () => {
    const code = await text("corpus.arktype.gen.ts");
    expect(code).toContain("type.raw(");
    expect(code).not.toMatch(/\btype\(/);
  });
});

describe("keywords", () => {
  it("checks formats, lengths, patterns, ranges and multiples", () => {
    const { code, warnings } = arktypeOf(
      bodyDocument({
        type: "object",
        required: ["a"],
        properties: {
          a: { type: "string", format: "email", maxLength: 254 },
          b: { type: "string", format: "uuid" },
          c: { type: "string", format: "date-time" },
          d: { type: "string", format: "date" },
          e: { type: "string", format: "uri" },
          f: { type: "string", minLength: 2, pattern: "^a/b$" },
          g: { type: "integer", minimum: 1, exclusiveMaximum: 10 },
          h: { type: "number", minimum: 0, exclusiveMinimum: true },
          i: { type: "integer", multipleOf: 5, maximum: 100 },
          j: { type: "array", items: { type: "string" }, minItems: 1 },
          k: { type: "string", format: "hostname" },
          l: { type: "number", minimum: 3, exclusiveMinimum: 5 },
        },
      }),
    );
    for (const expected of [
      'a: "string.email <= 254",',
      '"b?": "string.uuid",',
      '"c?": "string.date.iso",',
      '"d?": "string.date.iso",',
      '"e?": "string.url",',
      String.raw`"f?": [/^a\/b$/, "&", "string >= 2"],`,
      '"g?": "1 <= number.integer < 10",',
      '"h?": "number > 0",',
      '"i?": "number.integer % 5 <= 100",',
      '"j?": ["string[]", "&", "unknown[] >= 1"],',
      // An unknown format adds nothing; the stricter of two lower bounds wins.
      '"k?": "string",',
      '"l?": "number > 5",',
    ])
      expect(code).toContain(expected);
    expect(warnings).toEqual([]);
  });

  it.each(MAJORS)(
    "what it writes checks what the document says (%s)",
    (_major, type) => {
      const check = (definition: unknown, value: unknown) =>
        type.raw(definition as never).allows(value);
      expect(check("1 <= number.integer < 10", 9)).toBe(true);
      expect(check("1 <= number.integer < 10", 10)).toBe(false);
      expect(check("1 <= number.integer < 10", 1.5)).toBe(false);
      expect(check("number.integer % 5 <= 100", 95)).toBe(true);
      expect(check("number.integer % 5 <= 100", 96)).toBe(false);
      expect(check(["string[]", "&", "unknown[] >= 1"], [])).toBe(false);
      expect(check(["string[]", "&", "unknown[] >= 1"], ["a"])).toBe(true);
      expect(check("string.email <= 254", "ada@example.com")).toBe(true);
      expect(check("string.email <= 254", "ada")).toBe(false);
      expect(check("string.date.iso", "2026-12-08")).toBe(true);
      expect(check("string.date.iso", "2026-12-08T10:00:00Z")).toBe(true);
      expect(check("string.date.iso", "yesterday")).toBe(false);
    },
  );

  it("warns what arktype's syntax cannot check: a fractional multipleOf, a bound in exponent form (control: whole numbers warn nothing)", () => {
    const { code, warnings } = arktypeOf(
      bodyDocument({
        type: "object",
        properties: {
          a: { type: "number", multipleOf: 0.5 },
          b: { type: "number", maximum: 1e-7 },
          c: { type: "number", multipleOf: 2, maximum: 10 },
        },
      }),
    );
    expect(code).toContain('"a?": "number",');
    expect(code).toContain('"b?": "number",');
    expect(code).toContain('"c?": "number % 2 <= 10",');
    expect(warnings.map((warning) => warning.at)).toEqual([
      "POST /x body.a",
      "POST /x body.b",
    ]);
    expect(warnings[0].message).toBe(
      "`multipleOf` 0.5 is not a whole number, which arktype cannot check; not checked",
    );
    expect(warnings[1].message).toBe(
      "the bound 1e-7 cannot be written in arktype's syntax; not checked",
    );
  });

  it("escapes a key arktype would read as syntax, and each works on both majors", async () => {
    const document = bodyDocument({
      type: "object",
      required: ["a?", "[b]", "+", "...", "plain"],
      properties: {
        "a?": { type: "string" },
        "[b]": { type: "string" },
        "+": { type: "string" },
        "...": { type: "string" },
        "...c": { type: "string" },
        plain: { type: "string" },
        "d?": { type: "number" },
        "[e]": { type: "number" },
      },
    });
    const { code } = arktypeOf(document);
    for (const expected of [
      String.raw`"a\\?": "string",`,
      String.raw`"\\[b]": "string",`,
      String.raw`"\\+": "string",`,
      String.raw`"\\...": "string",`,
      '"...c?": "string",',
      'plain: "string",',
      // An escaped key that may be absent says so after its value.
      String.raw`"d\\?": ["number", "?"],`,
      String.raw`"\\[e]": ["number", "?"],`,
    ])
      expect(code).toContain(expected);
    const loaded = await loadOnBoth("keys", code);
    expect(loaded).toEqual({ v2: undefined, v3: undefined });
    const value = { "a?": "1", "[b]": "2", "+": "3", "...": "4", plain: "5" };
    for (const [major, type] of MAJORS) {
      const body = type.raw({
        "a\\?": "string",
        "\\[b]": "string",
        "\\+": "string",
        "\\...": "string",
        "...c?": "string",
        plain: "string",
        "d\\?": ["number", "?"],
        "\\[e]": ["number", "?"],
      } as never);
      const verdicts = [
        body.allows(value),
        body.allows({ ...value, "d?": 5, "[e]": 6, "...c": "7" }),
        body.allows({ ...value, "d?": "five" }),
        body.allows({ ...value, "[e]": "six" }),
        body.allows({ ...value, "a?": undefined }),
        body.allows({ ...value, "+": 3 }),
      ];
      expect({ major, verdicts }).toEqual({
        major,
        verdicts: [true, true, false, false, false, false],
      });
    }
  });

  it("writes nullable unions, enums with null, records, tuples, arrays of unions and intersections", () => {
    const { code } = arktypeOf(
      bodyDocument(
        {
          type: "object",
          properties: {
            a: { type: "string", nullable: true },
            b: { enum: ["x", "y", null] },
            c: { type: "object", additionalProperties: { type: "integer" } },
            d: {
              type: "array",
              prefixItems: [{ type: "string" }, { type: "number" }],
              items: false,
            },
            e: {
              type: "array",
              prefixItems: [{ type: "string" }],
              items: { type: "boolean" },
            },
            f: {
              type: "array",
              items: { anyOf: [{ type: "string" }, { type: "null" }] },
            },
            g: {
              allOf: [
                { $ref: "#/components/schemas/Base" },
                { type: "object", properties: { extra: { type: "string" } } },
              ],
            },
            h: { const: 7 },
          },
        },
        { Base: { type: "object", properties: { id: { type: "string" } } } },
      ),
    );
    for (const expected of [
      '"a?": "string | null",',
      '"b?": ["===", "x", "y", null],',
      '"[string]": "number.integer",',
      '"d?": ["string", "number"],',
      '"e?": ["string", "...", "boolean[]"],',
      '"f?": "(string | null)[]",',
      '"h?": ["===", 7],',
      "Base,",
    ])
      expect(code).toContain(expected);
  });

  it("writes each component after those it uses; a cycle is defined in a scope, under aliases", async () => {
    const { code } = arktypeOf(
      bodyDocument(
        { $ref: "#/components/schemas/Tree" },
        {
          Tree: {
            type: "object",
            required: ["children"],
            properties: {
              children: {
                type: "array",
                items: { $ref: "#/components/schemas/Tree" },
              },
              leaf: { $ref: "#/components/schemas/Leaf" },
            },
          },
          Leaf: { type: "string" },
        },
      ),
    );
    expect(code.indexOf("export const Leaf")).toBeLessThan(
      code.indexOf("const cycle1 = scope"),
    );
    expect(code).toContain('children: "Tree_[]",');
    expect(code).toContain('"leaf?": Leaf,');
    expect(code).toContain("export const Tree = cycle1.Tree_;");
    expect(code).toContain('import { scope, type } from "arktype";');
    const loaded = await loadOnBoth("cycle", code);
    expect(loaded).toEqual({ v2: undefined, v3: undefined });
    // Control: without a cycle, no scope is imported.
    expect(arktypeOf(bodyDocument({ type: "string" })).code).toContain(
      'import { type } from "arktype";',
    );
  });

  it("gives a component named like the module's own names another name", () => {
    const { code } = arktypeOf(
      bodyDocument(
        { $ref: "#/components/schemas/type" },
        {
          type: { type: "string" },
          scope: { type: "number" },
          schemas: { type: "boolean" },
        },
      ),
    );
    for (const renamed of ["typeSchema", "scopeSchema", "schemasSchema"])
      expect(code).toContain(`export const ${renamed} = type.raw(`);
    expect(code).toContain("body: typeSchema,");
    expect(code).toContain('import { type } from "arktype";');
  });

  it("checks params, query, headers and files; names a file's size and media types as not checked", () => {
    const { code, warnings } = arktypeOf({
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: {
        "/u/{id}": {
          post: {
            parameters: [
              {
                name: "id",
                in: "path",
                required: true,
                schema: { type: "string" },
              },
              { name: "page", in: "query", schema: { type: "integer" } },
              {
                name: "X-Tenant",
                in: "header",
                required: true,
                schema: { type: "integer" },
              },
            ],
            requestBody: {
              content: {
                "multipart/form-data": {
                  schema: {
                    type: "object",
                    required: ["avatar"],
                    properties: {
                      avatar: {
                        type: "string",
                        contentMediaType: "image/png",
                        "x-bun-max-bytes": 1000,
                      },
                    },
                  },
                },
              },
            },
            responses: { "204": { description: "none" } },
          },
        },
      },
    });
    expect(code).toContain('id: "string",');
    expect(code).toContain('"page?": "number.integer",');
    // A header crosses as a string.
    expect(code).toContain('"x-tenant": "string",');
    expect(code).toContain('avatar: "File",');
    expect(warnings).toEqual([
      {
        at: "POST /u/:id files.avatar",
        message:
          "a file's size and media types are not checked by the arktype module",
      },
    ]);
  });
});

describe("what admits nothing is never", () => {
  /** Each case: an `allOf` (or a schema) no value satisfies, and arktype's refusal of the intersection written as is. */
  const cases: [what: string, schema: object, raw: unknown][] = [
    [
      "a string and a number",
      { allOf: [{ type: "string" }, { type: "number" }] },
      ["string", "&", "number"],
    ],
    [
      "two enums with nothing in common",
      { allOf: [{ enum: ["a", "b"] }, { enum: ["c", 1] }] },
      [["===", "a", "b"], "&", ["===", "c", 1]],
    ],
    [
      "three enums each pair of which meets",
      {
        allOf: [
          { enum: [1, "a", null] },
          { enum: [1, "b", null] },
          { type: "string" },
        ],
      },
      [[["===", 1, "a", null], "&", ["===", 1, "b", null]], "&", "string"],
    ],
    [
      "ranges that do not meet",
      {
        allOf: [
          { type: "number", minimum: 5 },
          { type: "number", maximum: 3 },
        ],
      },
      ["number >= 5", "&", "number <= 3"],
    ],
    [
      "a minimum above the maximum",
      { type: "string", minLength: 5, maxLength: 3 },
      "5 <= string <= 3",
    ],
    [
      "a required key either way",
      {
        allOf: [
          {
            type: "object",
            required: ["a"],
            properties: { a: { type: "string" } },
          },
          { type: "object", properties: { a: { type: "number" } } },
        ],
      },
      [{ a: "string" }, "&", { "a?": "number" }],
    ],
    [
      "closed tuples of different lengths",
      {
        allOf: [
          { type: "array", prefixItems: [{ type: "string" }], items: false },
          {
            type: "array",
            prefixItems: [{ type: "string" }, { type: "string" }],
            items: false,
          },
        ],
      },
      [["string"], "&", ["string", "string"]],
    ],
    [
      "an enum value its pattern refuses",
      { allOf: [{ enum: ["b"] }, { type: "string", pattern: "^a" }] },
      [["===", "b"], "&", /^a/],
    ],
    [
      "a member that admits nothing",
      { allOf: [{ not: {} }, { type: "string" }] },
      ["never", "&", "string"],
    ],
  ];

  it.each(cases)(
    "%s: written as never, with a warning; the module loads on both majors",
    async (what, schema, raw) => {
      const { code, warnings } = arktypeOf(bodyDocument(schema));
      expect(code).toContain('body: type.raw("never"),');
      expect(warnings).toHaveLength(1);
      expect(warnings[0].message).toMatch(
        /^(?:no value satisfies (?:the members of this `allOf` together|an `allOf` with a member that admits nothing); checked as `never` \(arktype refuses the intersection\)|its bounds admit no value \(a minimum above its maximum\); checked as `never`)$/,
      );
      const loaded = await loadOnBoth(
        `never-${what.replaceAll(" ", "-")}`,
        code,
      );
      expect(loaded).toEqual({ v2: undefined, v3: undefined });
      // Control: written as is, arktype refuses to build it, on both majors.
      for (const [, type] of MAJORS)
        expect(() => type.raw(raw as never)).toThrow(
          "results in an unsatisfiable type",
        );
    },
  );

  it("keeps an intersection that some value satisfies (control: no warning)", () => {
    const { code, warnings } = arktypeOf(
      bodyDocument({
        allOf: [
          { enum: [1, "a", null] },
          { enum: [1, "b", null] },
          { type: "number" },
        ],
      }),
    );
    expect(warnings).toEqual([]);
    expect(code).not.toContain('"never"');
  });

  it("drops the members of a union no other part of the intersection can meet", () => {
    const { code } = arktypeOf(
      bodyDocument({
        allOf: [
          { anyOf: [{ type: "string" }, { type: "object" }] },
          {
            type: "object",
            required: ["a"],
            properties: { a: { type: "number" } },
          },
        ],
      }),
    );
    expect(code).toContain(
      [
        "    body: type.raw([",
        "      {},",
        '      "&",',
        "      {",
        '        a: "number",',
        "      },",
        "    ]),",
      ].join("\n"),
    );
    expect(code).not.toContain('"string"');
  });
});

describe("every module of random documents loads on both majors", () => {
  it("the two layout sweeps and 150 seeded random documents", async () => {
    const documents: [string, object][] = [
      ["sweep", sweepDocument()],
      ["zod-sweep", zodSweepDocument()],
    ];
    for (let seed = 1; seed <= 150; seed++)
      documents.push([`seed${seed}`, randomDocument(seed)]);
    const failed: string[] = [];
    for (const [name, document] of documents) {
      const loaded = await loadOnBoth(name, arktypeOf(document).code);
      for (const [major, error] of Object.entries(loaded))
        if (error !== undefined) failed.push(`${name} ${major}: ${error}`);
    }
    expect(failed).toEqual([]);
  }, 120_000);
});

describe("the generated schemas agree with the server's", () => {
  const user = { ...ADA };
  /** Wire values, and whether the server's schema accepts each. */
  const corpus: [what: string, value: Record<string, unknown>][] = [
    ["Ada", user],
    ["an extra field (a newer server)", { ...user, extra: 1 }],
    ["no name", { ...user, name: undefined }],
    ["a name that is a number", { ...user, name: 7 }],
    ["a role outside the enum", { ...user, role: "guest" }],
    ["a null nickname", { ...user, nickname: null }],
    ["no nickname", { ...user, nickname: undefined }],
    ["a malformed createdAt", { ...user, createdAt: "yesterday" }],
    ["an address", { ...user, address: { city: "London", zip: null } }],
    ["an address without its city", { ...user, address: { zip: "1" } }],
    ["scores that are not numbers", { ...user, scores: { chess: "nine" } }],
    ["tags that are not a list", { ...user, tags: "math" }],
  ];

  it.each([
    ["arktype 2", app2],
    ["arktype 3", app3],
  ] as const)("User, Address and Problem (%s)", (_major, generated) => {
    for (const [what, value] of corpus) {
      const wire = JSON.parse(JSON.stringify(value)) as unknown;
      expect({ what, generated: accepts(generated.User, wire) }).toEqual({
        what,
        generated: accepts(User, value),
      });
    }
    for (const value of [
      { city: "x", zip: null },
      { city: "x", zip: "1" },
      { city: 1, zip: null },
      { zip: null },
    ])
      expect(accepts(generated.Address, value)).toBe(accepts(Address, value));
    for (const value of [
      { type: "t", title: "t", code: "C" },
      { type: "t", title: "t", code: "C", detail: "d" },
      { type: "t", title: "t" },
      { type: "t", title: "t", code: 1 },
    ])
      expect(accepts(generated.Problem, value)).toBe(accepts(Problem, value));
  });

  it.each([
    ["arktype 2", corpus2],
    ["arktype 3", corpus3],
  ] as const)(
    "the corpus module loads and recurses through its cycles (%s)",
    (_major, generated) => {
      const tree = {
        id: "a",
        children: [{ id: "b", children: [] }],
        meta: { owner: { id: "c", children: [] } },
      };
      expect(accepts(generated.Tree, tree)).toBe(true);
      expect(
        accepts(generated.Tree, {
          ...tree,
          meta: { owner: { id: 1, children: [] } },
        }),
      ).toBe(false);
      expect(accepts(generated.Json, { a: [1, "x", null, { b: true }] })).toBe(
        true,
      );
      expect(accepts(generated.Json, { a: undefined })).toBe(false);
      expect(accepts(generated.Named, { name: "" })).toBe(false);
      expect(
        (generated.Named as unknown as { "~standard": { vendor: string } })[
          "~standard"
        ].vendor,
      ).toBe("arktype");
    },
  );
});

describe("the round trip: the client validates the app's real answers through router.fetch()", () => {
  it.each([
    ["arktype 2", () => import("./fixtures/app.arktype.gen")],
    ["arktype 3", () => import("./fixtures/app.arktype3.gen")],
  ] as const)("%s", async (_major, schemas) => {
    const router = buildRouter();
    const warnings: string[] = [];
    let served = 0;
    const options = {
      baseUrl: "http://app.test",
      manifest,
      retry: false as const,
      headers: { "x-tenant": "acme" },
      mode: "development" as const,
      schemas: schemas as () => Promise<SchemaSource<Routes>>,
      logger: {
        warn: (message: string) => void warnings.push(message),
        error: () => {},
        debug: () => {},
      },
    };
    const api = createClient<Routes>({
      ...options,
      fetch: (request) => {
        served++;
        return router.fetch(request);
      },
    });

    expect(
      (
        await api.get("/api/users/:id", {
          params: { id: "42" },
          query: { page: 2, expand: ["org"] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await api.get("/api/users/:id", { params: { id: "7" } })).status,
    ).toBe(404);
    expect(
      (await api.post("/api/users", { body: { name: "Grace" } })).status,
    ).toBe(201);
    expect(
      (await api.post("/api/users", { body: { name: "Ada" } })).status,
    ).toBe(409);
    expect(
      (await api.post("/api/shapes", { body: { kind: "square", side: 2 } }))
        .status,
    ).toBe(200);
    expect((await api.get("/api/categories")).status).toBe(200);
    expect(
      (await api.delete("/api/users/:id", { params: { id: "42" } })).status,
    ).toBe(204);
    const stream = sse(api, "GET /api/users/:id/events", {
      params: { id: "42" },
    });
    expect((await stream[Symbol.asyncIterator]().next()).value).toEqual({
      event: "done",
      data: { ok: true },
    });
    stream.close();
    expect(warnings).toEqual([]);
    expect(served).toBe(8);

    // A request the generated schema refuses is never sent.
    const refused = await api
      .post("/api/shapes", { body: { kind: "triangle", side: 1 } as never })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationError);
    expect(served).toBe(8);

    // Control: an answer drifted from the document is reported, and delivered.
    const drifted = createClient<Routes>({
      ...options,
      fetch: async (request) => {
        const response = await router.fetch(request);
        const body = (await response.json()) as Record<string, unknown>;
        return Response.json(
          { ...body, role: "guest" },
          { status: response.status },
        );
      },
    });
    const r = await drifted.get("/api/users/:id", { params: { id: "42" } });
    expect(r.ok && r.data.role).toBe("guest" as never);
    expect(warnings).toEqual([
      expect.stringContaining(
        "GET /api/users/:id response 200 failed validation:",
      ) as string,
    ]);
  });
});

describe("schemasFromArktype (./arktype)", () => {
  /** A Standard Schema that is not arktype's. */
  const foreign = {
    "~standard": {
      version: 1 as const,
      vendor: "valibot",
      validate: (value: unknown) => ({ value }),
    },
  };

  it("returns the map as given for arktype schemas of both majors (control for the refusals below)", () => {
    const map = {
      "GET /api/users/:id": {
        params: app2.User,
        responses: { 200: app3.User, 404: null },
        responseHeaders: { 200: type2.raw({ "x-request-id?": "string" }) },
        events: { done: type3.raw({ ok: "boolean" }), end: null },
      },
    };
    expect(schemasFromArktype<Routes>(map as never)).toBe(map as never);
  });

  it.each([
    [
      "body",
      { body: foreign },
      "GET /api/users/:id body is not an arktype schema",
    ],
    [
      "a response",
      { responses: { 200: foreign } },
      "GET /api/users/:id response 200 is not an arktype schema (or null)",
    ],
    [
      "response headers",
      { responseHeaders: { 200: foreign } },
      "GET /api/users/:id response 200 headers is not an arktype schema",
    ],
    [
      "an event",
      { events: { done: foreign } },
      'GET /api/users/:id event "done" is not an arktype schema (or null)',
    ],
    [
      "a plain object",
      { query: { page: "number" } },
      "GET /api/users/:id query is not an arktype schema",
    ],
  ])(
    "refuses %s that is not an arktype schema, naming where",
    (_what, route, message) => {
      expect(() =>
        schemasFromArktype<Routes>({ "GET /api/users/:id": route as never }),
      ).toThrow(`schemasFromArktype(): ${message}`);
    },
  );

  it("refuses a key that is not a route key", () => {
    expect(() => schemasFromArktype({ users: {} })).toThrow(
      'schemasFromArktype(): "users" is not a route key ("VERB /path")',
    );
  });
});

describe("precompiledHeader", () => {
  it("names the two versions in place of the range line", async () => {
    const plain = await text("corpus.arktype.gen.ts");
    const header = precompiledHeader(plain, { aot: "3.0.4", arktype: "3.0.4" });
    expect(header).not.toContain("Written for arktype 2 or 3.");
    expect(header).toContain(
      " * Precompiled by @ark/aot 3.0.4 for arktype 3.0.4, the\n",
    );
    // Other versions, another file: what --check compares.
    expect(
      precompiledHeader(plain, { aot: "3.0.5", arktype: "3.0.5" }),
    ).not.toBe(header);
  });

  it("refuses a module it did not write", () => {
    expect(() =>
      precompiledHeader("export {};\n", { aot: "3.0.4", arktype: "3.0.4" }),
    ).toThrow("not a module `bun-client generate --arktype` wrote");
  });
});
