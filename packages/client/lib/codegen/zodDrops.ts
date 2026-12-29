/**
 * What a server's zod schemas hold that their JSON Schema cannot, for
 * the warnings `bun-client generate --module` copies into the
 * generated file: a refinement (`.refine()`, `.superRefine()`, a `.check()`
 * function) is dropped from the document silently, and a `z.date()`, a
 * `z.custom()` or a transform on the documented side becomes `{}`. A client
 * typed or checked from the document (`--zod`) is then weaker than the
 * server, and nothing in the document says so; only the zod objects do.
 *
 * **Structural.** It reads zod 4's own description of a schema
 * (`schema._zod.def`: its `type`, its `checks`, its children) and imports
 * nothing of zod, so the codegen entry stays free of it.
 *
 * Only the document's side of a schema is walked: a `pipe` (what
 * `.transform()` and `z.preprocess()` build) by its input for a request or a
 * response documented from the input (@bunnery/common's default), by its output
 * under `responseOutput: "parsed"`.
 */
import type { CodegenWarning } from "./openapi";

/** Which side of a schema the document describes. */
export type DocumentedSide = "input" | "output";

/** What JSON Schema cannot carry, by kind. */
export type ZodDrop = "refinement" | "date" | "custom" | "transform";

/** One drop: what, and where in the value (`""` for the value itself). */
export interface ZodDropAt {
  /** What is dropped. */
  readonly kind: ZodDrop;
  /** Where: dotted keys, `[]` for an array's items, `[n]` a tuple's, `*` a record's values. */
  readonly path: string;
}

/** `value` when it is an object or a function (a zod schema may be either); else `undefined`. */
function readObject(value: unknown): object | undefined {
  return (typeof value === "object" || typeof value === "function") &&
    value !== null
    ? value
    : undefined;
}

/** `value` when it is a string; else `undefined`. */
function readText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The objects of `value` when it is an array (anything else in it skipped); else `[]`. */
function readObjects(value: unknown): object[] {
  if (!Array.isArray(value)) return [];
  const out: object[] = [];
  for (const item of value) {
    const read = readObject(item);
    if (read !== undefined) out.push(read);
  }
  return out;
}

/** The member `key` of `holder` (its own, a getter's, or an inherited one), as an object. */
function child(holder: object, key: string): object | undefined {
  return readObject(Reflect.get(holder, key));
}

/** The member `key` of `holder`, as a string. */
function text(holder: object, key: string): string | undefined {
  return readText(Reflect.get(holder, key));
}

/** What a lazy schema's getter returns, when `value` is a function. */
function readLazy(value: unknown): object | undefined {
  return typeof value === "function"
    ? readObject(Reflect.apply(value, undefined, []))
    : undefined;
}

/** A zod 4 schema's description, as far as the walk reads it. */
interface ZodDef {
  /** The schema's kind: `"object"`, `"pipe"`, `"date"`, … */
  readonly type: string;
  /** How many of its checks are refinements: their own `def.check` is `"custom"`. */
  readonly refinements: number;
  /** The description itself, whose children are read by kind. */
  readonly def: object;
}

/** A zod 4 schema's `_zod.def`; `undefined` for anything else. */
function readDef(value: object | undefined): ZodDef | undefined {
  if (value === undefined) return undefined;
  const props = child(value, "~standard");
  const internals = child(value, "_zod");
  const def = internals === undefined ? undefined : child(internals, "def");
  if (
    props === undefined ||
    text(props, "vendor") !== "zod" ||
    def === undefined
  )
    return undefined;
  const refinements = readObjects(Reflect.get(def, "checks")).filter(
    (check) => {
      const own = child(check, "_zod");
      const ownDef = own === undefined ? undefined : child(own, "def");
      return ownDef !== undefined && text(ownDef, "check") === "custom";
    },
  ).length;
  return { type: text(def, "type") ?? "", refinements, def };
}

/** The kinds of schema JSON Schema has nothing for (zod's `unrepresentable`), as drops. */
const KINDS: Readonly<Record<string, ZodDrop>> = {
  date: "date",
  custom: "custom",
  transform: "transform",
};

/** Children reached through `innerType` (wrappers that do not move the path). */
const WRAPPERS = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "nonoptional",
  "readonly",
  "catch",
  "success",
  "promise",
]);

/**
 * The drops in one zod schema, each node once per call (`seen`, shared by a
 * caller that wants each node reported once across schemas).
 *
 * @param schema The schema; anything that is not a zod 4 schema has none.
 * @param side   The side the document describes.
 * @param seen   Nodes already walked; their drops are not reported again.
 */
export function zodDrops(
  schema: object | undefined,
  side: DocumentedSide,
  seen: WeakSet<object> = new WeakSet(),
): ZodDropAt[] {
  const found: ZodDropAt[] = [];
  const walk = (
    value: object | undefined,
    path: string,
    depth: number,
  ): void => {
    const read = readDef(value);
    if (value === undefined || read === undefined || depth > 64) return;
    if (seen.has(value)) return;
    seen.add(value);
    if (read.refinements > 0) found.push({ kind: "refinement", path });
    const kind = read.type;
    const def = read.def;
    if (Object.hasOwn(KINDS, kind)) {
      found.push({ kind: KINDS[kind], path });
      return;
    }
    const at = (segment: string): string =>
      path === "" ? segment.replace(/^\./, "") : `${path}${segment}`;
    const next = depth + 1;
    const shape = kind === "object" ? child(def, "shape") : undefined;
    if (WRAPPERS.has(kind)) walk(child(def, "innerType"), path, next);
    else if (shape !== undefined) {
      for (const name of Object.keys(shape))
        walk(child(shape, name), at(`.${name}`), next);
      walk(child(def, "catchall"), at(".*"), next);
    } else if (kind === "array" || kind === "set")
      walk(child(def, "element") ?? child(def, "valueType"), at("[]"), next);
    else if (kind === "record" || kind === "map")
      walk(child(def, "valueType"), at(".*"), next);
    else if (kind === "tuple") {
      readObjects(Reflect.get(def, "items")).forEach((item, index) =>
        walk(item, at(`[${index}]`), next),
      );
      walk(child(def, "rest"), at("[]"), next);
    } else if (kind === "union") {
      for (const option of readObjects(Reflect.get(def, "options")))
        walk(option, path, next);
    } else if (kind === "intersection") {
      walk(child(def, "left"), path, next);
      walk(child(def, "right"), path, next);
    } else if (kind === "pipe") {
      walk(child(def, side === "input" ? "in" : "out"), path, next);
    } else if (kind === "lazy") {
      walk(readLazy(Reflect.get(def, "getter")), path, next);
    }
  };
  walk(schema, "", 0);
  return found;
}

/** What each kind of drop is, and does to the generated file, for its warning. */
const CONSEQUENCE: Readonly<Record<ZodDrop, string>> = {
  refinement:
    "a refinement (`.refine()`, `.superRefine()`) is not in the document, so a schema generated from it (`--zod`) does not run it",
  date: "`z.date()` has no JSON Schema, so it is typed `JsonValue` and not checked (declare the wire type, `z.iso.datetime()`)",
  custom:
    "`z.custom()` has no JSON Schema, so it is typed `JsonValue` and not checked",
  transform:
    "a transform on the documented side has no JSON Schema, so it is typed `JsonValue` and not checked",
};

/**
 * One route part's drops as warnings, one per kind, naming every path (the
 * root as "the value itself").
 *
 * @param at    Where, as a generator warning names it (`"GET /users/:id body"`).
 * @param drops The part's drops.
 */
export function dropWarnings(
  at: string,
  drops: readonly ZodDropAt[],
): CodegenWarning[] {
  const byKind = new Map<ZodDrop, string[]>();
  for (const drop of drops) {
    const paths = byKind.get(drop.kind) ?? [];
    const path = drop.path === "" ? "the value itself" : `\`${drop.path}\``;
    if (!paths.includes(path)) paths.push(path);
    byKind.set(drop.kind, paths);
  }
  return [...byKind].map(([kind, paths]) => ({
    at,
    message: `at ${paths.join(", ")}: ${CONSEQUENCE[kind]}`,
  }));
}

/** One route of @bunnery/common's `listRoutes`, as read here. */
export interface ListedRouteLike {
  /** `"GET /users/:id"`. */
  readonly key: string;
  /** Its described contract: its `transport` and its rows (`entries`), read here. */
  readonly contract?: object;
  /** `"parsed"`: responses are documented from their output side. */
  readonly responseOutput?: string;
}

/** A label's value as `String()` reads it: a string, a number or a boolean as it is; anything else as `undefined`. */
function readLabel(value: unknown): string | number | boolean | undefined {
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : undefined;
}

/** The request parts a client sends; cookies and the rest are not the client's. */
const CLIENT_PARTS = new Set(["params", "query", "headers", "body"]);

/**
 * The drops of every documented route, as warnings: each zod node reported
 * once, at the first route part (in `listRoutes`' order) it is met in.
 *
 * @param routes     @bunnery/common's `listRoutes(router)`.
 * @param documented The route keys the document holds (its
 *   `x-bun-route-key`s); a route not among them is skipped.
 */
export function routeDropWarnings(
  routes: readonly ListedRouteLike[],
  documented: ReadonlySet<string>,
): CodegenWarning[] {
  const warnings: CodegenWarning[] = [];
  const seen = new WeakSet<object>();
  const visit = (at: string, row: object, side: DocumentedSide): void => {
    const schema = child(row, "schema");
    // A `chunks()` declaration holds its line's schema.
    const target =
      readDef(schema) === undefined && schema !== undefined
        ? child(schema, "chunk")
        : schema;
    warnings.push(...dropWarnings(at, zodDrops(target, side, seen)));
  };
  /** A row's member as written: a string, a number (a status) or nothing. */
  const label = (row: object, key: string): string =>
    String(readLabel(Reflect.get(row, key)));
  for (const route of routes) {
    const contract = route.contract;
    if (
      !documented.has(route.key) ||
      contract === undefined ||
      text(contract, "transport") !== "http"
    )
      continue;
    const rows = readObjects(Reflect.get(contract, "entries"));
    const output = route.responseOutput === "parsed" ? "output" : "input";
    for (const row of rows) {
      const part = text(row, "part") ?? "";
      const side = text(row, "side");
      if (side === "inbound") {
        if (CLIENT_PARTS.has(part)) visit(`${route.key} ${part}`, row, "input");
        continue;
      }
      if (side !== "outbound") continue;
      const at = `${route.key} response ${label(row, "key")}${part === "body" ? "" : ` ${part}`}`;
      if (part === "body" || part === "headers") visit(at, row, output);
      for (const event of readObjects(Reflect.get(row, "nested")))
        visit(
          `${at} event "${label(event, "key")}" ${label(event, "part")}`,
          event,
          output,
        );
    }
  }
  return warnings;
}
