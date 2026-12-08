/**
 * `AuthService`: better-auth on @bunnery/nest's adapter (@bunnery/auth plan §6). It
 * mounts the app's `betterAuth()` instance on the adapter's router, looks up
 * the session of a WebSocket handshake there, and answers the session of an
 * HTTP request or a gateway's client for `AuthGuard` and the parameter
 * decorators.
 */
import type {
  BunRequest,
  BunResponse,
  BunRouter,
  NextFunction,
} from "@bunnery/common";
import type { AuthInstance, AuthSession } from "@bunnery/auth";
import type { ExecutionContext } from "@nestjs/common";
import type { AbstractHttpAdapter } from "@nestjs/core";
import type { BunNestWebSocketClient } from "../BunWebSocketAdapter";
import type { AuthModuleOptions } from "./auth.interface";
import { ConfigError } from "@bunnery/common";
import { getAuthSession, mountAuth } from "@bunnery/auth";
import { assertAuthInstance } from "@bunnery/auth/lib/options";
import { resolveSession } from "@bunnery/auth/lib/session";
import { BunHttpAdapter } from "../BunHttpAdapter";

/**
 * The sessions looked up at a WebSocket handshake, by the upgrade request's
 * headers: the object @bunnery/common keeps as the client's `data.headers`, so a
 * gateway's client finds its handshake's session by it.
 */
const HANDSHAKES = new WeakMap<Headers, AuthSession | null>();

/** The sessions of gateway clients, once read, by the client. */
const CLIENTS = new WeakMap<object, AuthSession | null>();

/** Lookups in flight for a client without a handshake session, by the client. */
const PENDING = new WeakMap<object, Promise<AuthSession | null>>();

/** Whether `req` asks for a WebSocket upgrade. */
function isUpgrade(req: BunRequest): boolean {
  return req.headersObj.get("upgrade")?.toLowerCase() === "websocket";
}

/** The client of a gateway's message, as @bunnery/nest's WebSocket adapter hands it over. */
function clientOf(context: ExecutionContext): BunNestWebSocketClient {
  return context.switchToWs().getClient<BunNestWebSocketClient>();
}

/**
 * The session of the request or client `context` carries, as `AuthGuard`
 * looked it up, read without a lookup: `{ session, user }`, or `null` when it
 * has none. For an HTTP request it is @bunnery/auth's `getAuthSession`; for a
 * gateway's client, the session of its handshake. What the parameter
 * decorators read.
 *
 * @throws TypeError when nothing looked the session up: `AuthGuard` did not
 * run on the handler (`@UseGuards(AuthGuard)`, or `APP_GUARD`). A request with
 * no lookup is not the same as one without a session.
 */
export function readSession(context: ExecutionContext): AuthSession | null {
  const type = context.getType();
  if (type === "http") {
    try {
      return getAuthSession(context.switchToHttp().getRequest<BunRequest>());
    } catch (error) {
      throw new TypeError(
        "bun-nest/auth: no session was looked up for this request; guard the " +
          "handler with AuthGuard (@UseGuards(AuthGuard), or APP_GUARD) to " +
          "use @Session() or @CurrentUser()",
        { cause: error },
      );
    }
  }
  if (type === "ws") {
    const client = clientOf(context);
    if (CLIENTS.has(client)) return CLIENTS.get(client) ?? null;
    const headers = client.data?.headers;
    if (headers !== undefined && HANDSHAKES.has(headers)) {
      return HANDSHAKES.get(headers) ?? null;
    }
    throw new TypeError(
      "bun-nest/auth: no session was looked up for this client; guard the " +
        "handler with AuthGuard (@UseGuards(AuthGuard)) to use @Session() or " +
        "@CurrentUser()",
    );
  }
  throw new TypeError(
    `bun-nest/auth: @Session() and @CurrentUser() read an HTTP request or a gateway's client, not a ${type} context`,
  );
}

/**
 * better-auth on @bunnery/nest's `BunHttpAdapter`, built while Nest builds the
 * application, so what it registers on the adapter's router runs ahead of
 * Nest's body parsers, middleware and routes:
 *
 * - better-auth's handler, with @bunnery/auth's `mountAuth` (the body and the
 *   client's address handed over intact) on the instance's base path;
 * - a head middleware that, for a WebSocket upgrade, looks up the session
 *   (@bunnery/auth's lookup, on `req.session` and `req.user`, so @bunnery/common copies
 *   the user to the client's `data.user`) and keeps it for the client.
 *
 * Provided by `AuthModule`, which `AuthGuard` injects; not exported.
 */
export class AuthService {
  /** The app's `betterAuth()` instance. */
  readonly auth: AuthInstance;

  constructor(
    /** The module's options: the instance and @bunnery/auth's mount options. */
    options: AuthModuleOptions,
    /** The application's HTTP adapter, which must be @bunnery/nest's `BunHttpAdapter`. */
    adapter: AbstractHttpAdapter | undefined,
    /** What made it, for error messages. */
    where = "AuthModule.forRoot()",
  ) {
    assertAuthInstance(options?.auth, where);
    if (!(adapter instanceof BunHttpAdapter)) {
      throw new ConfigError(
        `${where}: the application must be served by @bunnery/nest's BunHttpAdapter`,
        { adapter: adapter?.constructor?.name ?? typeof adapter },
      );
    }
    this.auth = options.auth;
    const { auth: _auth, global: _global, ...mount } = options;
    const router = adapter.getInstance<BunRouter>();
    router.use(this.#handshake);
    mountAuth(router, this.auth, mount);
  }

  /** Looks up an upgrade request's session for the gateway's client. */
  readonly #handshake = (
    req: BunRequest,
    _res: BunResponse,
    next: NextFunction,
  ): void => {
    if (!isUpgrade(req)) {
      next();
      return;
    }
    resolveSession(this.auth, req).then(
      (session) => {
        HANDSHAKES.set(req.headersObj, session);
        next();
      },
      (error: unknown) => next(error as Error),
    );
  };

  /**
   * Looks up the session of the request or client `context` carries, at
   * most once: an HTTP request's with @bunnery/auth's lookup (also on
   * `req.session` and `req.user`), a gateway client's from its handshake,
   * or, for a client whose upgrade did not pass the handshake middleware,
   * from its handshake's headers. `undefined` for any other context.
   */
  async sessionOf(
    context: ExecutionContext,
  ): Promise<AuthSession | null | undefined> {
    const type = context.getType();
    if (type === "http") {
      return resolveSession(
        this.auth,
        context.switchToHttp().getRequest<BunRequest>(),
      );
    }
    if (type !== "ws") return undefined;
    const client = clientOf(context);
    if (CLIENTS.has(client)) return CLIENTS.get(client) ?? null;
    const headers = client.data?.headers;
    if (headers !== undefined && HANDSHAKES.has(headers)) {
      const session = HANDSHAKES.get(headers) ?? null;
      CLIENTS.set(client, session);
      return session;
    }
    let pending = PENDING.get(client);
    if (pending === undefined) {
      pending = this.auth.api
        .getSession({ headers: headers ?? new Headers() })
        .then((found) => (isSession(found) ? found : null));
      PENDING.set(client, pending);
    }
    try {
      const session = await pending;
      CLIENTS.set(client, session);
      return session;
    } finally {
      PENDING.delete(client);
    }
  }
}

/** Whether `value` is a `{ session, user }` pair. */
function isSession(value: unknown): value is AuthSession {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AuthSession).session === "object" &&
    (value as AuthSession).session !== null &&
    typeof (value as AuthSession).user === "object" &&
    (value as AuthSession).user !== null
  );
}
