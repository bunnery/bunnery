/**
 * Reading a contract back: the rows an OpenAPI or AsyncAPI generator, a
 * route model or a typed client walks, and the merge of
 * layered contracts.
 */
import type { ContractLogger, ContractLoggerLike } from "./logger";
import type {
  AnyContract,
  Contract,
  ContractDef,
  ContractEncoding,
  ContractKind,
  ContractMeta,
  ContractWire,
  PartDecl,
  PartsDecl,
  Schema,
  Side,
  SideSpec,
  TransportSpec,
  VariantsDecl,
} from "./model";
import { resolveContractLogger } from "./logger";
import { variantsOf } from "./model";
import {
  isDocumented,
  isImplicit,
  jsonSchemaOf,
  kindOf,
  nestedOf,
} from "./schemas";
import {
  checkContractDef,
  isSchema,
  makeContract,
  readKeyed,
  readParts,
  readShape,
  SIDES,
} from "./transport";

/** One schema in a contract, located. */
export interface ContractEntry {
  /** The side it belongs to. */
  side: Side;
  /** The transport's key field (`"status"`, `"type"`), on a keyed side. */
  keyName?: string;
  /** The key (`"200"`, `"chat.post"`), on a keyed side, always as a string. */
  key?: string;
  /**
   * The variant the row belongs to, on a key declared as several whole
   * variants (HTTP's `variants()`): the rows of one
   * variant share its key and part names with the other variants', so a
   * generator that ignores this field sees two `application/json` rows for
   * one status. Absent on a key with no variants.
   */
  variant?: string;
  /** The part. */
  part: string;
  /** The declared media type, on a media-typed part. */
  mediaType?: string;
  /** What kind of value the row is; `"value"` unless a response helper said otherwise. */
  kind: ContractKind;
  /** How the part travels on the wire, from the transport's declaration. */
  encoding: ContractEncoding;
  /** The layer the row came from, after `mergeContracts`; absent on an unmerged contract. */
  origin?: string;
  /** The schema, or `null` for a part declared absent (a 204's body). */
  schema: Schema | null;
  /** The schema's vendor (`"zod"`); `"bun-common/documented"` for `documented()`. */
  vendor?: string;
  /**
   * `true` on a row the framework declared rather than the app: a
   * validator's own failure status under `onFailure: "respond"`.
   * Absent otherwise.
   */
  implicit?: true;
  /**
   * The rows a body of kind `"sse"` expands into: one per
   * declared event and part, keyed by `event` (`keyName: "event"`, `key` the
   * event's name, parts `data` and `id`), exactly as an SSE writer's
   * contract describes them. Absent on every other row.
   */
  nested?: ContractEntry[];
}

/**
 * A contract flattened for generators: what the transport is, which sides
 * and keys it declares (even a key with no parts, `202: {}`, so "nothing
 * declared" and "declared empty" differ), and one row per
 * `(side, key, variant, part, mediaType)`: `describeContract`'s return type.
 */
export interface ContractDescription {
  /** The transport's name. */
  transport: string;
  /** What the wire does to values, for client types to apply. */
  wire: ContractWire;
  /** The contract's documentation metadata. */
  meta: ContractMeta;
  /** The sides the contract declares; a side it leaves out is absent here. */
  sides: {
    /** The inbound side, when declared. */
    inbound?: {
      /** Always `true`: the side is declared, perhaps empty. */
      declared: true;
      /** The declared keys in canonical order, on a keyed side. */
      keys?: string[];
    };
    /** The outbound side, when declared. */
    outbound?: {
      /** Always `true`: the side is declared, perhaps empty. */
      declared: true;
      /** The declared keys in canonical order, on a keyed side. */
      keys?: string[];
      /**
       * Each key declared as variants (HTTP's `variants()`),
       * by key; absent when none is. A `when` is a function and is never
       * described: `conditional` and `descriptions` are what documents get.
       */
      variants?: Record<
        string,
        {
          /** The variants' names, in declaration order. */
          names: string[];
          /** The names of the variants that apply only to some requests (they have a `when`). */
          conditional: string[];
          /**
           * The discriminant, when the key has one: the part and the name in
           * it, and each selectable variant's value (an exact string, `true`
           * for any value, `null` for absence; by default each name).
           */
          by?: {
            /** `"headers"` or `"cookies"`. */
            part: string;
            /** The header (lower-case) or cookie name. */
            name: string;
            /** Variant name to the value that selects it. */
            values: Record<string, string | true | null>;
          };
          /** Variant name to the description its author gave (`description`); only those that have one. */
          descriptions: Record<string, string>;
        }
      >;
    };
  };
  /**
   * The rows. Treat them as unordered; they are emitted in a canonical order:
   * inbound then outbound; numeric keys ascending, then
   * other keys in code-unit order; parts as the transport lists them; media
   * types in code-unit order.
   */
  entries: ContractEntry[];
}

/** Where `mergeContracts` keeps each part's origin, by {@link unitId}. */
const ORIGINS: unique symbol = Symbol.for("bun-validate.origins");

/** A canonical integer key (`"200"`), sorted numerically. */
const INTEGER_KEY = /^(?:0|[1-9]\d*)$/;

/** Code-unit order, so the order never depends on a locale. */
const byCodeUnit = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** Keys in canonical order: integers ascending, then the rest in code-unit order. */
function canonicalKeys(keys: readonly string[]): string[] {
  const numeric = keys.filter((k) => INTEGER_KEY.test(k));
  const other = keys.filter((k) => !INTEGER_KEY.test(k));
  return [
    ...numeric.sort((a, b) => Number(a) - Number(b)),
    ...other.sort(byCodeUnit),
  ];
}

/** The identity of one merge unit: a side, a key and a part. */
function unitId(side: Side, key: string | undefined, part: string): string {
  return `${side}\u0000${key ?? ""}\u0000${part}`;
}

/**
 * A side's declarations in `contract`, as `[key, parts]` pairs (`key`
 * absent on an unkeyed side); none when the side is not declared.
 */
function variants(
  contract: AnyContract,
  spec: SideSpec,
  side: Side,
): [string | undefined, PartsDecl][] {
  const where = `${contract.transport.name} ${side}`;
  if (spec.key === undefined) {
    const shape = readShape(where, spec, Reflect.get(contract.def, side));
    return shape === undefined ? [] : [[undefined, shape]];
  }
  return Object.entries(
    readKeyed(where, spec, Reflect.get(contract.def, side)) ?? {},
  );
}

/**
 * Where each merged part came from, as `mergeContracts` recorded it under
 * {@link ORIGINS} (a `Map` of unit id to origin, perhaps from another copy
 * of this package): a lookup, which answers `undefined` for an unmerged
 * contract.
 */
function readOrigins(stored: unknown): (id: string) => string | undefined {
  if (!(stored instanceof Map)) return () => undefined;
  return (id) => readOrigin(stored.get(id));
}

/** One recorded origin, when it is a string. */
function readOrigin(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A row's located fields, before its schema. */
type RowBase = Omit<ContractEntry, "kind" | "schema" | "vendor">;

/** The row of one schema: its kind, vendor and implicit flag, and an `sse()` body's events as nested rows. */
function schemaRow(base: RowBase, schema: Schema): ContractEntry {
  const nested = nestedOf(schema);
  return {
    ...base,
    kind: kindOf(schema),
    schema,
    vendor: schema["~standard"].vendor,
    ...(isImplicit(schema) ? { implicit: true as const } : {}),
    ...(nested === undefined
      ? {}
      : { nested: describeContract(nested).entries }),
  };
}

/** Appends the rows of one key's (or one variant's) parts, in the transport's part order. */
function partRows(
  entries: ContractEntry[],
  spec: SideSpec,
  side: Side,
  key: string | undefined,
  variant: string | undefined,
  parts: PartsDecl,
  originOf: (id: string) => string | undefined,
): void {
  for (const part of spec.parts) {
    const decl = parts[part];
    if (decl === undefined) continue;
    const origin = originOf(unitId(side, key, part));
    const base = {
      side,
      ...(spec.key === undefined ? {} : { keyName: spec.key, key }),
      ...(variant === undefined ? {} : { variant }),
      part,
      encoding: spec.encodings?.[part] ?? "body",
      ...(origin === undefined ? {} : { origin }),
    };
    if (decl === null) {
      entries.push({ ...base, kind: "value", schema: null });
    } else if (isSchema(decl)) {
      entries.push(schemaRow(base, decl));
    } else {
      for (const mediaType of Object.keys(decl).sort(byCodeUnit)) {
        const schema = decl[mediaType];
        entries.push(
          schema === null
            ? { ...base, mediaType, kind: "value", schema: null }
            : schemaRow({ ...base, mediaType }, schema),
        );
      }
    }
  }
}

/** The table `sides.outbound.variants` holds for one key. */
function variantsTable(
  declared: VariantsDecl,
): NonNullable<
  NonNullable<ContractDescription["sides"]["outbound"]>["variants"]
>[string] {
  const descriptions: Record<string, string> = {};
  for (const v of declared.variants) {
    if (v.description !== undefined) descriptions[v.name] = v.description;
  }
  const by = declared.by;
  return {
    names: declared.variants.map((v) => v.name),
    conditional: declared.variants
      .filter((v) => v.conditional)
      .map((v) => v.name),
    ...(by === undefined
      ? {}
      : { by: { part: by.part, name: by.name, values: { ...by.values } } }),
    descriptions,
  };
}

/**
 * Flattens a contract into its declared sides and keys, and one row per
 * `(side, key, variant, part, mediaType)` (`variant` only on a key declared
 * as variants, whose table is also in `sides.outbound.variants`) with its kind, wire encoding, origin, schema
 * and vendor. A generator reads only this; the core never converts a schema
 * to JSON Schema (`~standard.jsonSchema` is the schema's own).
 *
 * @param contract Any contract (a merged one gives each row its origin).
 */
export function describeContract(contract: AnyContract): ContractDescription {
  const originOf = readOrigins(
    ORIGINS in contract ? contract[ORIGINS] : undefined,
  );
  const sides: ContractDescription["sides"] = {};
  const entries: ContractEntry[] = [];
  for (const side of SIDES) {
    const spec = contract.transport[side];
    if (spec === undefined || Reflect.get(contract.def, side) === undefined) {
      continue;
    }
    const found = variants(contract, spec, side);
    const byKey = new Map(found);
    let keys: (string | undefined)[];
    if (spec.key === undefined) {
      keys = [undefined];
      sides[side] = { declared: true };
    } else {
      const named = canonicalKeys(
        found.flatMap(([k]) => (k === undefined ? [] : [k])),
      );
      keys = named;
      sides[side] = { declared: true, keys: named };
    }
    for (const key of keys) {
      const parts = byKey.get(key) ?? {};
      const declared = variantsOf(parts);
      if (declared === undefined) {
        partRows(entries, spec, side, key, undefined, parts, originOf);
        continue;
      }
      // One row per (variant, part, mediaType), flat (plan Q-H21).
      for (const variant of declared.variants) {
        partRows(
          entries,
          spec,
          side,
          key,
          variant.name,
          readParts(
            `${contract.transport.name} ${side} variant ${JSON.stringify(variant.name)}`,
            spec,
            variant.parts,
          ),
          originOf,
        );
      }
      if (side === "outbound" && key !== undefined) {
        const outbound = sides.outbound!;
        (outbound.variants ??= {})[key] = variantsTable(declared);
      }
    }
  }
  return {
    transport: contract.transport.name,
    wire: contract.transport.wire ?? "json",
    meta: contract.meta,
    sides,
    entries,
  };
}

/** One declaration of a merge unit, with the layer it came from. */
interface Candidate {
  /** The part's declaration. */
  decl: PartDecl;
  /** The layer's origin. */
  origin: string;
  /** Whether it checks anything (`documented()` does not). */
  checks: boolean;
  /** Whether the framework declared it (`markImplicit`), so any declared candidate wins over it. */
  implicit: boolean;
}

/** Whether a declaration is the framework's own: an implicit schema, or a media map of only implicit ones. */
function declImplicit(decl: PartDecl): boolean {
  if (decl === null) return false;
  if (isSchema(decl)) return isImplicit(decl);
  const schemas = Object.values(decl);
  return schemas.length > 0 && schemas.every((s) => isImplicit(s));
}

/** Whether a declaration checks anything at runtime. */
function declChecks(decl: PartDecl): boolean {
  if (decl === null) return true;
  if (isSchema(decl)) return !isDocumented(decl);
  return Object.values(decl).some((s) => !isDocumented(s));
}

/** JSON with sorted keys and no `$schema`, so two JSON Schemas compare by content. */
function canonicalJson<V>(value: V): string {
  return JSON.stringify(value, sortedMembers);
}

/**
 * `canonicalJson`'s replacer: an object (not an array) as a copy with its
 * keys sorted and no `$schema`; anything else as it is.
 */
function sortedMembers<V>(_key: string, value: V): V | object {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  const sorted = {};
  for (const k of Object.keys(value).sort(byCodeUnit)) {
    if (k !== "$schema") Reflect.set(sorted, k, Reflect.get(value, k));
  }
  return sorted;
}

/** A declaration's JSON Schema documents by media type (`""` for a plain schema), or `undefined` where a member has none. */
function jsonDocs(decl: PartDecl): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  const one = (key: string, schema: Schema): void => {
    const converter = jsonSchemaOf(schema);
    try {
      out.set(
        key,
        converter === undefined
          ? undefined
          : canonicalJson(converter.input({ target: "draft-2020-12" })),
      );
    } catch {
      out.set(key, undefined);
    }
  };
  if (decl === null) out.set("", "null");
  else if (isSchema(decl)) one("", decl);
  else {
    for (const [k, s] of Object.entries(decl)) {
      if (s === null) out.set(k, "null");
      else one(k, s);
    }
  }
  return out;
}

/**
 * Merges the contracts of nested layers into the one that applies.
 * `layers` run **outermost first** (an adapter, then a
 * router, then a route), all for one transport. Per side, key and part:
 *
 * - **inbound**, the outermost layer declaring the part is the wire schema
 *   (it sees the raw value); a later one only refines what it produced, so
 *   it is left out of the result, and each such refinement is logged as a
 *   warning;
 * - **outbound**, the innermost wins: a route over its router over the
 *   adapter;
 * - a checking schema wins over a `documented()` one wherever they sit, with
 *   a warning when the two JSON Schemas disagree (or cannot be compared);
 * - a part the app declares wins over one the framework declared on its own
 *   (an `implicit` row) wherever they sit, with no warning;
 * - a key some layer declares as variants (HTTP's `variants()`)
 *   is replaced **whole** by the winning layer's declaration of that
 *   key, never merged per part.
 *
 * Every part of the result records the origin it came from, which
 * `describeContract` puts on each row. The result describes the wire, for
 * documents and clients: its inbound side holds the outer layers' schemas
 * alone, so a guard built from it does not check an inner layer's
 * refinement (a tenant check on a route, under its router's shape check).
 * To enforce the layers, run each one, or guard with each layer's own
 * contract in order, outermost first.
 *
 * @param layers  The layers' contracts, outermost first, each with its origin (a layer's name or path).
 * @param options Where warnings go.
 * @param options.logger Receives the warnings; default the console (@bunnery/common's console logger once @bunnery/common is loaded).
 */
export function mergeContracts<T extends TransportSpec>(
  layers: readonly {
    /** The layer's contract. */
    readonly contract: Contract<T, object>;
    /** What the layer is (`"adapter"`, `"router /users"`, `"GET /users/:id"`), recorded on each row it wins. */
    readonly origin: string;
  }[],
  options: {
    /** Receives the merge's warnings. */
    readonly logger?: ContractLoggerLike;
  } = {},
): Contract<T, ContractDef<T>> {
  if (layers.length === 0) {
    throw new TypeError("mergeContracts(): expected at least one layer");
  }
  const transport = layers[0].contract.transport;
  for (const layer of layers) {
    if (layer.contract.transport.name !== transport.name) {
      throw new TypeError(
        `mergeContracts(): every layer must be for one transport ("${transport.name}", not "${layer.contract.transport.name}")`,
      );
    }
  }
  let logger: ContractLogger | undefined;
  const warn = (
    message: string,
    fields: Omit<Parameters<ContractLogger["warn"]>[1], "transport">,
  ): void => {
    logger ??= resolveContractLogger(options.logger);
    logger.warn(message, { transport: transport.name, ...fields });
  };

  const def: { inbound?: object; outbound?: object } = {};
  const origins = new Map<string, string>();
  for (const side of SIDES) {
    const spec = transport[side];
    if (spec === undefined) continue;
    // unit → candidates in layer order; keys in first-seen order.
    const units = new Map<string, Candidate[]>();
    const keys = new Map<string | undefined, Set<string>>();
    // Each key's whole declaration per layer, for a key some layer declares
    // as variants: that key is replaced whole, never merged per part (Q-H22).
    const wholes = new Map<
      string | undefined,
      { parts: PartsDecl; origin: string }[]
    >();
    const variantKeys = new Set<string | undefined>();
    let declared = false;
    for (const layer of layers) {
      if (Reflect.get(layer.contract.def, side) === undefined) continue;
      declared = true;
      for (const [key, parts] of variants(layer.contract, spec, side)) {
        if (!keys.has(key)) keys.set(key, new Set());
        const list = wholes.get(key) ?? [];
        list.push({ parts, origin: layer.origin });
        wholes.set(key, list);
        if (variantsOf(parts) !== undefined) variantKeys.add(key);
        for (const part of spec.parts) {
          const decl = parts[part];
          if (decl === undefined) continue;
          keys.get(key)!.add(part);
          const id = unitId(side, key, part);
          const list = units.get(id) ?? [];
          list.push({
            decl,
            origin: layer.origin,
            checks: declChecks(decl),
            implicit: declImplicit(decl),
          });
          units.set(id, list);
        }
      }
    }
    if (!declared) continue;
    const merged: Record<string, PartsDecl> = {};
    for (const [key, parts] of keys) {
      if (variantKeys.has(key)) {
        // Replaced whole: the innermost declaration of the key on the
        // outbound side, the outermost on the inbound, as for one part.
        const list = wholes.get(key)!;
        const winner = side === "inbound" ? list[0] : list[list.length - 1];
        merged[key ?? ""] = { ...winner.parts };
        for (const part of spec.parts) {
          origins.set(unitId(side, key, part), winner.origin);
        }
        continue;
      }
      const out: Record<string, PartDecl> = {};
      for (const part of spec.parts) {
        if (!parts.has(part)) continue;
        const id = unitId(side, key, part);
        // A part the app declares wins over the framework's implicit one
        // wherever they sit, and is never compared with it.
        const all = units.get(id)!;
        const declared = all.filter((c) => !c.implicit);
        const candidates = declared.length > 0 ? declared : all;
        const checking = candidates.filter((c) => c.checks);
        const pool = checking.length > 0 ? checking : candidates;
        const winner = side === "inbound" ? pool[0] : pool[pool.length - 1];
        out[part] = winner.decl;
        origins.set(id, winner.origin);
        const where = {
          side,
          ...(key === undefined ? {} : { key }),
          part,
        };
        if (side === "inbound" && checking.length > 1) {
          warn(
            "contract part refined by an inner layer; documents show the outer layer's schema, and the inner one still runs",
            {
              ...where,
              wire: winner.origin,
              refinedBy: checking.slice(1).map((c) => c.origin),
            },
          );
        }
        if (winner.checks) {
          const wanted = jsonDocs(winner.decl);
          for (const doc of candidates.filter((c) => !c.checks)) {
            const given = jsonDocs(doc.decl);
            const comparable = [...given].every(
              ([k, v]) => v !== undefined && wanted.get(k) !== undefined,
            );
            const agrees =
              comparable &&
              given.size === wanted.size &&
              [...given].every(([k, v]) => wanted.get(k) === v);
            if (!agrees) {
              warn(
                comparable
                  ? "documented schema disagrees with the validator, which wins"
                  : "documented schema cannot be compared with the validator, which wins",
                { ...where, validator: winner.origin, documented: doc.origin },
              );
            }
          }
        }
      }
      merged[key ?? ""] = out;
    }
    def[side] = spec.key === undefined ? merged[""] : merged;
  }
  const meta = layers.reduce<ContractMeta>(
    (into, layer) => Object.assign(into, layer.contract.meta),
    {},
  );
  // Every part came from a layer's own declaration: checking the result
  // types it as the transport's declaration, and never throws on one made
  // by `contract()`.
  checkContractDef(transport, def);
  const contract = makeContract(transport, def, meta);
  Object.defineProperty(contract, ORIGINS, {
    value: origins,
    enumerable: false,
  });
  return contract;
}
