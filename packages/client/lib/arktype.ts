/**
 * `@bunnery/client/arktype`: the glue between arktype schemas and
 * the client's built-in validation. The module `bun-client generate
 * --arktype` writes calls {@link schemasFromArktype}; so may a hand-written
 * module of the server's own arktype schemas.
 *
 * arktype is an **optional peer** (`^2.2.10 || ^3`), and this entry imports none
 * of it, not even its types: a schema is checked as a Standard Schema whose
 * vendor is arktype, which both majors' `Type`s are, and so are the
 * validators `@ark/aot` precompiles them into. Nothing in the `.` entry
 * imports this one, so a bundle with validation off carries neither.
 */
import type { StandardSchemaV1 } from "@bunnery/contract";
import type { SchemaSource } from "./types";

/** The request parts a route's schemas may name. */
const PARTS = ["params", "query", "headers", "body", "files"] as const;

/** Whether `value` is an arktype schema: a Standard Schema whose vendor is arktype. */
function isArktypeSchema(value: unknown): boolean {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  )
    return false;
  const props = (value as { "~standard"?: { vendor?: unknown } })["~standard"];
  return (
    typeof props === "object" &&
    props !== null &&
    props.vendor === "arktype" &&
    typeof (props as { validate?: unknown }).validate === "function"
  );
}

/**
 * Types and checks a route-keyed map of arktype schemas as the client's
 * built-in schemas: export its result as `schemas` from a module, and give
 * the client that module (`schemas: () => import("./api.arktype.gen")`).
 *
 * ```ts
 * export const schemas = schemasFromArktype<Routes>({
 *   "GET /users/:id": {
 *     params: type({ id: "string" }),
 *     responses: { 200: User, 404: Problem },
 *   },
 * });
 * ```
 *
 * @typeParam R The route map: a key it does not have is a compile error.
 * @param schemas Per route key, each request part's schema, the response
 *   bodies' by status (`null`: no body), the response headers' by status,
 *   and an event stream's `events` by name (`null`: an event with no data).
 * @returns The same object, typed for `SchemaSource<R>`'s `schemas`.
 * @throws TypeError when a key is not a route key (`"VERB /path"`) or a
 *   value is not an arktype schema, naming where.
 */
export function schemasFromArktype<R>(schemas: {
  readonly [K in keyof R]?: {
    /** The path parameters, as a call gives them. */
    readonly params?: StandardSchemaV1;
    /** The query object, before it is serialised. */
    readonly query?: StandardSchemaV1;
    /** The request headers, by lower-case name. */
    readonly headers?: StandardSchemaV1;
    /** The request body (JSON, or a form's fields), before it is serialised. */
    readonly body?: StandardSchemaV1;
    /** A multipart body's files, by field (each a `File`, or a list of them). */
    readonly files?: StandardSchemaV1;
    /** Response bodies by status (an NDJSON stream's: one line); `null`: no body. */
    readonly responses?: {
      readonly [status: number]: StandardSchemaV1 | null;
    };
    /** Response bodies by status and media type, for a status with bodies of several kinds; `null`: that media type has no body. */
    readonly responseMedia?: {
      readonly [status: number]: {
        readonly [mediaType: string]: StandardSchemaV1 | null;
      };
    };
    /** Response headers by status: an object of them, by lower-case name, each a string. */
    readonly responseHeaders?: { readonly [status: number]: StandardSchemaV1 };
    /** An event stream's events: each event's data by name; `null`: it carries none. */
    readonly events?: { readonly [name: string]: StandardSchemaV1 | null };
  };
}): SchemaSource<R>["schemas"] {
  for (const [key, route] of Object.entries(
    schemas as Readonly<Record<string, Record<string, unknown> | undefined>>,
  )) {
    if (!/^[A-Z]+ \//.test(key))
      throw new TypeError(
        `schemasFromArktype(): "${key}" is not a route key ("VERB /path")`,
      );
    if (route === undefined) continue;
    for (const part of PARTS) {
      if (route[part] !== undefined && !isArktypeSchema(route[part]))
        throw new TypeError(
          `schemasFromArktype(): ${key} ${part} is not an arktype schema`,
        );
    }
    const responses = (route.responses ?? {}) as Record<string, unknown>;
    for (const [status, schema] of Object.entries(responses)) {
      if (schema !== null && !isArktypeSchema(schema))
        throw new TypeError(
          `schemasFromArktype(): ${key} response ${status} is not an arktype schema (or null)`,
        );
    }
    const media = (route.responseMedia ?? {}) as Record<string, unknown>;
    for (const [status, byType] of Object.entries(media)) {
      if (typeof byType !== "object" || byType === null)
        throw new TypeError(
          `schemasFromArktype(): ${key} response ${status} media is not an object of schemas by media type`,
        );
      for (const [type, schema] of Object.entries(byType)) {
        if (schema !== null && !isArktypeSchema(schema))
          throw new TypeError(
            `schemasFromArktype(): ${key} response ${status} "${type}" is not an arktype schema (or null)`,
          );
      }
    }
    const headers = (route.responseHeaders ?? {}) as Record<string, unknown>;
    for (const [status, schema] of Object.entries(headers)) {
      if (!isArktypeSchema(schema))
        throw new TypeError(
          `schemasFromArktype(): ${key} response ${status} headers is not an arktype schema`,
        );
    }
    const events = (route.events ?? {}) as Record<string, unknown>;
    for (const [name, schema] of Object.entries(events)) {
      if (schema !== null && !isArktypeSchema(schema))
        throw new TypeError(
          `schemasFromArktype(): ${key} event "${name}" is not an arktype schema (or null)`,
        );
    }
  }
  return schemas;
}
