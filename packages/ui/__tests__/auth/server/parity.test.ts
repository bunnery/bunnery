/**
 * The parity test: for every field type and rule, a table of values (in
 * range, at each bound, past it, the wrong type, empty, whitespace,
 * unicode) goes through the server's generated validator
 * (`authFields()` from `@bunnery/auth/fields`) and the pages' `checkField`;
 * the verdicts and messages must be equal, so the pages never accept what the
 * server refuses, nor refuse what it accepts. Negative control: a copy of
 * `checkField` with one rule dropped differs.
 */
import type { StandardSchemaV1 } from "@bunnery/common";
import type { AuthUiConfig } from "../../../lib/auth/browser";
import { authFields } from "@bunnery/auth/fields";
import { describe, expect, it } from "bun:test";
import { checkField } from "../../../lib/auth/browser";

type Field = AuthUiConfig["description"]["signUp"]["fields"][number];

const declared = authFields({
  text: {
    type: "text",
    placeholder: "x",
    minLength: 2,
    maxLength: 5,
    required: true,
  },
  pattern: { type: "text", placeholder: "x", pattern: /^[a-z]+$/u },
  area: { type: "textarea", placeholder: "x", maxLength: 3 },
  contact: { type: "email", required: true },
  site: { type: "url" },
  phone: { type: "tel" },
  integer: { type: "integer", placeholder: "1", min: 1, max: 10, step: 3 },
  number: {
    type: "number",
    placeholder: "0.5",
    min: -1.5,
    max: 2.5,
    step: 0.5,
  },
  free: { type: "number", placeholder: "1" },
  consent: { type: "boolean", required: true },
  flag: { type: "boolean" },
  plan: {
    type: "select",
    required: true,
    options: [
      { value: "free", label: "Free" },
      { value: "team", label: "Team" },
    ],
  },
  tags: {
    type: "multiselect",
    required: true,
    options: [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ],
  },
  born: { type: "date", min: "1900-01-01", max: "2026-12-31" },
  custom: {
    type: "text",
    placeholder: "x",
    messages: { maxLength: "Keep it short.", required: "Say something." },
    maxLength: 2,
    required: true,
  },
});

const VALUES: readonly unknown[] = [
  undefined,
  null,
  "",
  "   ",
  "a",
  "ab",
  " ab ",
  "abcde",
  "abcdef",
  "ABC",
  "ab1",
  "日本",
  "日本語五文字",
  "😀😀",
  "😀😀😀😀😀😀",
  "you@example.com",
  "you@example",
  "you @example.com",
  "@example.com",
  "https://example.com",
  "http://x.example/path",
  "ftp://example.com",
  "https://",
  "+44 20 7946 0000",
  "12",
  "phone",
  "(020) 7946-0000",
  "free",
  "team",
  "enterprise",
  "1899-12-31",
  "1900-01-01",
  "2026-12-31",
  "2027-01-01",
  "2026-02-30",
  "2026-1-5",
  0,
  1,
  4,
  5,
  7,
  10,
  11,
  1.5,
  -1.5,
  -2,
  2.5,
  2.75,
  0.25,
  3,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  2 ** 60,
  true,
  false,
  [],
  ["a"],
  ["a", "b"],
  ["a", "a"],
  ["c"],
  [1],
  {},
];

/** The server's verdict: the validator's first issue, or `null`. */
function server(name: string, value: unknown): string | null {
  const entry = (declared.additionalFields as Record<string, unknown>)[
    name
  ] as {
    validator: { input: StandardSchemaV1 };
  };
  const result = entry.validator.input["~standard"].validate(value);
  if (result instanceof Promise) throw new Error("asynchronous validator");
  return result.issues === undefined ? null : (result.issues[0]?.message ?? "");
}

/** The pages' field for `name`, from the description as JSON (what a page receives). */
const FIELDS = new Map(
  (JSON.parse(JSON.stringify(declared.description)) as Field[]).map((field) => [
    field.name,
    field,
  ]),
);

/** Every disagreement between the server and `check`. */
function differences(
  check: (field: Field, value: unknown) => string | null,
): string[] {
  const found: string[] = [];
  for (const [name, field] of FIELDS) {
    for (const value of VALUES) {
      const expected = server(name, value);
      const actual = check(field, value);
      if (expected !== actual) {
        found.push(
          `${name} ${JSON.stringify(value)}: server ${JSON.stringify(expected)}, page ${JSON.stringify(actual)}`,
        );
      }
    }
  }
  return found;
}

describe("checkField and the server's validator", () => {
  it("agree on every verdict and message", () => {
    expect(differences(checkField)).toEqual([]);
  });

  it("cover each rule: every message of every field is met at least once", () => {
    const met = new Set<string>();
    for (const [name] of FIELDS) {
      for (const value of VALUES) {
        const message = server(name, value);
        if (message !== null) met.add(`${name}:${message}`);
      }
    }
    for (const [name, field] of FIELDS) {
      const wanted = [field.messages.type];
      if (field.required) wanted.push(field.messages.required);
      if (field.minLength !== null) wanted.push(field.messages.minLength);
      if (field.maxLength !== null) wanted.push(field.messages.maxLength);
      if (field.pattern !== null) wanted.push(field.messages.pattern);
      if (field.min !== null) wanted.push(field.messages.min);
      if (field.max !== null) wanted.push(field.messages.max);
      if (field.step !== null) wanted.push(field.messages.step);
      for (const message of wanted) {
        expect(met.has(`${name}:${message}`), `${name}: ${message}`).toBe(true);
      }
    }
  });

  it("negative control: a copy with the maxLength rule dropped differs", () => {
    const dropped = (field: Field, value: unknown) =>
      checkField({ ...field, maxLength: null }, value);
    expect(differences(dropped).length).toBeGreaterThan(0);
  });

  it("checks only the type and required of a field the server does not enforce", () => {
    const field: Field = { ...FIELDS.get("text")!, enforced: false };
    expect(checkField(field, "a")).toBeNull();
    expect(checkField(field, "abcdefgh")).toBeNull();
    expect(checkField(field, 5)).toBe(field.messages.type);
    expect(checkField(field, "")).toBe(field.messages.required);
  });
});
