/**
 * The OpenAPI `discriminator` of a tagged union: added to every body schema
 * the writer emits (requests and responses) and to every named component,
 * when the schema is a `oneOf` or `anyOf` whose members are all objects
 * carrying one required property, of the same name, whose schema is a
 * `const` string, with the values distinct. A `mapping` names the component
 * of each member written as a `$ref`; an inline member needs none, since the
 * tag's value is the member.
 *
 * It is additive: a schema gains the keyword and loses nothing, and a
 * schema that already has one is left as it is.
 */

/** A JSON Schema object, as the document holds it. */
type SchemaObject = Record<string, unknown>;

/** The prefix of a `$ref` to a named schema component. */
const COMPONENT_REF = "#/components/schemas/";

/** The operations' keys in a path item. */
const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

/** Whether `value` is a plain JSON object. */
function isObject(value: unknown): value is SchemaObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A tagged union's `discriminator` object. */
interface Discriminator {
  /** The tag's property name. */
  readonly propertyName: string;
  /** Each tag value to the component of a member written as a `$ref`. */
  readonly mapping?: Readonly<Record<string, string>>;
}

/**
 * The `discriminator` `schema` qualifies for, or `undefined`: see the
 * module's doc. `components` resolves a member, or a tag's schema, written
 * as a `$ref`.
 *
 * @internal
 */
export function discriminatorFor(
  schema: unknown,
  components: Readonly<Record<string, unknown>>,
): Discriminator | undefined {
  if (!isObject(schema) || schema.discriminator !== undefined) {
    return undefined;
  }
  const members = schema.oneOf ?? schema.anyOf;
  if (!Array.isArray(members) || members.length < 2) return undefined;

  const resolve = (value: unknown): unknown => {
    if (isObject(value) && typeof value.$ref === "string") {
      const ref = value.$ref;
      return ref.startsWith(COMPONENT_REF)
        ? components[ref.slice(COMPONENT_REF.length)]
        : undefined;
    }
    return value;
  };
  const objects: SchemaObject[] = [];
  for (const member of members) {
    const resolved = resolve(member);
    if (!isObject(resolved) || !isObject(resolved.properties)) {
      return undefined;
    }
    objects.push(resolved);
  }

  /** Member `object`'s tag value under `name`, or `undefined` when it is not a required `const` string. */
  const tagOf = (object: SchemaObject, name: string): string | undefined => {
    const required = object.required;
    if (!Array.isArray(required) || !required.includes(name)) return undefined;
    const property = resolve((object.properties as SchemaObject)[name]);
    return isObject(property) && typeof property.const === "string"
      ? property.const
      : undefined;
  };

  const first = objects[0]!;
  const candidates = Array.isArray(first.required)
    ? first.required.filter((name): name is string => typeof name === "string")
    : [];
  for (const name of candidates) {
    const values = objects.map((object) => tagOf(object, name));
    if (values.some((value) => value === undefined)) continue;
    if (new Set(values).size !== values.length) continue;
    const mapping: Record<string, string> = {};
    members.forEach((member: unknown, index) => {
      if (isObject(member) && typeof member.$ref === "string") {
        mapping[values[index]!] = member.$ref;
      }
    });
    return Object.keys(mapping).length === 0
      ? { propertyName: name }
      : { propertyName: name, mapping };
  }
  return undefined;
}

/** `schema` with its `discriminator` added when it qualifies, else `schema` itself. */
function withDiscriminator(
  schema: unknown,
  components: Readonly<Record<string, unknown>>,
): unknown {
  const discriminator = discriminatorFor(schema, components);
  return discriminator === undefined
    ? schema
    : { ...(schema as SchemaObject), discriminator };
}

/** Adds the `discriminator` to each media type's schema of a `content` map. */
function addToContent(
  content: unknown,
  components: Readonly<Record<string, unknown>>,
): void {
  if (!isObject(content)) return;
  for (const media of Object.values(content)) {
    if (isObject(media) && media.schema !== undefined) {
      media.schema = withDiscriminator(media.schema, components);
    }
  }
}

/**
 * Adds the `discriminator` of each tagged union to `document`'s request
 * and response bodies and named components, in place (a schema that gains
 * one is replaced by a copy, so a schema object shared elsewhere is not
 * changed).
 *
 * @internal
 */
export function addDiscriminators(document: object): void {
  const doc = document as SchemaObject;
  const components = isObject(doc.components) ? doc.components : undefined;
  const schemas: SchemaObject =
    components !== undefined && isObject(components.schemas)
      ? components.schemas
      : {};
  for (const name of Object.keys(schemas)) {
    schemas[name] = withDiscriminator(schemas[name], schemas);
  }
  if (!isObject(doc.paths)) return;
  for (const item of Object.values(doc.paths)) {
    if (!isObject(item)) continue;
    for (const method of METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      if (isObject(operation.requestBody)) {
        addToContent(operation.requestBody.content, schemas);
      }
      if (isObject(operation.responses)) {
        for (const response of Object.values(operation.responses)) {
          if (isObject(response)) addToContent(response.content, schemas);
        }
      }
    }
  }
}
