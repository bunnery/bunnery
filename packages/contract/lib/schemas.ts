/**
 * Schemas the core builds: `recordOf` (a schema over a record of schemas),
 * `documented` (a JSON Schema that documents and never checks), and the
 * markers describeContract reads.
 */
import type { StandardJSONSchemaV1, StandardSchemaV1 } from "./standardSchema";
import type { AnyContract, ContractKind, MaybePromise, Schema } from "./model";
import { issueRule } from "./issueRules";
import { readFacts } from "./issues";
import { isContract, isPromiseLike } from "./model";

/**
 * A Standard JSON Schema converter (`~standard.jsonSchema`): one JSON Schema
 * for what a schema accepts, one for what it produces. The vendored spec's
 * `StandardJSONSchemaV1.Converter`, under a shorter internal name.
 *
 * @internal
 */
export type JsonSchemaConverter = StandardJSONSchemaV1.Converter;

/**
 * A JSON Schema given to `documented()` or `toStandardSchema()`: one JSON
 * Schema object (the same for input and output, whatever the target), or a
 * {@link JsonSchemaConverter}. Its name is not approved.
 *
 * @internal
 */
export type JsonSchemaSource = JsonSchemaDocument | JsonSchemaConverter;

/**
 * One JSON Schema document, typed as the Standard JSON Schema spec types
 * what a converter returns.
 *
 * @internal
 */
export type JsonSchemaDocument = ReturnType<JsonSchemaConverter["input"]>;

/** A Standard Schema whose `~standard` also carries a JSON Schema converter. */
export interface SchemaWithJson<
  Input = StandardSchemaV1.InferInput<StandardSchemaV1>,
  Output = Input,
> extends StandardSchemaV1<Input, Output> {
  /** The Standard Schema properties, with the converter. */
  readonly "~standard": StandardSchemaV1.Props<Input, Output> & {
    /** The JSON Schema converter (Standard JSON Schema). */
    readonly jsonSchema: JsonSchemaConverter;
  };
}

/** Marks a schema as documentation only (`documented()`). */
const DOCUMENTED: unique symbol = Symbol.for("bun-validate.documented");
/** Marks a schema with its body kind (`chunks()`, `sse()`, `opaque()`). */
const KIND: unique symbol = Symbol.for("bun-validate.kind");
/** Marks a schema with the contract its rows expand into (an `sse()` body's events, plan §4.12 M4). */
const NESTED: unique symbol = Symbol.for("bun-validate.nested");
/** Marks a schema the framework declared on its own (plan §4.12 m5). */
const IMPLICIT: unique symbol = Symbol.for("bun-validate.implicit");

/** Whether `value` is a converter: an object with `input` and `output` functions. */
function isConverter(value: unknown): value is JsonSchemaConverter {
  return (
    typeof value === "object" &&
    value !== null &&
    "input" in value &&
    typeof value.input === "function" &&
    "output" in value &&
    typeof value.output === "function"
  );
}

/**
 * The host's `structuredClone` (browsers, Bun, Node 17+). Declared here so
 * the package type-checks, and builds its declarations, with no
 * environment's types (it imports none).
 */
declare function structuredClone<T>(value: T): T;

/** A converter from a {@link JsonSchemaSource}; a plain object is returned as a copy each call. */
export function toConverter(source: JsonSchemaSource): JsonSchemaConverter {
  if (isConverter(source)) return source;
  const copy = (): JsonSchemaDocument => structuredClone(source);
  return { input: copy, output: copy };
}

/** The converter a schema carries in `~standard.jsonSchema`, if any. */
export function jsonSchemaOf(schema: Schema): JsonSchemaConverter | undefined {
  const props = schema["~standard"];
  return "jsonSchema" in props && isConverter(props.jsonSchema)
    ? props.jsonSchema
    : undefined;
}

/** Whether `schema` came from `documented()`: it documents, and never checks. */
export function isDocumented<S>(schema: S): boolean {
  return (
    typeof schema === "object" &&
    schema !== null &&
    DOCUMENTED in schema &&
    schema[DOCUMENTED] === true
  );
}

/**
 * Marks `schema` as a body of `kind`, read by `describeContract`. Returns
 * `schema`. For `chunks()`, `sse()` and `opaque()`; not exported.
 *
 * @internal
 */
export function markKind<S extends object>(schema: S, kind: ContractKind): S {
  Object.defineProperty(schema, KIND, {
    value: kind,
    enumerable: false,
    configurable: true,
  });
  return schema;
}

/**
 * Marks `schema` as declared by the framework rather than the app (a
 * validator's own failure status): `describeContract` flags
 * its rows `implicit`, and `mergeContracts` lets any declared schema for the
 * same part win over it. Returns `schema`. Not exported.
 *
 * @internal
 */
export function markImplicit<S extends object>(schema: S): S {
  Object.defineProperty(schema, IMPLICIT, {
    value: true,
    enumerable: false,
    configurable: true,
  });
  return schema;
}

/** Whether `markImplicit` marked `schema`. */
export function isImplicit<S>(schema: S): boolean {
  return (
    typeof schema === "object" &&
    schema !== null &&
    IMPLICIT in schema &&
    schema[IMPLICIT] === true
  );
}

/** The kind `markKind` recorded on `schema`; `"value"` when none. */
export function kindOf<S>(schema: S): ContractKind {
  if (typeof schema !== "object" || schema === null || !(KIND in schema)) {
    return "value";
  }
  const kind = schema[KIND];
  return kind === "chunks" || kind === "sse" || kind === "opaque"
    ? kind
    : "value";
}

/**
 * The media type an `opaque(mediaType)` declaration carries; `undefined` for
 * any other schema, `opaque()` included. Such a declaration is a whole
 * status's spec, so a media map refuses it as a value.
 *
 * @internal
 */
export function opaqueMediaType<S>(schema: S): string | undefined {
  if (
    kindOf(schema) !== "opaque" ||
    typeof schema !== "object" ||
    schema === null ||
    !("mediaType" in schema)
  ) {
    return undefined;
  }
  return typeof schema.mediaType === "string" ? schema.mediaType : undefined;
}

/**
 * A pass-through Standard Schema for a part known only as JSON Schema
 * (docs-only responses, routes documented for Swagger): it **documents and
 * never checks**. Its `validate` hands back what it is given, and a guard
 * skips it entirely; its `~standard.jsonSchema` returns `jsonSchema` for
 * input and output. When layers are merged, a checking schema
 * for the same part wins over it, with a warning if the two disagree.
 *
 * @typeParam T The type it claims (nothing checks it). Default `unknown`.
 * @param jsonSchema One JSON Schema object, or a converter.
 *
 * @example
 * ```ts
 * const Legacy = documented<{ id: string }>({
 *   type: "object",
 *   properties: { id: { type: "string" } },
 *   required: ["id"],
 * });
 * ```
 */
// eslint-disable-next-line no-restricted-syntax -- a schema known only as JSON Schema checks nothing, so what it lets through is unknown unless the caller names it
export function documented<T = unknown>(
  jsonSchema: JsonSchemaSource,
): SchemaWithJson<T, T> {
  if (typeof jsonSchema !== "object" || jsonSchema === null) {
    throw new TypeError(
      "documented(): expected a JSON Schema object or converter",
    );
  }
  const schema: SchemaWithJson<T, T> = {
    "~standard": {
      version: 1,
      vendor: "bun-common/documented",
      // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/consistent-type-assertions -- a pass-through schema: the Standard Schema input it must accept, claimed as the type its caller names without a check
      validate: (value: unknown) => ({ value: value as T }),
      jsonSchema: toConverter(jsonSchema),
    },
  };
  Object.defineProperty(schema, DOCUMENTED, { value: true, enumerable: false });
  return schema;
}

/** `$schema` taken off a member's JSON Schema, since the record states it once. */
function withoutDialect(
  json: JsonSchemaDocument,
): [JsonSchemaDocument, JsonSchemaDocument["$schema"]] {
  const { $schema, ...rest } = json;
  return [rest, $schema];
}

/** The record's JSON Schema in one direction, composed from its members'. */
function composeJson(
  members: readonly (readonly [string, JsonSchemaConverter])[],
  direction: "input" | "output",
  options: StandardJSONSchemaV1.Options,
): JsonSchemaDocument {
  const properties: JsonSchemaDocument = {};
  let dialect: JsonSchemaDocument["$schema"];
  for (const [key, converter] of members) {
    const [json, $schema] = withoutDialect(converter[direction](options));
    properties[key] = json;
    dialect ??= $schema;
  }
  return {
    ...(dialect === undefined ? {} : { $schema: dialect }),
    type: "object",
    properties,
    required: members.map(([key]) => key),
  };
}

/**
 * A Standard Schema over a record of schemas (a flow's children results, a
 * gRPC metadata map): each key is checked by its own schema, and the output
 * holds the declared keys only. Synchronous when every member is. When every
 * member carries `~standard.jsonSchema`, so does the record, composed from
 * theirs; otherwise it carries none.
 *
 * @param schemas The member schemas, by key.
 * @param options The record schema's options.
 * @param options.vendor The vendor it reports; default `"bun-common"`.
 */
export function recordOf<const M extends Readonly<Record<string, Schema>>>(
  schemas: M,
  options: {
    /** The vendor the record schema reports. Default `"bun-common"`. */
    readonly vendor?: string;
  } = {},
): StandardSchemaV1<
  { -readonly [K in keyof M]: StandardSchemaV1.InferInput<M[K]> },
  { -readonly [K in keyof M]: StandardSchemaV1.InferOutput<M[K]> }
> {
  type In = { -readonly [K in keyof M]: StandardSchemaV1.InferInput<M[K]> };
  type Out = { -readonly [K in keyof M]: StandardSchemaV1.InferOutput<M[K]> };
  /** What one member's `validate` settles to. */
  type MemberResult = Awaited<ReturnType<Schema["~standard"]["validate"]>>;
  const entries = Object.entries(schemas);
  const finish = (
    settled: readonly MemberResult[],
    received: object,
  ): StandardSchemaV1.Result<Out> => {
    const issues: StandardSchemaV1.Issue[] = [];
    const out: [string, StandardSchemaV1.InferOutput<Schema>][] = [];
    settled.forEach((result, i) => {
      const key = entries[i][0];
      if (result.issues) {
        for (const issue of result.issues) {
          // The member's rule is read here, where its vendor's issue is
          // whole: the record's own issue keeps only what it names.
          const rule = issueRule(
            issue,
            readFacts(Reflect.get(received, key), issue.path),
          );
          issues.push({
            message: issue.message,
            path: [key, ...(issue.path ?? [])],
            ...("code" in issue && typeof issue.code === "string"
              ? { code: issue.code }
              : {}),
            ...rule,
          });
        }
      } else out.push([key, result.value]);
    });
    if (issues.length > 0) return { issues };
    // The output holds each declared key with its schema's output: the
    // record type promises no more than that, but cannot see it built.
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a record built from the schema map's own keys, which its type cannot see built
    return { value: Object.fromEntries(out) as Out };
  };
  const validate = (
    value: unknown,
  ): MaybePromise<StandardSchemaV1.Result<Out>> => {
    if (typeof value !== "object" || value === null) {
      return { issues: [{ message: "Expected an object", path: [] }] };
    }
    const results = entries.map(([key, schema]) =>
      schema["~standard"].validate(Reflect.get(value, key)),
    );
    const settled: MemberResult[] = [];
    for (const result of results) {
      // Promise.all adopts any thenable a member answers with, not only a
      // Promise.
      if (isPromiseLike(result)) {
        return Promise.all(results).then((all) => finish(all, value));
      }
      settled.push(result);
    }
    return finish(settled, value);
  };
  const converters = entries.map(
    ([key, schema]) => [key, jsonSchemaOf(schema)] as const,
  );
  const props: StandardSchemaV1.Props<In, Out> & {
    jsonSchema?: JsonSchemaConverter;
  } = {
    version: 1,
    vendor: options.vendor ?? "bun-common",
    validate,
  };
  if (
    converters.every(
      (entry): entry is readonly [string, JsonSchemaConverter] =>
        entry[1] !== undefined,
    )
  ) {
    props.jsonSchema = {
      input: (o) => composeJson(converters, "input", o),
      output: (o) => composeJson(converters, "output", o),
    };
  }
  return { "~standard": props };
}

/**
 * Records on `schema` the contract its row expands into: an `sse()` body
 * carries its events as an SSE contract (keyed by `event`, parts `data` and
 * `id`), so `describeContract` lists them as the row's `nested` rows,
 * identical to an SSE writer's own. Returns `schema`. Not
 * exported.
 *
 * @internal
 */
export function markNested<S extends object>(
  schema: S,
  contract: AnyContract,
): S {
  Object.defineProperty(schema, NESTED, {
    value: contract,
    enumerable: false,
    configurable: true,
  });
  return schema;
}

/** The contract `markNested` recorded on `schema`, if any. */
export function nestedOf<S>(schema: S): AnyContract | undefined {
  if (typeof schema !== "object" || schema === null || !(NESTED in schema)) {
    return undefined;
  }
  const nested = schema[NESTED];
  return isContract(nested) ? nested : undefined;
}
