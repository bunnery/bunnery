/**
 * A small schema builder for the management API's requests and responses:
 * each schema is a Standard Schema that also
 * carries its JSON Schema (the Standard JSON Schema converter, through
 * @bunnery/common's `withJsonSchema`), so @bunnery/common's `validate()` checks a
 * route both ways and `generateOpenApi()` documents it, with no dependency.
 *
 * It covers what the API's documents need and no more: strings, whole
 * numbers, booleans, literals, arrays, records, objects with optional keys
 * (no unknown key accepted), nullables, any JSON value, and query objects
 * whose values arrive as strings.
 */
import type { StandardSchemaV1 } from "@bunnery/common";
import { isArray, withJsonSchema } from "@bunnery/common";
import type { JsonObject, JsonValue } from "@bunnery/contract";
import { isOneOf, isRecord } from "../policy/unchecked";

/** A JSON Schema object, as the documents carry it. */
export type JsonSchema = Readonly<JsonObject>;

/** What a check answers for a value it refused, beside the issue it added: never a value a caller sees. */
const REFUSED: unique symbol = Symbol("refused");

/** {@link REFUSED}'s type. */
type Refused = typeof REFUSED;

/** How a query string's text is converted for a schema. */
type Coerce = "number" | "boolean" | "list";

/** One problem a schema found, at `path`. */
interface Issue {
  /** What is wrong. */
  readonly message: string;
  /** Where, from the validated value's root. */
  readonly path: readonly (string | number)[];
}

/** A schema: a Standard Schema with its JSON Schema and a direct checker. */
export interface Schema<T> extends StandardSchemaV1<T> {
  /** The JSON Schema it documents. */
  readonly json: JsonSchema;
  /** Checks `value` at `path`, adding issues; the value it produces, or {@link REFUSED} with an issue added. */
  readonly check: (
    value: unknown,
    path: readonly (string | number)[],
    issues: Issue[],
  ) => T | Refused;
  /** Whether an object may leave this key out (set by {@link s.optional}). */
  readonly optional?: boolean;
  /** Whether a query string's text is converted for it (numbers, booleans, lists). */
  readonly coerce?: Coerce;
}

/** Any schema, whatever it produces: what an object's shape holds. */
interface SchemaLike {
  /** The JSON Schema it documents. */
  readonly json: JsonSchema;
  /** Its checker (see {@link Schema.check}). */
  readonly check: <TValue>(
    value: TValue,
    path: readonly (string | number)[],
    issues: Issue[],
  ) => void;
  /** Whether an object may leave this key out. */
  readonly optional?: boolean;
  /** Whether a query string's text is converted for it. */
  readonly coerce?: Coerce;
}

/** The value a schema produces. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

/** An object shape: a schema per key. */
type Shape = Readonly<Record<string, SchemaLike>>;

/** The keys of `S` an object may leave out. */
type OptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends { readonly optional: true } ? K : never;
}[keyof S];

/** The object a shape produces. */
export type InferShape<S extends Shape> = {
  readonly [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]>;
} & {
  readonly [K in OptionalKeys<S>]?: Infer<S[K]>;
};

/** Describes a value for a message. */
function describe<TValue>(value: TValue): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  return typeof value === "object"
    ? "an object"
    : `${typeof value} ${JSON.stringify(value)}`;
}

/** What a schema carries beside its checker: whether it is optional, how a query converts it. */
interface Extra {
  /** Present (`true`) when an object may leave the key out. */
  readonly optional?: true;
  /** How a query string's text is converted for it. */
  readonly coerce?: Coerce;
}

/**
 * Whether no issue was added since `before`: the value just checked is
 * then what its schema produces, every part of it checked by its own.
 */
function passed<T>(
  value: unknown,
  issues: readonly Issue[],
  before: number,
): value is T {
  return issues.length === before;
}

/** A schema from its JSON Schema and checker, with `extra` as given (no key set to `undefined`). */
function make<T>(
  json: JsonSchema,
  check: Schema<T>["check"],
  extra: Extra = {},
): Schema<T> {
  const schema = {
    ...extra,
    json,
    check,
    "~standard": {
      version: 1 as const,
      vendor: "bun-security",
      validate: (value: unknown): StandardSchemaV1.Result<T> => {
        const issues: Issue[] = [];
        const out = check(value, [], issues);
        if (issues.length === 0 && out !== REFUSED) return { value: out };
        if (issues.length === 0)
          issues.push({ message: "is not valid", path: [] });
        return {
          issues: issues.map((issue) => ({
            message: issue.message,
            path: [...issue.path],
          })),
        };
      },
    },
  };
  return withJsonSchema(schema, json);
}

/** `coerce` as an extra: none when `undefined`. */
function coerceOf(coerce: Coerce | undefined): Extra {
  return coerce === undefined ? {} : { coerce };
}

/** String options. */
interface StringOptions {
  /** The shortest. Default 0. */
  readonly min?: number;
  /** The longest. Default 10,000. */
  readonly max?: number;
  /** A pattern the whole string must match. */
  readonly pattern?: RegExp;
  /** A description for the document. */
  readonly description?: string;
}

/** Number options. */
interface NumberOptions {
  /** The least. */
  readonly min?: number;
  /** The most. */
  readonly max?: number;
  /** A description for the document. */
  readonly description?: string;
}

/** The builder. */
export const s = {
  /** A string. */
  string(options: StringOptions = {}): Schema<string> {
    const max = options.max ?? 10_000;
    return make<string>(
      {
        type: "string",
        ...(options.min === undefined ? {} : { minLength: options.min }),
        maxLength: max,
        ...(options.pattern === undefined
          ? {}
          : { pattern: options.pattern.source }),
        ...(options.description === undefined
          ? {}
          : { description: options.description }),
      },
      (value, path, issues) => {
        if (typeof value !== "string") {
          issues.push({
            message: `must be a string; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        if (value.length < (options.min ?? 0) || value.length > max) {
          issues.push({
            message: `must be ${options.min ?? 0} to ${max} characters long`,
            path,
          });
          return REFUSED;
        }
        if (options.pattern !== undefined && !options.pattern.test(value)) {
          issues.push({
            message: `must match ${options.pattern.source}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
    );
  },

  /** A whole number. */
  int(options: NumberOptions = {}): Schema<number> {
    return make<number>(
      {
        type: "integer",
        ...(options.min === undefined ? {} : { minimum: options.min }),
        ...(options.max === undefined ? {} : { maximum: options.max }),
        ...(options.description === undefined
          ? {}
          : { description: options.description }),
      },
      (value, path, issues) => {
        if (typeof value !== "number" || !Number.isSafeInteger(value)) {
          issues.push({
            message: `must be a whole number; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        if (
          (options.min !== undefined && value < options.min) ||
          (options.max !== undefined && value > options.max)
        ) {
          issues.push({
            message: `must be from ${options.min ?? "-∞"} to ${options.max ?? "∞"}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
      { coerce: "number" },
    );
  },

  /** A finite number (a latency, a share). */
  number(options: NumberOptions = {}): Schema<number> {
    return make<number>(
      {
        type: "number",
        ...(options.min === undefined ? {} : { minimum: options.min }),
        ...(options.max === undefined ? {} : { maximum: options.max }),
        ...(options.description === undefined
          ? {}
          : { description: options.description }),
      },
      (value, path, issues) => {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          issues.push({
            message: `must be a finite number; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        if (
          (options.min !== undefined && value < options.min) ||
          (options.max !== undefined && value > options.max)
        ) {
          issues.push({
            message: `must be from ${options.min ?? "-∞"} to ${options.max ?? "∞"}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
    );
  },

  /** `true` or `false`. */
  boolean(description?: string): Schema<boolean> {
    return make<boolean>(
      {
        type: "boolean",
        ...(description === undefined ? {} : { description }),
      },
      (value, path, issues) => {
        if (typeof value !== "boolean") {
          issues.push({
            message: `must be true or false; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
      { coerce: "boolean" },
    );
  },

  /** A string, a number or a boolean: one value a message names. */
  scalar(description?: string): Schema<string | number | boolean> {
    return make<string | number | boolean>(
      {
        type: ["string", "number", "boolean"],
        ...(description === undefined ? {} : { description }),
      },
      (value, path, issues) => {
        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          return value;
        }
        issues.push({
          message: `must be a string, a number or a boolean; got ${describe(value)}`,
          path,
        });
        // Not read: the issue fails the whole value.
        return "";
      },
    );
  },

  /** One of `values`. */
  enum<const T extends string>(
    values: readonly T[],
    description?: string,
  ): Schema<T> {
    return make<T>(
      {
        type: "string",
        enum: [...values],
        ...(description === undefined ? {} : { description }),
      },
      (value, path, issues) => {
        if (!isOneOf(value, values)) {
          issues.push({
            message: `must be one of ${values.join(", ")}; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
    );
  },

  /** One of a few whole numbers (the days of an overlap). */
  intEnum<const T extends number>(
    values: readonly T[],
    description?: string,
  ): Schema<T> {
    return make<T>(
      {
        type: "integer",
        enum: [...values],
        ...(description === undefined ? {} : { description }),
      },
      (value, path, issues) => {
        const found = values.find((each) => each === value);
        if (found === undefined) {
          issues.push({
            message: `must be one of ${values.join(", ")}; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        return found;
      },
      { coerce: "number" },
    );
  },

  /** An array of `item`, at most `max` long. */
  array<T>(item: Schema<T>, max = 1_000): Schema<T[]> {
    return make<T[]>(
      { type: "array", items: item.json, maxItems: max },
      (value, path, issues) => {
        if (!isArray(value)) {
          issues.push({
            message: `must be an array; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        if (value.length > max) {
          issues.push({ message: `must have at most ${max} items`, path });
          return REFUSED;
        }
        const out: T[] = [];
        let refused = false;
        value.forEach((entry, at) => {
          const checked = item.check(entry, [...path, at], issues);
          if (checked === REFUSED) refused = true;
          else out.push(checked);
        });
        return refused ? REFUSED : out;
      },
      { coerce: "list" },
    );
  },

  /** An object of string keys to `value`, at most `max` keys. */
  record<T>(value: Schema<T>, max = 100): Schema<Record<string, T>> {
    return make<Record<string, T>>(
      { type: "object", additionalProperties: value.json, maxProperties: max },
      (input, path, issues) => {
        if (!isRecord(input)) {
          issues.push({
            message: `must be an object; got ${describe(input)}`,
            path,
          });
          return REFUSED;
        }
        const entries = Object.entries(input);
        let refused = false;
        if (entries.length > max) {
          issues.push({ message: `must have at most ${max} keys`, path });
          refused = true;
        }
        const out: Record<string, T> = {};
        for (const [key, entry] of entries) {
          const checked = value.check(entry, [...path, key], issues);
          if (checked === REFUSED) refused = true;
          else out[key] = checked;
        }
        return refused ? REFUSED : out;
      },
    );
  },

  /** An object with exactly `shape`'s keys (optional ones may be absent); no other key. */
  object<const S extends Shape>(
    shape: S,
    description?: string,
  ): Schema<InferShape<S>> {
    const required = Object.entries(shape)
      .filter(([, schema]) => schema.optional !== true)
      .map(([key]) => key);
    return make<InferShape<S>>(
      {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(shape).map(([key, schema]) => [key, schema.json]),
        ),
        ...(required.length === 0 ? {} : { required }),
        additionalProperties: false,
        ...(description === undefined ? {} : { description }),
      },
      (value, path, issues) => {
        if (!isRecord(value)) {
          issues.push({
            message: `must be an object; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        const before = issues.length;
        for (const key of Object.keys(value)) {
          if (!(key in shape))
            issues.push({
              message: "is not a known key",
              path: [...path, key],
            });
        }
        for (const [key, schema] of Object.entries(shape)) {
          if (value[key] === undefined) {
            if (schema.optional !== true)
              issues.push({ message: "is required", path: [...path, key] });
            continue;
          }
          schema.check(value[key], [...path, key], issues);
        }
        return passed<InferShape<S>>(value, issues, before) ? value : REFUSED;
      },
    );
  },

  /**
   * A query object: `shape`'s keys, each read from its string (a whole
   * number, a boolean, a comma-separated list) before it is checked.
   */
  query<const S extends Shape>(shape: S): Schema<InferShape<S>> {
    const inner = s.object(shape);
    return make<InferShape<S>>(inner.json, (value, path, issues) => {
      if (!isRecord(value)) return inner.check(value, path, issues);
      const coerced: Record<string, JsonValue | undefined> = {};
      for (const [key, given] of Object.entries(value)) {
        const schema = shape[key];
        // A query's values are text, or lists of text (repeated keys).
        const text = queryText(given);
        if (
          schema?.coerce === "number" &&
          typeof text === "string" &&
          /^-?\d+$/.test(text)
        ) {
          coerced[key] = Number(text);
        } else if (
          schema?.coerce === "boolean" &&
          (text === "true" || text === "false")
        ) {
          coerced[key] = text === "true";
        } else if (schema?.coerce === "list" && typeof text === "string") {
          coerced[key] = text === "" ? [] : text.split(",");
        } else {
          coerced[key] = text;
        }
      }
      return inner.check(coerced, path, issues);
    });
  },

  /**
   * One of `variants`, chosen by the value of their member `key` (a
   * discriminated union), documented as a `oneOf`.
   */
  oneOf<const V extends Readonly<Record<string, SchemaLike>>>(
    key: string,
    variants: V,
  ): Schema<Infer<V[keyof V]>> {
    const names = Object.keys(variants);
    return make<Infer<V[keyof V]>>(
      { oneOf: Object.values(variants).map((variant) => variant.json) },
      (value, path, issues) => {
        const tag = isRecord(value) ? value[key] : undefined;
        const variant =
          typeof tag === "string" && Object.hasOwn(variants, tag)
            ? variants[tag]
            : undefined;
        if (variant === undefined) {
          issues.push({
            message: `${key} must be one of ${names.join(", ")}`,
            path: [...path, key],
          });
          return REFUSED;
        }
        const before = issues.length;
        variant.check(value, path, issues);
        return passed<Infer<V[keyof V]>>(value, issues, before)
          ? value
          : REFUSED;
      },
    );
  },

  /** `schema`, or absent from its object. */
  optional<T>(schema: Schema<T>): Schema<T> & { readonly optional: true } {
    const made = make<T>(schema.json, schema.check, {
      optional: true,
      ...coerceOf(schema.coerce),
    });
    return { ...made, optional: true };
  },

  /** `schema`, or `null`. */
  nullable<T>(schema: Schema<T>): Schema<T | null> {
    return make<T | null>(
      { anyOf: [schema.json, { type: "null" }] },
      (value, path, issues) =>
        value === null ? null : schema.check(value, path, issues),
      coerceOf(schema.coerce),
    );
  },

  /** Any JSON value; `description` says what it is. */
  json(description: string): Schema<JsonValue> {
    return make<JsonValue>({ description }, (value, path, issues) => {
      if (isJsonTop(value)) return value;
      issues.push({
        message: `must be a JSON value; got ${describe(value)}`,
        path,
      });
      return REFUSED;
    });
  },

  /**
   * `schema`'s checks, documented by `json` instead of its own JSON Schema
   * (the policy's, whose own validator runs in the handlers).
   */
  documented<T>(schema: Schema<T>, json: JsonSchema): Schema<T> {
    return make<T>(json, schema.check, {
      ...(schema.optional === true ? { optional: true } : {}),
      ...coerceOf(schema.coerce),
    });
  },

  /**
   * A JSON value that `is` accepts, documented by `json`: for an answer whose
   * shape its own checker knows (a condition, a key or an index).
   */
  checked<T>(
    json: JsonSchema,
    is: (value: JsonValue) => value is JsonValue & T,
  ): Schema<T> {
    return make<T>(json, (value, path, issues) => {
      if (isJsonTop(value) && is(value)) return value;
      issues.push({ message: `is not valid; got ${describe(value)}`, path });
      return REFUSED;
    });
  },

  /** A JSON object, checked only for being one; `description` says what it is. */
  anyObject(description: string): Schema<Readonly<JsonObject>> {
    return make<Readonly<JsonObject>>(
      { type: "object", description },
      (value, path, issues) => {
        if (!isRecord(value) || !isJsonTop(value)) {
          issues.push({
            message: `must be an object; got ${describe(value)}`,
            path,
          });
          return REFUSED;
        }
        return value;
      },
    );
  },
};

/** A query value as text: a list's items joined by commas; anything else as it is. */
function queryText<TValue>(value: TValue): JsonValue | undefined {
  if (isArray(value)) return value.join(",");
  return isJsonTop(value) ? value : undefined;
}

/**
 * Whether `value` is a JSON value, checked at its top: a request's body and
 * query arrive parsed from JSON or text, and an answer is written as JSON,
 * so what lies inside is JSON already (a deep walk would cost a pass over
 * each document).
 */
function isJsonTop(value: unknown): value is JsonValue {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "object"
  );
}
