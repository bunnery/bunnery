/** `encrypted()`: a schema that decrypts, then validates. */
import type { StandardJSONSchemaV1, StandardSchemaV1 } from "../standardSchema";
import type { Encrypted, PurposeOptions } from "../types";
import type { Decryptor } from "./decryptor";
import { DecryptionError } from "../errors";
import { checkPurpose } from "../format";

/**
 * Which fields of an object are encrypted, each with its purpose: a field's
 * name, or a path with dots (`"address.street"`), to its `purpose`.
 */
export type EncryptedFields = Readonly<Record<string, string>>;

/** The fields of `F` under `K`, their paths shortened by it. */
type FieldsUnder<F, K extends string> = {
  [P in keyof F as P extends `${K}.${infer Rest}` ? Rest : never]: F[P];
};

/**
 * Whether a field or dotted path `P` exists in `T`; `true` for a `T` that is
 * not known. A dot always separates, so a key with one in its name has no path.
 */
type HasPath<T, P> = unknown extends T
  ? true
  : T extends readonly unknown[] | null | undefined
    ? false
    : P extends `${infer Head}.${infer Rest}`
      ? Head extends keyof T
        ? HasPath<T[Head], Rest>
        : false
      : P extends keyof T
        ? true
        : false;

/** `F`, refused at each path `T` does not have. A plain {@link EncryptedFields} has no paths to check. */
type KnownFields<T, F> = string extends keyof F
  ? unknown
  : {
      readonly [P in keyof F]: true extends HasPath<T, P> ? string : never;
    };

/** `T` with the fields `F` names replaced by their encrypted strings: what the client sends. */
export type WithEncrypted<T, F> = T extends object
  ? {
      [K in keyof T]: string extends keyof F
        ? T[K] | Encrypted<NonNullable<T[K]>> // which fields is not known
        : K extends keyof F
          ? Encrypted<NonNullable<T[K]>> | Extract<T[K], null | undefined>
          : K extends string
            ? [keyof FieldsUnder<F, K>] extends [never]
              ? T[K]
              : WithEncrypted<T[K], FieldsUnder<F, K>>
            : T[K];
    }
  : T;

/** A schema whose input is encrypted and whose output is the inner schema's. */
export interface EncryptedSchema<
  Input = unknown,
  Output = Input,
> extends StandardSchemaV1<Input, Output> {
  /** The Standard Schema properties, with the inner schema's JSON Schema when it has one. */
  readonly "~standard": StandardSchemaV1.Props<Input, Output> &
    Partial<StandardJSONSchemaV1.Props<Input, Output>>;
}

/** A JSON Schema, as a plain object. */
type JsonObject = Record<string, unknown>;

/** What an encrypted value looks like in a JSON Schema. */
const ENCRYPTED_STRING = {
  type: "string",
  contentEncoding: "base64url",
  description: "A value encrypted with the server's public key",
} as const;

/** Whether `value` is an object with fields, not a list. */
function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Decrypts `value`, or says why not as a validation issue. */
async function open(
  decryptor: Decryptor,
  value: unknown,
  purpose: string,
  path: readonly string[] | undefined,
): Promise<
  | { readonly value: unknown; readonly issue?: undefined }
  | { readonly issue: StandardSchemaV1.Issue }
> {
  try {
    return { value: await decryptor.decrypt(value as string, { purpose }) };
  } catch (error) {
    // A key source that is down is the server's failure, not a bad field.
    if (!(error instanceof DecryptionError)) throw error;
    if ("cause" in error) throw error.cause as Error;
    return { issue: { message: error.message, ...(path ? { path } : {}) } };
  }
}

/** An object on the way to an encrypted field, which the sender made something else. */
function notAnObject(path: readonly string[]): StandardSchemaV1.Issue {
  return {
    message: "The value must be an object: it holds an encrypted field",
    ...(path.length > 0 ? { path } : {}),
  };
}

/**
 * `value` with its plain objects and lists copied, so that a schema which
 * writes into what it checks changes no other copy. Files and instances of
 * classes are left as they are. A loop, not recursion: the sender chooses how
 * deep the value goes.
 */
function copyOf(value: JsonObject): JsonObject {
  const copies = new Map<unknown, unknown>();
  const left: JsonObject[] = [];
  const copy = (from: unknown): unknown => {
    if (copies.has(from)) return copies.get(from);
    const prototype: unknown =
      typeof from === "object" && from !== null
        ? Object.getPrototypeOf(from)
        : undefined;
    const to = Array.isArray(from)
      ? [...(from as unknown[])]
      : prototype === Object.prototype || prototype === null
        ? { ...(from as JsonObject) }
        : undefined;
    if (to === undefined) return from;
    copies.set(from, to);
    left.push(to as JsonObject);
    return to;
  };
  const root = { ...value };
  copies.set(value, root);
  left.push(root);
  for (const at of left)
    for (const key of Object.keys(at)) at[key] = copy(at[key]);
  return root;
}

/**
 * The parent of `path`'s last key in `root`. `undefined` when one on the way
 * is absent, which the inner schema judges. An issue when one is something
 * else, such as a list: the field could be in it, in plain text.
 */
function parentOf(
  root: JsonObject,
  path: readonly string[],
): { readonly parent?: JsonObject; readonly issue?: StandardSchemaV1.Issue } {
  let at = root;
  for (const [index, key] of path.slice(0, -1).entries()) {
    const next = Object.hasOwn(at, key) ? at[key] : undefined;
    if (next === undefined || next === null) return {};
    if (!isObject(next))
      return { issue: notAnObject(path.slice(0, index + 1)) };
    at = next;
  }
  return { parent: at };
}

/** What an issue says when its own message could hold a decrypted value. */
const WITHHELD =
  "The value is not valid (encrypted data was sent with it, so the reason is left out)";

/** An issue's path as keys: a library's own parts may hold the values beside them. */
function keysOf({ path = [] }: StandardSchemaV1.Issue): PropertyKey[] {
  return path.map((part) => (typeof part === "object" ? part.key : part));
}

/** Whether an issue at `keys` is at, inside or above an encrypted field. */
function touches(
  fields: readonly (readonly string[])[],
  keys: readonly PropertyKey[],
): boolean {
  return fields.some((field) =>
    field.every((key, at) => at >= keys.length || key === String(keys[at])),
  );
}

/**
 * `issues`, found in a decrypted value, without anything it could be read
 * from. Libraries quote the value they refuse (`must be digits (was "4242")`),
 * even at another field's path, and a validation error is logged and sent
 * back; whoever hides what was received from it, as @bunnery/common does,
 * knows only the encrypted string.
 *
 * `received` is what the same schema says of the value as it was sent, with
 * its fields still encrypted. An issue found there too, word for word, owes
 * nothing to what was decrypted, and is kept. Any other has a fixed message,
 * and its path only as far as the sent value goes.
 */
function withoutValues(
  issues: readonly StandardSchemaV1.Issue[],
  received: readonly StandardSchemaV1.Issue[],
  sent: unknown,
  fields: readonly (readonly string[])[],
): StandardSchemaV1.Issue[] {
  const textOf = (issue: StandardSchemaV1.Issue): string =>
    JSON.stringify([issue.message, ...keysOf(issue).map(String)]);
  const known = new Set(received.map(textOf));
  return issues.map((issue) => {
    const keys = keysOf(issue);
    if (!touches(fields, keys) && known.has(textOf(issue)))
      return { message: issue.message, path: keys };
    const path: PropertyKey[] = [];
    let at = sent;
    for (const key of keys) {
      if (typeof at !== "object" || at === null || !Object.hasOwn(at, key))
        break;
      path.push(key);
      at = (at as Record<PropertyKey, unknown>)[key];
    }
    return { message: WITHHELD, ...(path.length > 0 ? { path } : {}) };
  });
}

/** What the schema threw over a decrypted value, without its message or fields, which may hold it. */
function withoutMessage(thrown: unknown): Error {
  const error = new Error(
    "The schema threw while checking a decrypted value (its message is left out: it may hold the value)",
  );
  if (!(thrown instanceof Error)) return error;
  // Where it was thrown: the places alone, when they follow the message.
  const head = `${thrown.name}: ${thrown.message}\n`;
  if (thrown.stack?.startsWith(head)) {
    const places = thrown.stack
      .slice(head.length)
      .split("\n")
      .filter((line) => /^\s+at /.test(line));
    error.stack = [`${error.name}: ${error.message}`, ...places].join("\n");
  }
  return error;
}

/**
 * Validates `plain`, which holds decrypted values, with `schema`; `sent` is
 * the same value as it was received. Nothing decrypted leaves but the output.
 */
async function validatePlain(
  schema: StandardSchemaV1["~standard"],
  plain: unknown,
  sent: unknown,
  fields: readonly (readonly string[])[],
  given: StandardSchemaV1.Options | undefined,
): Promise<StandardSchemaV1.Result<unknown>> {
  let result: StandardSchemaV1.Result<unknown>;
  try {
    result = await schema.validate(plain, given);
  } catch (error) {
    throw withoutMessage(error);
  }
  if (result.issues === undefined) return result;
  let received: StandardSchemaV1.Result<unknown> | undefined;
  // Only for an issue it could keep: running a schema may have effects.
  if (
    isObject(sent) &&
    !result.issues.every((issue) => touches(fields, keysOf(issue)))
  )
    try {
      received = await schema.validate(copyOf(sent), given);
    } catch {
      // It expects the plain value: every message is the fixed one, then.
    }
  return {
    issues: withoutValues(result.issues, received?.issues ?? [], sent, fields),
  };
}

/** An encrypted string in place of `schema`, which may also have been `null`. */
function encryptedIn(schema: unknown): JsonObject {
  const nullable = (node: unknown): boolean =>
    isObject(node) &&
    (node.type === "null" ||
      (Array.isArray(node.type) && node.type.includes("null")) ||
      [node.anyOf, node.oneOf].some(
        (list) => Array.isArray(list) && list.some(nullable),
      ));
  // OpenAPI 3.0's own way to allow null.
  if (isObject(schema) && schema.nullable === true)
    return { ...ENCRYPTED_STRING, nullable: true };
  return nullable(schema)
    ? { anyOf: [{ ...ENCRYPTED_STRING }, { type: "null" }] }
    : { ...ENCRYPTED_STRING };
}

/**
 * Describes the field at `path` under `node` as an encrypted string, in
 * place. `original` is the whole schema before any change, where references
 * are looked up, and `followed` those already on the way here: one that comes
 * back to itself is left as it is.
 */
function describeField(
  node: unknown,
  path: readonly string[],
  original: JsonObject,
  followed: readonly string[] = [],
): void {
  if (!isObject(node)) return;
  let trail = followed;
  const { $ref } = node;
  if (typeof $ref === "string" && /^#(?:\/|$)/.test($ref)) {
    if (followed.includes($ref)) return;
    trail = [...followed, $ref];
    // Its own copy: the definition may be used where nothing is encrypted.
    const target = $ref
      .split("/")
      .slice(1)
      .reduce<unknown>(
        (at, key) => (isObject(at) ? at[key] : undefined),
        original,
      );
    if (isObject(target)) {
      delete node.$ref;
      Object.assign(node, structuredClone(target));
      return describeField(node, path, original, trail);
    }
  }
  for (const list of [node.anyOf, node.oneOf, node.allOf])
    if (Array.isArray(list))
      for (const branch of list) describeField(branch, path, original, trail);
  const [key, ...rest] = path as [string, ...string[]];
  const { properties } = node;
  if (!isObject(properties) || !Object.hasOwn(properties, key)) return;
  if (rest.length > 0) describeField(properties[key], rest, original);
  else properties[key] = encryptedIn(properties[key]);
}

/** `schema` with the fields at `paths` described as encrypted strings. */
function describeFields(
  schema: JsonObject,
  paths: readonly (readonly string[])[],
): JsonObject {
  const out = structuredClone(schema);
  for (const path of paths) describeField(out, path, schema);
  return out;
}

/**
 * A schema that decrypts, then validates with `schema`, which describes the
 * plain data. It is a Standard Schema, so it goes wherever one is accepted,
 * such as @bunnery/common's `validate()`.
 *
 * With `fields`, the value is an object and only those fields are encrypted:
 *
 * ```ts
 * const Profile = encrypted(
 *   decryptor,
 *   z.object({ name: z.string(), card: z.string().min(12) }),
 *   { fields: { card: "card" } }, // the field, and its purpose
 * );
 * app.post("/profile", validate({ body: Profile }), (req) => req.body.card);
 * ```
 *
 * With `purpose`, the whole value is one encrypted string.
 *
 * A field that is absent or `null` is left to `schema`. One that does not
 * decrypt is a validation issue at its path, and `schema` is then not run.
 *
 * When `schema` refuses a decrypted value, the issue says where and not why:
 * libraries quote the value, and issues end up in logs. When another field was
 * refused too, `schema` is run once more, on the value as it was sent, to keep
 * the reasons that owe nothing to the encrypted fields. What it throws is replaced by an error without the
 * message.
 *
 * @throws {TypeError} for neither or both of `purpose` and `fields`, a path
 *   with an empty part or through `__proto__`, or a path inside another.
 */
export function encrypted<S extends StandardSchemaV1>(
  decryptor: Decryptor,
  schema: S,
  options: PurposeOptions,
): EncryptedSchema<
  Encrypted<StandardSchemaV1.InferInput<S>>,
  StandardSchemaV1.InferOutput<S>
>;
export function encrypted<
  S extends StandardSchemaV1,
  const F extends EncryptedFields,
>(
  decryptor: Decryptor,
  schema: S,
  options: {
    /** The encrypted fields, each with its purpose. */
    fields: F & KnownFields<StandardSchemaV1.InferInput<S>, F>;
  },
): EncryptedSchema<
  WithEncrypted<StandardSchemaV1.InferInput<S>, F>,
  StandardSchemaV1.InferOutput<S>
>;
export function encrypted(
  decryptor: Decryptor,
  schema: StandardSchemaV1,
  options: Partial<PurposeOptions> & { fields?: EncryptedFields },
): EncryptedSchema<unknown, unknown> {
  if ((options.purpose === undefined) === (options.fields === undefined))
    throw new TypeError("encrypted() takes either purpose or fields");
  const fields =
    options.fields === undefined
      ? undefined
      : Object.entries(options.fields).map(([field, purpose]) => {
          const path = field.split(".");
          if (path.some((key) => key === "" || key === "__proto__"))
            throw new TypeError(
              `"${field}" is not a field's name or a path such as "address.street"`,
            );
          return { path, purpose: checkPurpose({ purpose }) };
        });
  if (fields?.length === 0)
    throw new TypeError("encrypted() was given no fields");
  for (const { path } of fields ?? [])
    if (
      fields!.some(
        (other) =>
          other.path.length > path.length &&
          path.every((key, index) => key === other.path[index]),
      )
    )
      throw new TypeError(
        `"${path.join(".")}" is encrypted whole, so no field inside it can be`,
      );
  const purpose = fields ? "" : checkPurpose(options as PurposeOptions);

  const validate = async (
    value: unknown,
    given?: StandardSchemaV1.Options,
  ): Promise<StandardSchemaV1.Result<unknown>> => {
    const inner = schema["~standard"];
    if (fields === undefined) {
      const opened = await open(decryptor, value, purpose, undefined);
      if (opened.issue) return { issues: [opened.issue] };
      return validatePlain(inner, opened.value, undefined, [[]], given);
    }
    // Nothing was sent: the inner schema says whether that is allowed.
    if (value === undefined || value === null)
      return inner.validate(value, given);
    if (!isObject(value)) return { issues: [notAnObject([])] };
    const plain = copyOf(value);
    let decrypted = false;
    const issues = await Promise.all(
      fields.map(async ({ path, purpose: use }) => {
        const { parent, issue } = parentOf(plain, path);
        if (issue !== undefined) return [issue];
        const key = path.at(-1)!;
        if (parent === undefined || !Object.hasOwn(parent, key)) return [];
        if (parent[key] === undefined || parent[key] === null) return [];
        const opened = await open(decryptor, parent[key], use, path);
        if (opened.issue) return [opened.issue];
        parent[key] = opened.value;
        decrypted = true;
        return [];
      }),
    );
    const found = issues.flat();
    if (found.length > 0) return { issues: found };
    if (!decrypted) return inner.validate(value, given);
    const paths = fields.map(({ path }) => path);
    return validatePlain(inner, plain, value, paths, given);
  };

  const { jsonSchema: converter } = schema["~standard"] as Partial<
    StandardJSONSchemaV1["~standard"]
  >;
  return {
    "~standard": {
      version: 1,
      vendor: "bunnery",
      validate,
      ...(converter === undefined
        ? {}
        : {
            jsonSchema: {
              input: (target: StandardJSONSchemaV1.Options) =>
                fields === undefined
                  ? { ...ENCRYPTED_STRING }
                  : describeFields(
                      converter.input(target),
                      fields.map(({ path }) => path),
                    ),
              output: (target: StandardJSONSchemaV1.Options) =>
                converter.output(target),
            },
          }),
    },
  };
}
