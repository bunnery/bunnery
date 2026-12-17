/**
 * What Nest does with a gateway as it wires it to a server, and tells no
 * adapter: which one of a port's servers it shares, and whether it is
 * encrypted.
 *
 * Every gateway goes through `@nestjs/websockets`' `WebSocketsController`,
 * whatever adapter serves it. Two of its methods are wrapped, once per
 * process:
 *
 * - `connectGatewayToServer()`, so that {@link wiredServer} names the server
 *   Nest looks up while it calls the adapter;
 * - `subscribeEvents()`, so that a gateway with `@Encrypted()` never hears of a
 *   client whose connection is not encrypted. It is the one place that all of
 *   its callbacks go through, whoever binds them: an adapter of the
 *   application's own, another library's, or a microservice. So what decides
 *   elsewhere which client is encrypted can be wrong without a word in plain
 *   text.
 *
 * `@nestjs/websockets` is an optional peer, hence the guarded `require`; the
 * copy this package resolves is the one that is wrapped.
 */
import type { Observable } from "rxjs";
import { isFunction, isObject } from "@bunnery/common";
import { seldom } from "@bunnery/common/lib/utils/secureSockets";
import { Logger } from "@nestjs/common";
import { filter } from "rxjs";
import { ENCRYPTED_METADATA } from "./encryption/encryption.constants";
import { isEncryptedClient } from "./gatewayEncryption";

/** `@nestjs/websockets`' metadata keys on a gateway's class, by value. */
const GATEWAY_OPTIONS = "websockets:gateway_options";
/** The same, for its port. */
const GATEWAY_PORT = "port";

/** Marks a prototype that is wrapped. Registered, so two copies of this package wrap it once. */
const WRAPPED = Symbol.for("@bunnery/nest/gateway-wiring");

/** A gateway's class. */
type Class = abstract new (...args: never[]) => unknown;

/** One of the streams Nest keeps for a server, of its connections or its disconnections. */
interface Stream extends Observable<unknown> {
  /** Tells the gateways of that server. */
  next: (value: unknown) => void;
}

/** What Nest keeps for a server. */
interface ServerStreams {
  /** The connections, each as the adapter's arguments: the client, then the server. */
  readonly connection: Stream;
  /** The disconnections: the client, or an object with it. */
  readonly disconnect: Stream;
}

/** One `@SubscribeMessage()` method, as Nest keeps it: called on the gateway with the client first. */
interface MessageHandler {
  readonly callback: (
    this: unknown,
    client: unknown,
    ...args: unknown[]
  ) => unknown;
}

/** The part of `WebSocketsController.prototype` that is wrapped. */
interface Controller {
  /** Nest 11: `(instance, metatype, …)`; Nest 12: `(wrapper, moduleKey)` too. */
  connectGatewayToServer: (...args: unknown[]) => unknown;
  /** Nest 12 has more arguments. */
  subscribeEvents: (
    gateway: unknown,
    handlers: MessageHandler[],
    server: ServerStreams,
    ...rest: unknown[]
  ) => unknown;
  [WRAPPED]?: true;
}

/** The gateway Nest is wiring. It does that in one go, without waiting. */
let wired: Class | undefined;
/** Whether Nest's controller is wrapped; `undefined` before the first try. */
let watching: boolean | undefined;

/**
 * The server Nest looks up for the gateway it is wiring, as it tells servers
 * apart: by the port and the `path` that the gateway was given. `undefined`
 * when Nest is wiring none.
 */
export function wiredServer(): string | undefined {
  if (wired === undefined) return undefined;
  const options = Reflect.getMetadata(GATEWAY_OPTIONS, wired) as
    { path?: unknown } | undefined;
  const port = (Reflect.getMetadata(GATEWAY_PORT, wired) as unknown) || 0;
  return JSON.stringify([port, options?.path]);
}

/** The class of the gateway that `connectGatewayToServer()` is given. */
function classOf([target, second]: unknown[]): Class | undefined {
  const { metatype, constructor } = new Object(target) as {
    metatype?: unknown;
    constructor?: unknown;
  };
  const found = typeof second === "string" ? (metatype ?? constructor) : second;
  return (isFunction(found) ? found : constructor) as Class | undefined;
}

/** Wraps Nest's controller, and answers whether it is: `false` without `@nestjs/websockets`. */
export function watchGateways(): boolean {
  return (watching ??= wrapController());
}

/** See {@link watchGateways}. */
function wrapController(): boolean {
  let controller: Controller | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const module = require("@nestjs/websockets/web-sockets-controller.js") as {
      WebSocketsController?: { prototype: Controller };
    };
    controller = module.WebSocketsController?.prototype;
  } catch {
    return false;
  }
  if (
    !isFunction(controller?.connectGatewayToServer) ||
    !isFunction(controller.subscribeEvents)
  )
    return false;
  if (controller[WRAPPED]) return true;
  const { connectGatewayToServer, subscribeEvents } = controller;

  controller.connectGatewayToServer = function (this: unknown, ...args) {
    const before = wired;
    wired = classOf(args);
    try {
      return connectGatewayToServer.apply(this, args);
    } finally {
      wired = before;
    }
  };
  controller.subscribeEvents = function (
    this: unknown,
    gateway,
    handlers,
    server,
    ...rest
  ) {
    const encrypted =
      wired !== undefined &&
      Reflect.getMetadata(ENCRYPTED_METADATA, wired) !== undefined;
    return encrypted
      ? subscribeEvents.call(
          this,
          gateway,
          ...encryptedOnly(wired!.name, handlers, server),
          ...rest,
        )
      : subscribeEvents.call(this, gateway, handlers, server, ...rest);
  };
  Object.defineProperty(controller, WRAPPED, { value: true });
  return true;
}

/** The callbacks of the gateway `name`, for encrypted clients alone. */
function encryptedOnly(
  name: string,
  handlers: MessageHandler[],
  server: ServerStreams,
): [MessageHandler[], ServerStreams] {
  const mayReport = seldom();
  /** Whether the gateway may hear of `client`. */
  const allowed = (client: unknown): boolean => {
    if (isEncryptedClient(client)) return true;
    if (mayReport())
      new Logger("EncryptionModule").error(
        `@Encrypted() on ${name}: a client whose connection is not encrypted was kept from it. Something gave the gateway a client of another path or port: look at the application's own WebSocket adapter, if it has one`,
      );
    return false;
  };
  /** `stream`, without the clients that `clientOf` finds in it and that are not encrypted. */
  const only = (
    stream: Stream,
    clientOf: (value: unknown) => unknown,
  ): Stream =>
    Object.assign(stream.pipe(filter((value) => allowed(clientOf(value)))), {
      next: (value: unknown) => stream.next(value),
    });
  return [
    handlers.map((handler) => ({
      ...handler,
      callback(this: unknown, client: unknown, ...args: unknown[]) {
        return allowed(client)
          ? handler.callback.call(this, client, ...args)
          : undefined;
      },
    })),
    {
      ...server,
      connection: only(server.connection, (args) => (args as unknown[])[0]),
      disconnect: only(server.disconnect, (value) =>
        isEncryptedClient(value) || !isObject(value)
          ? value
          : ((value as { client?: unknown }).client ?? value),
      ),
    },
  ];
}
