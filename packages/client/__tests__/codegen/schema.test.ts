/**
 * JSON Schema to TypeScript (typed-client plan §3.2, §5.3): one row per
 * mapping the README's table documents, printed as the generated file
 * prints it, and the warnings for what TypeScript cannot say.
 */
import { describe, expect, it } from "bun:test";
import type { DocValue } from "../../lib/codegen/json";
import { printDoc } from "../../lib/codegen/doc";
import { printType } from "../../lib/codegen/print";
import { schemaToType } from "../../lib/codegen/schema";

/** Converts `schema` in a document with components `User` and `Node`, printed, plus the warnings. */
function convert(schema: DocValue): { type: string; warnings: string[] } {
  const warnings: string[] = [];
  const document = {
    components: {
      schemas: {
        User: { type: "object" },
        Node: {
          type: "object",
          properties: { next: { $ref: "#/components/schemas/Node" } },
        },
      },
    },
    defs: { name: { type: "string" }, loop: { $ref: "#/defs/loop" } },
  };
  const type = schemaToType(
    schema,
    {
      document,
      componentType: (name) =>
        name in document.components.schemas ? name : undefined,
      warn: (at, message) => warnings.push(`${at}: ${message}`),
    },
    "here",
  );
  return { type: printDoc(printType(type)), warnings };
}

/** The printed type alone, asserting no warning. */
function typeOf(schema: DocValue): string {
  const { type, warnings } = convert(schema);
  expect(warnings).toEqual([]);
  return type;
}

describe("keywords that make a type", () => {
  it.each([
    [{ type: "string" }, "string"],
    [
      { type: "string", format: "date-time", minLength: 1, pattern: "^x" },
      "string",
    ],
    [{ type: "integer", minimum: 0 }, "number"],
    [{ type: "number" }, "number"],
    [{ type: "boolean" }, "boolean"],
    [{ type: "null" }, "null"],
    [{ type: ["string", "null"] }, "string | null"],
    [{ type: "string", nullable: true }, "string | null"],
    [{ enum: ["a", "b", 1, true, null] }, '"a" | "b" | 1 | true | null'],
    [{ type: "string", enum: ["x"] }, '"x"'],
    [{ const: "on" }, '"on"'],
    [{ const: { a: [1, "b"] } }, '{\n  a: [1, "b"];\n}'],
    [{ $ref: "#/components/schemas/User" }, "User"],
    [{ $ref: "#/defs/name" }, "string"],
    [{ type: "array", items: { type: "string" } }, "string[]"],
    [{ type: "array" }, "JsonValue[]"],
    [
      { type: "array", items: { type: ["string", "number"] } },
      "(string | number)[]",
    ],
    [
      {
        type: "array",
        prefixItems: [{ type: "string" }, { type: "number" }],
        items: false,
      },
      "[string, number]",
    ],
    [
      { type: "array", prefixItems: [{ type: "string" }] },
      "[string, ...JsonValue[]]",
    ],
    [
      { type: "array", items: [{ type: "string" }], additionalItems: false },
      "[string]",
    ],
    [{ type: "object" }, "JsonObject"],
    [{ type: "object", additionalProperties: false }, "Record<string, never>"],
    [
      { type: "object", additionalProperties: { type: "number" } },
      "Record<string, number>",
    ],
    [{ type: "object", additionalProperties: true }, "JsonObject"],
    [
      { type: "object", patternProperties: { "^x": { type: "boolean" } } },
      "Record<string, boolean>",
    ],
    // Values naming a component: an index signature, which a component's
    // alias may recurse through where `Record<…>` is circular (TS2456, #902).
    [
      {
        type: "object",
        additionalProperties: { $ref: "#/components/schemas/Node" },
      },
      "{\n  [key: string]: Node;\n}",
    ],
    [
      {
        type: "object",
        additionalProperties: {
          type: "array",
          items: { $ref: "#/components/schemas/User" },
        },
      },
      "{\n  [key: string]: User[];\n}",
    ],
    [
      {
        type: "object",
        patternProperties: {
          "^x": {
            anyOf: [{ $ref: "#/components/schemas/Node" }, { type: "null" }],
          },
        },
      },
      "{\n  [key: string]: Node | null;\n}",
    ],
    [
      {
        type: "object",
        additionalProperties: {
          type: "object",
          additionalProperties: { type: "number" },
        },
      },
      "Record<string, Record<string, number>>",
    ],
    [
      {
        type: "object",
        properties: { a: { type: "string" }, b: { type: "number" } },
        required: ["a"],
      },
      "{\n  a: string;\n  b?: number;\n}",
    ],
    [
      {
        type: "object",
        properties: { a: { type: "string" } },
        required: ["a"],
        additionalProperties: { type: "number" },
      },
      "{\n  a: string;\n  [key: string]: number | string;\n}",
    ],
    [{ type: "object", required: ["a"] }, "{\n  a: JsonValue;\n}"],
    // A key outside `properties` takes `additionalProperties`, or the
    // `patternProperties` it matches (#780), and `propertyNames` listing the
    // names makes them the keys, with no index signature.
    [
      {
        type: "object",
        propertyNames: { type: "string", enum: ["pending", "failed"] },
        additionalProperties: { type: "integer" },
        required: ["pending", "failed"],
      },
      "{\n  pending: number;\n  failed: number;\n}",
    ],
    [
      {
        type: "object",
        propertyNames: { enum: ["a", "b"] },
        additionalProperties: { type: "string" },
        required: ["a"],
      },
      "{\n  a: string;\n  b?: string;\n}",
    ],
    [
      {
        type: "object",
        propertyNames: { const: "only" },
        additionalProperties: { type: "string" },
      },
      "{\n  only?: string;\n}",
    ],
    [
      {
        type: "object",
        properties: { a: { type: "string" } },
        propertyNames: { enum: ["a", "b"] },
        additionalProperties: { type: "number" },
        required: ["a"],
      },
      "{\n  a: string;\n  b?: number;\n}",
    ],
    [
      {
        type: "object",
        required: ["a"],
        additionalProperties: { type: "number" },
      },
      "{\n  a: number;\n  [key: string]: number;\n}",
    ],
    [
      {
        type: "object",
        required: ["x1", "y"],
        patternProperties: { "^x": { type: "boolean" } },
        additionalProperties: { type: "number" },
      },
      "{\n  x1: boolean;\n  y: number;\n  [key: string]: number | boolean;\n}",
    ],
    // A `propertyNames` that does not list names keeps the index signature.
    [
      {
        type: "object",
        propertyNames: { pattern: "^a" },
        additionalProperties: { type: "string" },
      },
      "Record<string, string>",
    ],
    [
      { type: "object", required: ["a"], additionalProperties: false },
      "{\n  a: never;\n}",
    ],
    [
      { properties: { "a-b": { type: "string", description: "Dashed." } } },
      '{\n  /** Dashed. */\n  "a-b"?: string;\n}',
    ],
    [{ oneOf: [{ type: "string" }, { type: "number" }] }, "string | number"],
    [{ anyOf: [{ type: "string" }, { type: "string" }] }, "string"],
    [
      {
        allOf: [
          { $ref: "#/components/schemas/User" },
          { $ref: "#/components/schemas/Node" },
        ],
      },
      "User & Node",
    ],
    [
      { type: "object", allOf: [{ $ref: "#/components/schemas/User" }] },
      "User",
    ],
    [{ $ref: "#/components/schemas/User", description: "annotated" }, "User"],
    [{ $ref: "#/components/schemas/User", nullable: true }, "User | null"],
    [{}, "JsonValue"],
    [true, "JsonValue"],
    [false, "never"],
    [{ not: {} }, "never"],
    [
      {
        type: "string",
        readOnly: true,
        default: "x",
        examples: ["y"],
        title: "T",
      },
      "string",
    ],
  ])("%j is %s", (schema, expected) => {
    expect(typeOf(schema)).toBe(expected);
  });

  it("recurses through a component's name", () => {
    expect(typeOf({ $ref: "#/components/schemas/Node" })).toBe("Node");
  });
});

describe("what TypeScript cannot say: JsonValue, with a warning", () => {
  it.each([
    [{ not: { type: "string" } }, "`not`"],
    [{ if: { type: "string" }, then: { minLength: 1 } }, "`if`, `then`"],
    [{ type: "object", dependentSchemas: { a: {} } }, "`dependentSchemas`"],
    [
      { type: "object", unevaluatedProperties: false },
      "`unevaluatedProperties`",
    ],
    [{ type: "array", unevaluatedItems: false }, "`unevaluatedItems`"],
    [{ $dynamicRef: "#node" }, "`$dynamicRef`"],
  ])("%j", (schema, names) => {
    expect(convert(schema)).toEqual({
      type: "JsonValue",
      warnings: [
        `here: ${names} cannot be expressed in TypeScript; typed \`JsonValue\``,
      ],
    });
  });

  it("an inline recursive pointer, which has no name to recurse through", () => {
    expect(convert({ $ref: "#/defs/loop" })).toEqual({
      type: "JsonValue",
      warnings: [
        'here → #/defs/loop: `$ref` "#/defs/loop" is recursive and not a component, so it has no name to recurse through; typed `JsonValue`',
      ],
    });
  });

  it("a reference outside the document, or that does not resolve", () => {
    expect(convert({ $ref: "other.json#/X" }).warnings).toEqual([
      'here: `$ref` "other.json#/X" points outside the document; typed `JsonValue`',
    ]);
    expect(convert({ $ref: "#/nowhere" }).warnings).toEqual([
      'here: `$ref` "#/nowhere" does not resolve; typed `JsonValue`',
    ]);
    expect(convert({ $ref: "#/components/schemas/Gone" }).warnings).toEqual([
      'here: `$ref` "#/components/schemas/Gone" names no component; typed `JsonValue`',
    ]);
  });

  it("an unknown type name, member by member", () => {
    expect(convert({ type: ["string", "date"] })).toEqual({
      type: "JsonValue",
      warnings: ['here: unknown `type` "date"; that member typed `JsonValue`'],
    });
  });

  it("a property's inexpressible schema leaves the rest typed", () => {
    expect(
      convert({
        type: "object",
        properties: { a: { type: "string" }, b: { not: { type: "null" } } },
      }),
    ).toEqual({
      type: "{\n  a?: string;\n  b?: JsonValue;\n}",
      warnings: [
        "here.b: `not` cannot be expressed in TypeScript; typed `JsonValue`",
      ],
    });
  });
});
