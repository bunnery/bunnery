/**
 * JSON Schema to TypeScript: the schemas of an
 * OpenAPI 3.1 document (JSON Schema 2020-12), and OpenAPI 3.0's `nullable`,
 * as {@link TsType}s.
 *
 * The documents' schemas are already the **wire** side (@bunnery/common converts
 * request and response schemas from the input side), so a schema
 * types what crosses as it is: no input/output choice is made here.
 *
 * - A `$ref` to `#/components/schemas/<name>` is that component's named type,
 *   which is what makes recursion work: a recursive schema refers to its own
 *   name. Any other local pointer is resolved and inlined; one that leads
 *   back into itself is `JsonValue`, with a warning.
 * - Keywords that change what a value may be and that TypeScript cannot say
 *   (`not`, `if`/`then`/`else`, `dependentSchemas`, `unevaluatedProperties`,
 *   `unevaluatedItems`, `$dynamicRef`, `$recursiveRef`) make their schema
 *   `JsonValue` (any JSON value), with a warning: never a type that is
 *   silently wrong.
 * - Validation keywords (lengths, ranges, `pattern`, `format`, `multipleOf`,
 *   `uniqueItems`, `contains`, `minProperties`, `dependentRequired`,
 *   a `propertyNames` other than a list of names, …) and annotations (`title`, `default`, `examples`,
 *   `readOnly`, `writeOnly`, …) do not change the type and are ignored;
 *   `description` and `deprecated` become JSDoc.
 */
import type { DocObject, DocValue } from "./json";
import type { TsMember, TsType } from "./print";
import {
  fitsJsonMember,
  intersection,
  isJsonValue,
  JSON_MEMBER,
  JSON_OBJECT,
  JSON_VALUE,
  keyword,
  union,
} from "./print";

/** Where component schemas live in an OpenAPI document. */
export const COMPONENT_PREFIX = "#/components/schemas/";

/** What converting a schema needs from the document around it. */
export interface SchemaContext {
  /** The whole document, for resolving `$ref` pointers. */
  readonly document: DocValue | undefined;
  /** The identifier a component is emitted under, by its name in `components.schemas`; `undefined` when there is none. */
  readonly componentType: (name: string) => string | undefined;
  /** Records a warning, at a place in the document. */
  readonly warn: (at: string, message: string) => void;
}

/** Keywords that change the type in a way TypeScript cannot express (nor the zod emitter check). */
export const INEXPRESSIBLE = [
  "not",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "unevaluatedProperties",
  "unevaluatedItems",
  "$dynamicRef",
  "$recursiveRef",
] as const;

/** How a media type's body crosses: decides the type the client sees, and what is checked. */
export type MediaKind =
  "json" | "events" | "text" | "multipart" | "form" | "binary";

/** The kind of a media type. */
export function mediaKind(mediaType: string): MediaKind {
  const type = mediaType.toLowerCase().split(";")[0].trim();
  if (
    type === "*/*" ||
    type === "application/json" ||
    /^application\/[\w.+-]+\+json$/.test(type)
  )
    return "json";
  if (type === "text/event-stream") return "events";
  if (type === "multipart/form-data") return "multipart";
  if (type === "application/x-www-form-urlencoded") return "form";
  if (type.startsWith("text/")) return "text";
  return "binary";
}

/** Whether `value` is a plain JSON object. */
export function isRecord(value: DocValue | undefined): value is DocObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The key names a `propertyNames` schema allows when it lists them: an
 * `enum` or `const` of strings (zod 4 writes `z.record(z.enum([...]), V)`
 * this way), directly or through one `$ref`. `undefined` for any other
 * `propertyNames` (a `pattern`, a `maxLength`, none): then any name may
 * appear.
 *
 * @param propertyNames The object schema's `propertyNames`.
 * @param document The document, for a `$ref`.
 */
export function enumeratedKeys(
  propertyNames: DocValue | undefined,
  document: DocValue | undefined,
): string[] | undefined {
  let names = propertyNames;
  if (isRecord(names) && typeof names.$ref === "string")
    names = resolvePointer(document, names.$ref);
  if (!isRecord(names)) return undefined;
  const list = Array.isArray(names.enum)
    ? names.enum
    : "const" in names
      ? [names.const]
      : undefined;
  if (
    list === undefined ||
    list.length === 0 ||
    !list.every((name): name is string => typeof name === "string")
  )
    return undefined;
  return [...new Set(list)];
}

/** Decodes one JSON Pointer segment (`~1` is `/`, `~0` is `~`). */
function decodeSegment(segment: string): string {
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

/**
 * Resolves a local `$ref` (`#/a/b`) in `document`; `undefined` when it does
 * not resolve. Percent-encoding is decoded, as JSON Pointer fragments are.
 */
export function resolvePointer(
  document: DocValue | undefined,
  ref: string,
): DocValue | undefined {
  if (!ref.startsWith("#")) return undefined;
  let pointer: string;
  try {
    pointer = decodeURIComponent(ref.slice(1));
  } catch {
    return undefined;
  }
  if (pointer === "") return document;
  if (!pointer.startsWith("/")) return undefined;
  let current: DocValue | undefined = document;
  for (const raw of pointer.slice(1).split("/")) {
    const key = decodeSegment(raw);
    if (Array.isArray(current)) {
      const index = Number(key);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
    } else if (isRecord(current) && Object.hasOwn(current, key)) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return current;
}

/** The component name a `$ref` names directly (`#/components/schemas/User`), else `undefined`. */
export function componentOf(ref: string): string | undefined {
  if (!ref.startsWith(COMPONENT_PREFIX)) return undefined;
  const rest = ref.slice(COMPONENT_PREFIX.length);
  if (rest === "" || rest.includes("/")) return undefined;
  try {
    return decodeSegment(decodeURIComponent(rest));
  } catch {
    return undefined;
  }
}

/** The type of a JSON value as a literal type: `"a"`, `1`, `[1, "a"]`, `{ a: 1 }`. */
export function valueType(value: DocValue | undefined): TsType {
  if (value === null) return keyword("null");
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return { kind: "literal", value };
  if (Array.isArray(value))
    return { kind: "tuple", elements: value.map(valueType) };
  if (isRecord(value)) {
    return {
      kind: "object",
      members: Object.entries(value).map(([name, child]) => ({
        name,
        optional: false,
        type: valueType(child),
      })),
    };
  }
  return JSON_VALUE;
}

/** A schema's `description` and `deprecated`, as JSDoc text; `undefined` when it has neither. */
export function schemaDoc(schema: DocValue | undefined): string | undefined {
  if (!isRecord(schema)) return undefined;
  const parts: string[] = [];
  if (typeof schema.description === "string" && schema.description.trim())
    parts.push(schema.description.trim());
  if (schema.deprecated === true) parts.push("@deprecated");
  return parts.length === 0 ? undefined : parts.join("\n\n");
}

/** One converter run: the context and the pointers being inlined (the recursion guard). */
interface Walk {
  /** The document and the callbacks. */
  readonly context: SchemaContext;
  /** The non-component pointers being resolved, outermost first. */
  readonly inlining: readonly string[];
}

/**
 * A schema's TypeScript type.
 *
 * @param schema The JSON Schema (an object, or `true`/`false`).
 * @param context The document and its callbacks.
 * @param at Where the schema sits, for warnings (`"GET /users/:id response 200"`).
 */
export function schemaToType(
  schema: DocValue | undefined,
  context: SchemaContext,
  at: string,
): TsType {
  return convert(schema, { context, inlining: [] }, at);
}

/** {@link schemaToType}, with the recursion guard. */
function convert(schema: DocValue | undefined, walk: Walk, at: string): TsType {
  if (schema === true || schema === undefined) return JSON_VALUE;
  if (schema === false) return keyword("never");
  if (!isRecord(schema)) {
    walk.context.warn(at, "not a JSON Schema; typed `JsonValue`");
    return JSON_VALUE;
  }

  // `not: {}` (or `not: true`) matches nothing: zod's `z.never()`.
  if (
    "not" in schema &&
    (schema.not === true ||
      (isRecord(schema.not) && Object.keys(schema.not).length === 0))
  ) {
    return keyword("never");
  }
  const inexpressible = INEXPRESSIBLE.filter((name) => name in schema);
  if (inexpressible.length > 0) {
    walk.context.warn(
      at,
      `${inexpressible.map((name) => `\`${name}\``).join(", ")} cannot be expressed in TypeScript; typed \`JsonValue\``,
    );
    return JSON_VALUE;
  }

  const parts: TsType[] = [];

  if (typeof schema.$ref === "string") {
    parts.push(convertRef(schema.$ref, walk, at));
  } else if ("$ref" in schema) {
    walk.context.warn(at, "`$ref` is not a string; typed `JsonValue`");
    return JSON_VALUE;
  }

  const base = convertBase(schema, walk, at);
  const composed =
    typeof schema.$ref === "string" ||
    Array.isArray(schema.allOf) ||
    Array.isArray(schema.oneOf) ||
    Array.isArray(schema.anyOf);
  // A bare `type: "object"` beside a `$ref` or a composition says only
  // "an object", which the composed members already say.
  if (base !== undefined && !(composed && isAnyObject(base))) parts.push(base);

  if (Array.isArray(schema.allOf)) {
    schema.allOf.forEach((member, index) => {
      parts.push(convert(member, walk, `${at} allOf[${index}]`));
    });
  }
  for (const name of ["oneOf", "anyOf"] as const) {
    const members = schema[name];
    if (Array.isArray(members)) {
      parts.push(
        union(
          members.map((member, index) =>
            convert(member, walk, `${at} ${name}[${index}]`),
          ),
        ),
      );
    }
  }

  let type = intersection(parts);
  if (schema.nullable === true) type = union([type, keyword("null")]);
  return type;
}

/** Whether `type` is `JsonObject`, what `{ type: "object" }` alone converts to. */
function isAnyObject(type: TsType): boolean {
  return type === JSON_OBJECT;
}

/**
 * Whether `type` names a component's type anywhere inside it: a `ref` with no
 * type arguments, the only kind {@link convertRef} makes (every other `ref`
 * here is `Record<…>`). Such a type, under a component's alias, may lead back
 * to that alias.
 */
function namesComponent(type: TsType): boolean {
  switch (type.kind) {
    case "ref":
      return type.args === undefined
        ? type !== JSON_VALUE && type !== JSON_OBJECT
        : type.args.some((arg) => namesComponent(arg));
    case "object":
      return (
        type.members.some((member) => namesComponent(member.type)) ||
        (type.index !== undefined && namesComponent(type.index))
      );
    case "array":
      return namesComponent(type.element);
    case "tuple":
      return (
        type.elements.some((element) => namesComponent(element)) ||
        (type.rest !== undefined && namesComponent(type.rest))
      );
    case "union":
    case "intersection":
      return type.members.some((member) => namesComponent(member));
    default:
      return false;
  }
}

/** A `$ref`: a component's name, or the pointed-at schema inlined. */
function convertRef(ref: string, walk: Walk, at: string): TsType {
  const component = componentOf(ref);
  if (component !== undefined) {
    const name = walk.context.componentType(component);
    if (name !== undefined) return { kind: "ref", name };
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" names no component; typed \`JsonValue\``,
    );
    return JSON_VALUE;
  }
  if (!ref.startsWith("#")) {
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" points outside the document; typed \`JsonValue\``,
    );
    return JSON_VALUE;
  }
  if (walk.inlining.includes(ref)) {
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" is recursive and not a component, so it has no name to recurse through; typed \`JsonValue\``,
    );
    return JSON_VALUE;
  }
  const target = resolvePointer(walk.context.document, ref);
  if (target === undefined) {
    walk.context.warn(
      at,
      `\`$ref\` "${ref}" does not resolve; typed \`JsonValue\``,
    );
    return JSON_VALUE;
  }
  return convert(
    target,
    { context: walk.context, inlining: [...walk.inlining, ref] },
    `${at} → ${ref}`,
  );
}

/** The type the schema's own keywords give (`type`, `enum`, `const`, properties, items); `undefined` when they say nothing. */
function convertBase(
  schema: DocObject,
  walk: Walk,
  at: string,
): TsType | undefined {
  if ("const" in schema) return valueType(schema.const);
  if (Array.isArray(schema.enum)) return union(schema.enum.map(valueType));

  const declared = schema.type;
  const types: string[] =
    typeof declared === "string"
      ? [declared]
      : Array.isArray(declared)
        ? declared.filter((item): item is string => typeof item === "string")
        : [];

  if (types.length === 0) {
    if (
      "properties" in schema ||
      "additionalProperties" in schema ||
      "patternProperties" in schema ||
      "required" in schema
    )
      return convertObject(schema, walk, at);
    if ("items" in schema || "prefixItems" in schema)
      return convertArray(schema, walk, at);
    return undefined;
  }

  return union(
    types.map((name): TsType => {
      switch (name) {
        case "string":
          return keyword("string");
        case "number":
        case "integer":
          return keyword("number");
        case "boolean":
          return keyword("boolean");
        case "null":
          return keyword("null");
        case "object":
          return convertObject(schema, walk, at);
        case "array":
          return convertArray(schema, walk, at);
        default:
          walk.context.warn(
            at,
            `unknown \`type\` "${name}"; that member typed \`JsonValue\``,
          );
          return JSON_VALUE;
      }
    }),
  );
}

/** A `patternProperties` key as a regular expression; `undefined` when it does not compile (it then matches no name). */
function patternOf(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern);
  } catch {
    return undefined;
  }
}

/** An object schema: its properties, and an index signature for `additionalProperties`/`patternProperties`. */
function convertObject(schema: DocObject, walk: Walk, at: string): TsType {
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  const members: TsMember[] = [];
  const properties = isRecord(schema.properties) ? schema.properties : {};
  for (const [name, child] of Object.entries(properties)) {
    const doc = schemaDoc(child);
    members.push({
      name,
      optional: !required.has(name),
      type: convert(child, walk, `${at}.${name}`),
      ...(doc === undefined ? {} : { doc }),
    });
  }
  const additional = schema.additionalProperties;
  // Converted once each: every key outside `properties` is checked by them.
  const additionalType =
    additional === undefined || additional === true
      ? JSON_VALUE
      : additional === false
        ? keyword("never")
        : convert(additional, walk, `${at} additionalProperties`);
  const patterns: {
    readonly pattern: RegExp | undefined;
    readonly type: TsType;
  }[] = isRecord(schema.patternProperties)
    ? Object.entries(schema.patternProperties).map(([pattern, child]) => ({
        pattern: patternOf(pattern),
        type: convert(child, walk, `${at} patternProperties[${pattern}]`),
      }))
    : [];
  /**
   * A key outside `properties` (JSON Schema's rule): every
   * `patternProperties` its name matches applies, and `additionalProperties`
   * only when none does (#780: a required key took any value).
   */
  const keyType = (name: string): TsType => {
    const matched = patterns.filter(
      (entry) => entry.pattern?.test(name) === true,
    );
    return matched.length > 0
      ? intersection(matched.map((entry) => entry.type))
      : additionalType;
  };
  for (const name of required) {
    if (!Object.hasOwn(properties, name))
      members.push({ name, optional: false, type: keyType(name) });
  }

  // `propertyNames` listing the names (zod's record over an enum): exactly
  // those keys, each typed as above, and no index signature.
  const named = enumeratedKeys(schema.propertyNames, walk.context.document);
  if (named !== undefined) {
    for (const name of named) {
      if (!Object.hasOwn(properties, name) && !required.has(name))
        members.push({ name, optional: true, type: keyType(name) });
    }
    return members.length > 0
      ? { kind: "object", members }
      : {
          kind: "ref",
          name: "Record",
          args: [keyword("string"), keyword("never")],
        };
  }

  const extra: TsType[] = [];
  if (additional !== undefined && additional !== false) {
    extra.push(additionalType);
  }
  for (const entry of patterns) extra.push(entry.type);

  if (extra.length === 0) {
    if (members.length > 0) return { kind: "object", members };
    // `{ type: "object" }` alone: any object. Closed and empty: no keys.
    return additional === false
      ? {
          kind: "ref",
          name: "Record",
          args: [keyword("string"), keyword("never")],
        }
      : JSON_OBJECT;
  }
  const values = union(extra);
  // `Record<string, …>`, unless its values name a component: a component's
  // alias may then refer to itself through it, which TypeScript rejects as
  // circular (TS2456, #902), where an index signature is allowed.
  if (members.length === 0)
    return isJsonValue(values)
      ? JSON_OBJECT
      : namesComponent(values)
        ? { kind: "object", members: [], index: values }
        : { kind: "ref", name: "Record", args: [keyword("string"), values] };
  // Every named property must fit the index signature, so the signature
  // admits their types too (and `undefined` for an optional one). Where any
  // other member may be any JSON value, that is `JsonMember`, beside the
  // named members' types it does not already admit.
  if (
    values === JSON_VALUE ||
    (values.kind === "union" && values.members.includes(JSON_VALUE))
  ) {
    const others = [
      ...(values.kind === "union" ? values.members : []),
      ...members.map((member) => member.type),
    ].filter((type) => !fitsJsonMember(type));
    return {
      kind: "object",
      members,
      index: union([JSON_MEMBER, keyword("undefined"), ...others]),
    };
  }
  const index = union([
    values,
    ...members.map((member) => member.type),
    ...(members.some((member) => member.optional)
      ? [keyword("undefined")]
      : []),
  ]);
  return { kind: "object", members, index };
}

/** An array schema: `T[]`, or a tuple from `prefixItems` (or 3.0's array-form `items`). */
function convertArray(schema: DocObject, walk: Walk, at: string): TsType {
  const prefix = Array.isArray(schema.prefixItems)
    ? schema.prefixItems
    : Array.isArray(schema.items)
      ? schema.items
      : undefined;
  const items = Array.isArray(schema.items)
    ? schema.additionalItems
    : schema.items;
  if (prefix !== undefined) {
    const elements = prefix.map((item, index) =>
      convert(item, walk, `${at}[${index}]`),
    );
    if (items === false) return { kind: "tuple", elements };
    return {
      kind: "tuple",
      elements,
      rest: convert(items, walk, `${at}[]`),
    };
  }
  return { kind: "array", element: convert(items, walk, `${at}[]`) };
}
