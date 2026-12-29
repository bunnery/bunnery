/**
 * Internals shared by the two WebSocket upgrade paths — a `ws()` route
 * (`BunWebSocket.setRouteHandler`) and a bare `res.upgradeToWebsocket()` — so
 * both layer router defaults, per-request values and explicit arguments the
 * same way. Type-only imports: `BunResponse` and `BunWebSocket` both use this
 * module, and neither may pull the other in at runtime through it.
 */
import type { ServerWebSocket } from "bun";
import type {
  WebSocketClientData,
  WebSocketCustomDataFn,
  WebSocketRouteOptions,
  WebSocketUpgradeHook,
} from "../BunWebSocket";
import type { Logger } from "../logging";
import { isFunction, isObject } from "./native";

/**
 * Merges header layers for a `101`, earliest first. A later layer replaces an
 * earlier one's values **per header name** (every value of that name, so a
 * repeated header is not appended to); names it does not mention are kept.
 * `undefined` when no layer contributes a header, so an upgrade without any
 * sends exactly Bun's default.
 */
export function mergeUpgradeHeaders(
  ...layers: (Bun.HeadersInit | Headers | undefined)[]
): Headers | undefined {
  let merged: Headers | undefined;
  for (const layer of layers) {
    if (layer === undefined) {
      continue;
    }
    const replaced = new Set<string>();
    for (const [name, value] of new Headers(layer)) {
      merged ??= new Headers();
      // `Headers` iterates lower-cased names, so this is per name regardless
      // of how either layer spelled it.
      if (!replaced.has(name)) {
        merged.delete(name);
        replaced.add(name);
      }
      merged.append(name, value);
    }
  }
  return merged;
}

/**
 * A copy of `layer`, a router-wide or per-request `webSocketUpgradeData`, for
 * one connection's `ws.data`. Every plain object (one whose prototype is
 * `Object.prototype` or `null`) and every array in it is copied, at any
 * depth, so a connection that writes to `ws.data.custom.…` changes its own
 * data only: neither the layer nor another connection sees the write.
 * Anything else (a class instance, a `Map`, a `Date`, a function, `Headers`)
 * is kept as the same object, shared as it was given. A value met twice
 * (a cycle, or one object under two keys) is copied once. Runs once per
 * upgrade, never per message.
 */
export function copyUpgradeData<T extends object>(
  layer: T | undefined,
): T | undefined {
  return layer === undefined
    ? undefined
    : // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the ws.data copy: a walk over any upgrade data, each value copied as it is, whatever its type
      (copyPlainData(layer, new Map()) as T);
}

/** `value` with its plain objects and arrays copied; see {@link copyUpgradeData}. */
// eslint-disable-next-line no-restricted-syntax -- the ws.data copy: a walk over any upgrade data, each value copied as it is, whatever its type
function copyPlainData(value: unknown, seen: Map<object, unknown>): unknown {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const known = seen.get(value);
  if (known !== undefined) {
    return known;
  }
  if (Array.isArray(value)) {
    // eslint-disable-next-line no-restricted-syntax -- the ws.data copy: a walk over any upgrade data, each value copied as it is, whatever its type
    const copy: unknown[] = [];
    seen.set(value, copy);
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions, no-restricted-syntax -- the ws.data copy: a walk over any upgrade data, each value copied as it is, whatever its type
    for (const item of value as unknown[]) {
      copy.push(copyPlainData(item, seen));
    }
    return copy;
  }
  const proto = Reflect.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  // Enumerable own keys, symbols included, as the spread it replaces.
  const copy = Object.assign(
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions, no-restricted-syntax -- the ws.data copy: a walk over any upgrade data, each value copied as it is, whatever its type
    Object.create(proto) as Record<PropertyKey, unknown>,
    value,
  );
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(copy)) {
    copy[key] = copyPlainData(copy[key], seen);
  }
  return copy;
}

/**
 * An `onUpgrade` option as a {@link WebSocketUpgradeHook}: the function as
 * it is, and `undefined` for anything that is not a function.
 */
export function upgradeHookOf<TCustom extends object | undefined>(
  fn: WebSocketUpgradeHook<TCustom> | undefined,
): WebSocketUpgradeHook<TCustom> | undefined {
  return isFunction(fn) ? fn : undefined;
}

/**
 * The deprecated `customDataToWsClientFn` shape as a
 * {@link WebSocketUpgradeHook}: its result always becomes `custom`, whatever
 * its shape, as `(req, res) => ({ custom: await fn(req, res) })`.
 * `undefined` for anything that is not a function.
 */
export function customDataHookOf<TCustom extends object | undefined>(
  fn: WebSocketCustomDataFn<TCustom> | undefined,
): WebSocketUpgradeHook<TCustom> | undefined {
  if (!isFunction(fn)) {
    return undefined;
  }
  return async (req, res) => ({ custom: await fn(req, res) });
}

/**
 * The upgrade hook a route's third argument names — `ws()`,
 * `setRouteHandler()`: a function is always the deprecated custom-data
 * mapping (its result is `custom`, whatever its shape), and an options object
 * contributes its `onUpgrade`. `undefined` for anything else, so the route
 * falls back to the instance-wide hook.
 */
export function routeUpgradeHook<TCustom extends object | undefined>(
  fnOrOptions:
    WebSocketRouteOptions<TCustom> | WebSocketCustomDataFn<TCustom> | undefined,
): WebSocketUpgradeHook<TCustom> | undefined {
  if (typeof fnOrOptions === "function") {
    return customDataHookOf(fnOrOptions);
  }
  if (isObject(fnOrOptions)) {
    return upgradeHookOf(fnOrOptions.onUpgrade);
  }
  return undefined;
}

/**
 * Where a route handler keeps what must run as its sockets open and close even
 * when an app spread the handler and wrote its own `open` or `close`: an
 * encrypted channel's time limit for the hello, and its list of sockets.
 */
export const WS_LIFECYCLE = Symbol("bunnery.ws.lifecycle");

/** A route handler that may have a {@link WS_LIFECYCLE}. */
export interface WithLifecycle {
  /** Run before the handler's own `open` and `close`. Safe to run twice. */
  readonly [WS_LIFECYCLE]?: Record<
    "open" | "close",
    (ws: ServerWebSocket<WebSocketClientData>) => void
  >;
}

/**
 * `req.user` as an upgrade records it: the object an auth middleware set,
 * else `undefined`.
 */
export function readUpgradeUser(user: unknown): object | undefined {
  return isObject(user) ? user : undefined;
}

/**
 * Where a route handler keeps what the router it is registered on tells it:
 * a {@link WsMountHook}. A symbol, so it survives `{ ...handler, open() {} }`
 * as {@link WS_LIFECYCLE} does.
 */
export const WS_MOUNT = Symbol("bunnery.ws.mount");

/** What a route handler learns from the router whose `ws()` registers it. */
export class WsMountHook {
  constructor(
    /**
     * Called once per `ws()` registration with the registering router's
     * logger, read when it is used, so a later `setLogger()` is followed.
     */
    readonly mounted: (logger: () => Logger) => void,
  ) {}
}

/** The {@link WsMountHook} `handler` carries, if any. */
export function mountHookOf(handler: object): WsMountHook | undefined {
  if (!(WS_MOUNT in handler)) return undefined;
  const hook = handler[WS_MOUNT];
  return hook instanceof WsMountHook ? hook : undefined;
}
