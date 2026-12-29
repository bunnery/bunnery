/**
 * Declaring transports and contracts, and carrying contracts at runtime.
 */
import type {
  AnyContract,
  Carries,
  Contract,
  ContractDef,
  ContractMeta,
  PartDecl,
  PartsDecl,
  Schema,
  Side,
  SideSpec,
  StrictDef,
  Transport,
  TransportSpec,
} from "./model";
import { compileMediaMap } from "./media";
import { CONTRACT, isContract } from "./model";
import { opaqueMediaType } from "./schemas";

/** The two sides, in canonical order. */
export const SIDES: readonly Side[] = ["inbound", "outbound"];

/**
 * Whether `value` is a Standard Schema: it has a `~standard` object with a
 * `validate` function. The `version` and `vendor` the spec also asks for
 * are not checked, so a hand-written schema without them still counts.
 */
export function isSchema(value: unknown): value is {
  /** The Standard Schema properties, as far as they are checked. */
  readonly "~standard": {
    /** The schema's `validate`, its signature unchecked. */
    readonly validate: (...args: never[]) => void;
  };
} {
  if (typeof value !== "object" && typeof value !== "function") return false;
  if (value === null || !("~standard" in value)) return false;
  const props = value["~standard"];
  return (
    typeof props === "object" &&
    props !== null &&
    "validate" in props &&
    typeof props.validate === "function"
  );
}

/** Whether `value` is a plain object (an object literal, or one with a null prototype). */
function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  // Compared where it is read: the prototype is typed `any`.
  return (
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null
  );
}

/** A keyed side's declarations, as the runtime walks them: key to its parts. */
export interface KeyedDecl {
  /** The parts of the messages with this key. */
  readonly [key: string]: PartsDecl;
}

/**
 * One message shape's part declarations, checked as `contract()` checks
 * them (each part the side's, each a schema, a media map on a media part,
 * or `null`).
 *
 * @throws {TypeError} Naming `where` and the mistake.
 */
export function readParts(
  where: string,
  spec: SideSpec,
  parts: unknown,
): PartsDecl {
  checkParts(where, spec, parts);
  return parts;
}

/**
 * An unkeyed side's part declarations, as `contract.def` holds them
 * (`Reflect.get(contract.def, side)`), checked as `contract()` checks them;
 * `undefined` when the side is not declared.
 *
 * @throws {TypeError} Naming `where` and the mistake.
 */
export function readShape(
  where: string,
  spec: SideSpec,
  parts: unknown,
): PartsDecl | undefined {
  return parts === undefined ? undefined : readParts(where, spec, parts);
}

/**
 * A keyed side's declarations, as `contract.def` holds them, key to its
 * parts, checked as `contract()` checks them; `undefined` when the side is
 * not declared.
 *
 * @throws {TypeError} Naming `where` and the mistake.
 */
export function readKeyed(
  where: string,
  spec: SideSpec,
  value: unknown,
): KeyedDecl | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) {
    throw new TypeError(`${where}: expected an object keyed by ${spec.key}`);
  }
  const keyed: Record<string, PartsDecl> = {};
  for (const key of Object.keys(value)) {
    keyed[key] = readParts(
      `${where}[${JSON.stringify(key)}]`,
      spec,
      Reflect.get(value, key),
    );
  }
  return keyed;
}

/** Checks one side of a transport declaration; throws a `TypeError` naming the mistake. */
function checkSideSpec(name: string, side: Side, spec: SideSpec): void {
  const where = `defineTransport("${name}").${side}`;
  if (!Array.isArray(spec.parts)) {
    throw new TypeError(`${where}: "parts" must be an array of part names`);
  }
  const seen = new Set<string>();
  for (const part of spec.parts) {
    if (typeof part !== "string" || part.length === 0) {
      throw new TypeError(
        `${where}: every part name must be a non-empty string`,
      );
    }
    if (seen.has(part)) {
      throw new TypeError(`${where}: the part "${part}" is listed twice`);
    }
    seen.add(part);
  }
  if (spec.key !== undefined) {
    if (typeof spec.key !== "string" || spec.key.length === 0) {
      throw new TypeError(`${where}: "key" must be a non-empty string`);
    }
    if (seen.has(spec.key)) {
      throw new TypeError(
        `${where}: the key "${spec.key}" cannot also be a part`,
      );
    }
  }
  for (const part of spec.media ?? []) {
    if (!seen.has(part)) {
      throw new TypeError(`${where}: media part "${part}" is not a part`);
    }
  }
  for (const part of Object.keys(spec.encodings ?? {})) {
    if (!seen.has(part)) {
      throw new TypeError(`${where}: the encoding for "${part}" names no part`);
    }
  }
}

/**
 * Checks one message shape's part declarations against its side; throws a
 * `TypeError` naming the mistake. After it, `parts` is known to hold only
 * the side's parts, each a schema, a media map (on a media part) or `null`.
 */
function checkParts(
  where: string,
  spec: SideSpec,
  parts: unknown,
): asserts parts is PartsDecl {
  if (!isPlainObject(parts)) {
    throw new TypeError(`${where}: expected an object of parts`);
  }
  for (const part of Object.keys(parts)) {
    if (!spec.parts.includes(part)) {
      throw new TypeError(
        `${where}: "${part}" is not a part (${spec.parts.join(", ")})`,
      );
    }
    checkPartDecl(where, spec, part, Reflect.get(parts, part));
  }
}

/** Checks one part's declaration: absent, `null`, a schema, or (on a media part) a media map. */
function checkPartDecl(
  where: string,
  spec: SideSpec,
  part: string,
  decl: unknown,
): asserts decl is PartDecl | undefined {
  if (decl === undefined || decl === null || isSchema(decl)) return;
  if (!(spec.media ?? []).includes(part)) {
    throw new TypeError(
      `${where}: "${part}" must be a Standard Schema or null`,
    );
  }
  if (!isPlainObject(decl)) {
    throw new TypeError(
      `${where}: "${part}" must be a Standard Schema, a media map or null`,
    );
  }
  const declared: Record<string, true> = {};
  for (const mediaType of Object.keys(decl)) {
    checkMediaSchema(where, part, mediaType, Reflect.get(decl, mediaType));
    declared[mediaType] = true;
  }
  // Every key a media type, no two tying once bare (plan Q-C14).
  compileMediaMap(declared, `${where}: "${part}"`);
}

/** Checks one media map entry: a schema (not an `opaque(mediaType)` one) or `null`. */
function checkMediaSchema(
  where: string,
  part: string,
  mediaType: string,
  schema: unknown,
): asserts schema is Schema | null {
  if (schema !== null && !isSchema(schema)) {
    throw new TypeError(
      `${where}: "${part}" media type "${mediaType}" must be a Standard Schema or null`,
    );
  }
  const own = opaqueMediaType(schema);
  if (own !== undefined) {
    throw new TypeError(
      `${where}: "${part}" media type "${mediaType}": opaque(${JSON.stringify(own)}) names a second media type; inside a media map write opaque()`,
    );
  }
}

/** Checks a contract's declaration against its transport; throws a `TypeError` naming the mistake. */
export function checkContractDef<T extends TransportSpec>(
  spec: T,
  def: unknown,
): asserts def is ContractDef<T> {
  if (!isPlainObject(def)) {
    throw new TypeError(`${spec.name}.contract(): expected an object of sides`);
  }
  for (const side of Object.keys(def)) {
    checkSideDef(spec, side, Reflect.get(def, side));
  }
}

/** Checks one side of a contract's declaration (`undefined` is a side left out). */
function checkSideDef(
  spec: TransportSpec,
  side: string,
  sideDef: unknown,
): asserts sideDef is object | undefined {
  if (sideDef === undefined) return;
  const s = side === "inbound" || side === "outbound" ? spec[side] : undefined;
  if (s === undefined) {
    throw new TypeError(`${spec.name}.contract(): no ${side} side`);
  }
  const where = `${spec.name}.contract().${side}`;
  if (s.key === undefined) checkParts(where, s, sideDef);
  else readKeyed(where, s, sideDef);
}

/**
 * Builds a contract object without checking its declaration (the caller
 * has). It carries itself, so `getContract(contract)` is the contract.
 */
export function makeContract<T extends TransportSpec, D extends object>(
  spec: T,
  def: D,
  meta: ContractMeta,
): Contract<T, D> {
  const contract = { transport: spec, def, meta };
  carryItself(contract);
  return contract;
}

/** The reflect-metadata polyfill's `defineMetadata`, as it declares it. */
type DefineMetadata = <V>(key: symbol, metadata: V, target: object) => void;

/**
 * The reflect-metadata polyfill's `getMetadata`, as it declares it: what it
 * answers is whatever was stored, read by `isContract` before use.
 */
type GetMetadata = (
  key: symbol,
  target: object,
) => object | string | number | bigint | boolean | symbol | null | undefined;

/** Whether `value` is a function, taken as the polyfill's `defineMetadata`. */
function isDefineMetadata(value: unknown): value is DefineMetadata {
  return typeof value === "function";
}

/** Whether `value` is a function, taken as the polyfill's `getMetadata`. */
function isGetMetadata(value: unknown): value is GetMetadata {
  return typeof value === "function";
}

/**
 * The polyfill's `defineMetadata`, when it is loaded (a Nest application's
 * always is). This package neither imports nor types the polyfill, so it
 * stays usable where the polyfill is absent: a function found there is
 * taken as the polyfill's, and its declared type carries the rest.
 */
function readDefineMetadata(value: unknown): DefineMetadata | undefined {
  return isDefineMetadata(value) ? value : undefined;
}

/** The polyfill's `getMetadata`, when it is loaded; as {@link readDefineMetadata}. */
function readGetMetadata(value: unknown): GetMetadata | undefined {
  return isGetMetadata(value) ? value : undefined;
}

/**
 * Makes `contract` carry itself under {@link CONTRACT} (non-enumerable, as
 * {@link attachContract} does, the metadata included), which is the last
 * member a {@link Contract} needs.
 */
function carryItself<T extends TransportSpec, D>(contract: {
  readonly transport: T;
  readonly def: D;
  readonly meta: ContractMeta;
}): asserts contract is Contract<T, D> {
  defineCarried(contract, contract);
}

/**
 * Defines `contract` on `target` under {@link CONTRACT}: non-enumerable,
 * read-only, replaceable by another attach; and as reflect metadata under
 * the same symbol when the polyfill is loaded. A frozen target throws
 * `Object.defineProperty`'s `TypeError`.
 */
function defineCarried<X extends object, C>(
  target: X,
  contract: C,
): asserts target is X & Carries<C> {
  Object.defineProperty(target, CONTRACT, {
    value: contract,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  const defineMetadata = readDefineMetadata(
    Reflect.get(Reflect, "defineMetadata"),
  );
  if (defineMetadata !== undefined) {
    defineMetadata.call(Reflect, CONTRACT, contract, target);
  }
}

/**
 * Declares a transport by its part and key names; typing,
 * validation and document rows follow from it. A key that is also a part, a
 * media part or encoding that names no part, and a repeated part are
 * `TypeError`s.
 *
 * @param spec The transport's name and sides.
 *
 * @example
 * ```ts
 * const udp = defineTransport({
 *   name: "udp",
 *   inbound: { key: "type", parts: ["payload"] },
 *   outbound: { key: "type", parts: ["payload"] },
 * });
 * const chat = udp.contract({
 *   inbound: { "chat.post": { payload: z.object({ text: z.string() }) } },
 *   outbound: { "chat.ack": { payload: z.object({ seq: z.number() }) } },
 * });
 * ```
 */
export function defineTransport<const T extends TransportSpec>(
  spec: T,
): Transport<T> {
  if (typeof spec?.name !== "string" || spec.name.length === 0) {
    throw new TypeError('defineTransport(): "name" must be a non-empty string');
  }
  if (
    spec.wire !== undefined &&
    spec.wire !== "json" &&
    spec.wire !== "identity"
  ) {
    throw new TypeError(
      `defineTransport("${spec.name}"): "wire" is "json" or "identity"`,
    );
  }
  for (const side of SIDES) {
    const s = spec[side];
    if (s !== undefined) checkSideSpec(spec.name, side, s);
  }
  const contract = <const D extends ContractDef<T>>(
    def: D & StrictDef<T, D>,
    meta: ContractMeta = {},
  ): Contract<T, D> => {
    checkContractDef(spec, def);
    return makeContract(spec, def, meta);
  };
  return { spec, contract };
}

/**
 * Makes `contract` reachable from `target` through {@link getContract}: a
 * non-enumerable property, so code that enumerates the target sees nothing
 * new. Attaching again replaces it. Returns `target`, typed as carrying it.
 *
 * When the reflect-metadata polyfill is loaded, the contract is ALSO written
 * as metadata under the same symbol, so a framework that copies metadata when
 * it wraps a handler (NestJS's `RouterExplorer.copyMetadataToCallback`) keeps
 * it attached to the wrapper — without one, a Nest controller method's
 * contract would stay behind on the unwrapped method, invisible to
 * `listRoutes` and the document generators.
 *
 * @param target   What carries the contract: a handler, a layer, a definition.
 * @param contract The contract to carry.
 */
export function attachContract<X extends object, C>(
  target: X,
  contract: C,
): X & Carries<C> {
  defineCarried(target, contract);
  return target;
}

/**
 * The contract `carrier` carries: typed when its type says which, otherwise
 * `AnyContract | undefined` (anything without one, primitives included).
 *
 * Reads the own property first, then — when the reflect-metadata polyfill is
 * loaded — the metadata under the same symbol (what a framework's metadata
 * copy carries onto a wrapped handler; see {@link attachContract}).
 *
 * @param carrier A handler, a layer, a definition, or a contract itself.
 */
export function getContract<C>(carrier: Carries<C>): C;
// eslint-disable-next-line no-restricted-syntax -- a reader's input: any value, which it checks for a contract
export function getContract(carrier: unknown): AnyContract | undefined;
export function getContract<X>(carrier: X): AnyContract | undefined {
  return readCarried(carrier);
}

/** {@link getContract}'s reading: the contract `carrier` carries, checked, or `undefined`. */
function readCarried<X>(carrier: X): AnyContract | undefined {
  if (
    (typeof carrier !== "object" && typeof carrier !== "function") ||
    carrier === null
  ) {
    return undefined;
  }
  if (CONTRACT in carrier && carrier[CONTRACT] !== undefined) {
    return readContract(carrier[CONTRACT]);
  }
  const getMetadata = readGetMetadata(Reflect.get(Reflect, "getMetadata"));
  return getMetadata !== undefined
    ? readContract(getMetadata.call(Reflect, CONTRACT, carrier))
    : undefined;
}

/**
 * `value` as a contract, or `undefined` when it is none: what a carrier's
 * {@link CONTRACT} property or metadata holds, checked by `isContract`.
 */
function readContract(value: unknown): AnyContract | undefined {
  return isContract(value) ? value : undefined;
}

/**
 * Copies the contract `inner` carries onto `wrapper`, for middleware that
 * wraps another (`deferred(validate(schemas))`) and would otherwise hide its
 * contract from a route listing. A no-op when `inner` carries
 * none. Returns `wrapper`.
 *
 * @param wrapper The function or object registered in `inner`'s place.
 * @param inner   What it wraps.
 */
export function forwardContract<W extends object, C>(
  wrapper: W,
  inner: Carries<C>,
): W & Carries<C>;
export function forwardContract<W extends object, I>(wrapper: W, inner: I): W;
export function forwardContract<W extends object, I>(wrapper: W, inner: I): W {
  const contract = readCarried(inner);
  if (contract !== undefined) attachContract(wrapper, contract);
  return wrapper;
}
