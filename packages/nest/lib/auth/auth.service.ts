/**
 * `AuthService`: better-auth on @bunnery/nest's adapter. It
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
  RouterHandler,
} from "@bunnery/common";
import type { AuthInstance, AuthSession } from "@bunnery/auth";
import type { ExecutionContext } from "@nestjs/common";
import type { AbstractHttpAdapter, HttpAdapterHost } from "@nestjs/core";
import type { BunNestWebSocketClient } from "../BunWebSocketAdapter";
import type { AuthModuleOptions, RouteEncryption } from "./auth.interface";
import { ConfigError, isArray } from "@bunnery/common";
import { readError } from "@bunnery/common/contract";
import { getAuthSession, mountAuth } from "@bunnery/auth";
import { assertAuthInstance } from "@bunnery/auth/lib/options";
import { resolveSession } from "@bunnery/auth/lib/session";
import { whenAdapter } from "../adapterHost";
import { BunHttpAdapter } from "../BunHttpAdapter";
import { ENCRYPTION_SERVICE } from "../encryption/encryption.constants";
import {
  markRouteStage,
  SECURITY_ROUTE_STAGE,
} from "../security/security.constants";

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

/**
 * What `encrypted` adds to the providers `AuthService` is built from: the
 * application's `EncryptionModule` service, by its registered token, and
 * optional so that its absence is refused with a message that says so.
 * Nothing when `encrypted` is off, so an app without `EncryptionModule` (or
 * with a request-scoped one) is not affected.
 */
export function encryptionInject(
  encrypted: AuthModuleOptions["encrypted"],
): { token: symbol; optional: true }[] {
  return encrypted === undefined
    ? []
    : [{ token: ENCRYPTION_SERVICE, optional: true }];
}

/**
 * What every `AuthModule` injects first after the adapter: the route stage of
 * the application's `SecurityModule`, by its registered token, optional, so
 * an application without one is not affected.
 */
export const SECURITY_ROUTE_STAGE_INJECT = {
  token: SECURITY_ROUTE_STAGE,
  optional: true,
} as const;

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
 * application. What it registers on the adapter's router runs ahead of
 * Nest's body parsers, middleware and routes: it registers it as soon as the
 * application has its adapter, which is while the service is built under
 * `NestFactory.create()`, and when `createNestApplication(adapter)` sets it
 * for a module that `Test.createTestingModule()` compiled first:
 *
 * - a head middleware that, for a WebSocket upgrade, looks up the session
 *   (@bunnery/auth's lookup, on `req.session` and `req.user`, so @bunnery/common copies
 *   the user to the client's `data.user`) and keeps it for the client;
 * - then, on the instance's base path, the options' `before` handlers, the
 *   `encryptedRoute()` of `encrypted`, the route stage of the application's
 *   `SecurityModule` (the caller from `identify`, the limits keyed on it or
 *   the route, the CSRF check), which Nest's guards never run here, and
 *   better-auth's handler, with @bunnery/auth's `mountAuth` (the body and the
 *   client's address handed over intact).
 *
 * The handshake lookup comes first on purpose: it reads only the upgrade's
 * cookies, and an `encryptedRoute()` would refuse a plain upgrade under the
 * base path before it. The route stage comes after the decryption, so that
 * `identify` reads the opened body (the attempted username), and after the
 * early stage, which runs before any of them.
 *
 * Provided by `AuthModule`, which `AuthGuard` injects; not exported.
 */
export class AuthService {
  /** The app's `betterAuth()` instance. */
  readonly auth: AuthInstance;
  /** The route stage of the application's `SecurityModule`, once found. */
  #routeStage: RouterHandler | undefined;
  /** How `AuthGuard` refuses an HTTP request: the module's `refusals` option. */
  readonly refusals: "nest" | "problem";

  /** Throws, at `onModuleInit`, when better-auth could not be mounted. */
  readonly #served: () => void;

  constructor(
    /** The module's options: the instance and @bunnery/auth's mount options. */
    options: AuthModuleOptions,
    /** Nest's holder of the application's HTTP adapter, which must be @bunnery/nest's `BunHttpAdapter`. */
    host: HttpAdapterHost<AbstractHttpAdapter>,
    /** What made it, for error messages. */
    where = "AuthModule.forRoot()",
    /** The application's `EncryptionModule`, when `encrypted` is set and there is one. */
    encryption?: RouteEncryption,
    /** The route stage of the application's `SecurityModule`, when this module can see one. */
    routeStage?: RouterHandler,
  ) {
    assertAuthInstance(options?.auth, where);
    this.auth = options.auth;
    const {
      auth: _auth,
      global: _global,
      encrypted,
      before = [],
      refusals = "nest",
      ...mount
    } = options;
    if (refusals !== "nest" && refusals !== "problem") {
      throw new ConfigError(`${where}: refusals must be "nest" or "problem"`, {
        refusals,
      });
    }
    this.refusals = refusals;
    if (!isArray(before)) {
      throw new ConfigError(
        `${where}: before must be an array of middleware functions`,
        { before: typeof before },
      );
    }
    const opened: RouterHandler[] = [];
    if (encrypted !== undefined) {
      if (
        encrypted !== true &&
        (typeof encrypted !== "object" || encrypted === null)
      ) {
        throw new ConfigError(
          `${where}: encrypted must be true or the options of @Encrypted()`,
          { encrypted: typeof encrypted },
        );
      }
      if (encryption === undefined) {
        throw new ConfigError(
          `${where}: encrypted needs the application's EncryptionModule: import EncryptionModule.forRoot({ keys }) (global by default), or put it in forRootAsync()'s imports`,
        );
      }
      opened.push(
        encryption.routeFor(
          encrypted === true ? {} : encrypted,
          `${where}: encrypted`,
        ),
      );
    }
    this.#routeStage = routeStage;
    this.#served = whenAdapter(host, (adapter) => {
      if (!(adapter instanceof BunHttpAdapter)) {
        throw new ConfigError(
          `${where}: the application must be served by @bunnery/nest's BunHttpAdapter`,
          { adapter: adapter?.constructor?.name ?? typeof adapter },
        );
      }
      const router = adapter.getInstance<BunRouter>();
      router.use(this.#handshake);
      mountAuth(router, this.auth, {
        ...mount,
        before: [...before, ...opened, this.#securityStage],
      });
    });
  }

  /**
   * Throws the `ConfigError` of an application that is not served by
   * `BunHttpAdapter`, once Nest has set its adapter (or never did): `AuthModule`
   * calls it at `onModuleInit`.
   */
  assertServed(): void {
    this.#served();
  }

  /** Whether the route stage of a `SecurityModule` runs on better-auth's routes. */
  get hasRouteStage(): boolean {
    return this.#routeStage !== undefined;
  }

  /**
   * Runs `stage`, a `SecurityModule`'s route stage that this module could not
   * inject (a module that is not global), on better-auth's routes from now
   * on. `AuthModule` calls it once every provider is built.
   */
  useRouteStage(stage: RouterHandler): void {
    this.#routeStage ??= stage;
  }

  /** Runs `SecurityModule`'s route stage ahead of better-auth, when there is one. */
  readonly #securityStage = markRouteStage(
    (
      req: BunRequest,
      res: BunResponse,
      next: NextFunction,
    ): ReturnType<RouterHandler> => {
      const stage = this.#routeStage;
      if (stage === undefined) {
        next();
        return undefined;
      }
      return stage(req, res, next);
    },
  );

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
      (error: unknown) => next(readError(error)),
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
    "session" in value &&
    typeof value.session === "object" &&
    value.session !== null &&
    "user" in value &&
    typeof value.user === "object" &&
    value.user !== null
  );
}
