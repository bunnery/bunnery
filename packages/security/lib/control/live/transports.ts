/**
 * The live hub's WebSocket channel (a typed
 * channel at `/live`, with SSE the fallback): `subscribe` and `unsubscribe`
 * frames in, the hub's messages out, as `{ type, data }`.
 *
 * A socket lives on the adapter's own server, so the channel is attached to
 * the adapter (`api.live.attach(adapter)`, which `secureAdmin` calls),
 * after the API's router is mounted; the router passes an upgrade request
 * for `/live` on to it. Before the upgrade answers `101`: a browser's
 * `Origin` must be the API's own or a trusted one, the operator is
 * authenticated and `onBehalfOf` applied as on every route (`caller.ts`),
 * and an operator at their connection limit is refused (`429`). The hub asks
 * again while the socket is open.
 */
import type {
  BunHttpAdapter,
  BunRequest,
  BunResponse,
  NextFunction,
} from "@bunnery/common";
import type { LiveCursorDto } from "../contract/live";
import type { Operator, ResolvedSecurityApiOptions } from "../options";
import type { LiveHub, LiveSession } from "./hub";
import { BunRouter, BunWebSocket, defineChannel } from "@bunnery/common";
import * as A from "../analyticsSchemas";
import { LIVE_CLOSE_CODES, LIVE_LIMITS } from "../contract/live";
import {
  auditContextOf,
  auditRefusal,
  callerCheck,
  callerOf,
  checkOnBehalfOf,
} from "../caller";
import { ApiProblem } from "../problems";
import { isRecord } from "../../policy/unchecked";
import { sessionsOf } from "../sessions";

/** A resume point from `<epoch>:<seq>` (the `resume` query, or `Last-Event-ID`); `undefined` when absent or malformed. */
export function parseResume(
  text: string | undefined,
): LiveCursorDto | undefined {
  if (text === undefined) return undefined;
  const match = /^([\da-f]{1,32}):(\d{1,15})$/.exec(text);
  return match === null
    ? undefined
    : { epoch: match[1], seq: Number(match[2]) };
}

/** Whether a request asks to upgrade to a WebSocket. */
export function isUpgrade(req: BunRequest): boolean {
  return req.request.headers.get("upgrade")?.toLowerCase() === "websocket";
}

/** The live channel's contract, for the socket and the AsyncAPI document. */
export function liveChannel(path: string) {
  // `as const`, though the type parameter is `const` already: TypeScript 7's
  // declaration emit drops the nested `readonly` of a property whose value is
  // an identifier under a `const` type parameter (microsoft/TypeScript#64059),
  // and the assertion keeps it in the shipped `.d.ts`. The scripts test
  // `declarationReadonly.test.ts` fails without it.
  return defineChannel({
    path,
    receives: { subscribe: A.SubscribeFrame, unsubscribe: A.UnsubscribeFrame },
    sends: {
      subscribed: A.LiveSubscribed,
      event: A.LiveEventMessage,
      overview: A.LiveOverview,
      more: A.LiveMore,
      gap: A.LiveGap,
      ban: A.LiveBan,
      "policy.published": A.LiveControl,
      "bundle.compiled": A.LiveControl,
      "approval.created": A.LiveControl,
      "approval.decided": A.LiveControl,
      "breakGlass.used": A.LiveControl,
      "ban.changed": A.LiveControl,
    },
    replies: { subscribe: "subscribed", unsubscribe: "subscribed" },
    meta: {
      name: "liveSocket",
      description:
        "The live hub's WebSocket channel: subscribe to topics (overview, events, policy, approvals), with resume",
    },
  } as const);
}

/**
 * A router holding only the channel, for the AsyncAPI document: the live
 * socket itself is the adapter's ({@link SecurityApiLive.attach}), mounted
 * where the API is, so its path here is `/live` under the same base.
 */
export function liveDocsRouter(): BunRouter {
  const router = new BunRouter();
  // A socket that serves nothing: it only lets the route be declared.
  void new BunWebSocket({
    newInstance: false,
    getServer: () => undefined,
    router,
  });
  const channel = liveChannel("/live");
  router.ws(
    channel.path,
    channel.checks(),
    channel.handler({}),
    channel.options(),
  );
  return router;
}

/** What the hub's API object exposes as `api.live`. */
export interface SecurityApiLive {
  /** The hub. */
  readonly hub: LiveHub;
  /**
   * Registers the WebSocket channel at `<basePath>/live` on `adapter`. Call
   * it after `adapter.use(api.basePath, api.router)`. Idempotent per adapter.
   */
  readonly attach: (adapter: BunHttpAdapter) => void;
  /** After a stored event batch from `service` (`/agent/events`): its events and counters to the live topics. */
  readonly publishBatch: LiveHub["publishBatch"];
  /** After a ban changes: a no-op until the `bans:<scope>` topic lands. */
  readonly publishBan: LiveHub["publishBan"];
  /** Closes every live connection (`1001`) and stops the hub. */
  readonly close: () => void;
}

/** Who an upgrade let in, for the socket's `open`. */
const CALLERS = new WeakMap<Request, LiveCaller>();

/** Each socket's session. */
const SESSIONS = new WeakMap<object, LiveSession>();

/** Who opened a socket. */
interface LiveCaller {
  /** The operator. */
  readonly operator: Operator;
  /** Whether the host still accepts them. */
  readonly stillCaller: () => Promise<boolean>;
}

/** The socket's custom data. */
interface LiveSocketData {
  /** Who connected. */
  readonly caller: LiveCaller | undefined;
}

/** The custom data this module gave each socket, by itself: `open` reads only what it gave. */
const ISSUED = new WeakMap<object, LiveSocketData>();

/** A socket's custom data, when it is one this module gave. */
function issuedOf<TData>(data: TData): LiveSocketData | undefined {
  if (!isRecord(data)) return undefined;
  const custom = data.custom;
  return typeof custom === "object" && custom !== null
    ? ISSUED.get(custom)
    : undefined;
}

/** Whether `origin` may open a socket on a request to `req`'s host. */
function trustedOrigin(
  req: BunRequest,
  origin: string | null,
  trusted: readonly string[],
): boolean {
  // A non-browser client sends none; a browser always does on an upgrade.
  if (origin === null) return true;
  if (trusted.includes(origin)) return true;
  try {
    return new URL(origin).host === new URL(req.request.url).host;
  } catch {
    return false;
  }
}

/** `api.live`; see the module's description. */
export function createLive(
  hub: LiveHub,
  options: ResolvedSecurityApiOptions,
): SecurityApiLive {
  const path = `${options.basePath}/live`;
  const channel = liveChannel(path);
  const attached = new WeakSet<BunHttpAdapter>();
  const trusted = options.csrf === false ? [] : options.csrf.origins;

  /** Before the 101: who, from where, and room for one more. */
  const guard = async (
    req: BunRequest,
    _res: BunResponse,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!trustedOrigin(req, req.headersObj.get("origin"), trusted)) {
        throw new ApiProblem(
          403,
          "forbidden",
          "a live socket from another origin is refused",
        );
      }
      const operator = await callerOf(req, options);
      if (operator === null) {
        throw new ApiProblem(
          401,
          "unauthenticated",
          "sign in to open the live socket",
        );
      }
      try {
        // The socket only reads: its frames are subscriptions.
        checkOnBehalfOf(operator, options, false);
      } catch (error) {
        await auditRefusal(hub.plane, auditContextOf(req, operator), error, {
          route: "GET /live",
          target: {},
        });
        throw error;
      }
      await sessionsOf(hub.plane)?.check(operator);
      if (hub.sessionsOf(operator) >= LIVE_LIMITS.connectionsPerOperator) {
        throw new ApiProblem(
          429,
          "rate_limited",
          `an operator holds at most ${LIVE_LIMITS.connectionsPerOperator} live connections`,
          {
            params: {
              limit: LIVE_LIMITS.connectionsPerOperator,
            },
          },
        );
      }
      CALLERS.set(req.request, {
        operator,
        stillCaller: callerCheck(req, operator, options),
      });
      next();
    } catch (error) {
      next(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const handler = channel.handler<LiveSocketData>({
    subscribe: async (ws, data) => {
      const session = SESSIONS.get(ws);
      if (session === undefined) {
        return { topics: [], refused: [], epoch: hub.epoch, seq: hub.seq };
      }
      return await session.subscribe(data.topics, data.resume);
    },
    unsubscribe: (ws, data) => {
      const session = SESSIONS.get(ws);
      return {
        topics: session?.unsubscribe(data.topics) ?? [],
        refused: [],
        epoch: hub.epoch,
        seq: hub.seq,
      };
    },
  });
  // The channel handles frames; the session lives from open to close.
  const baseOpen = handler.open?.bind(handler);
  const baseClose = handler.close?.bind(handler);
  handler.open = (ws) => {
    void baseOpen?.(ws);
    const caller = issuedOf(ws.data)?.caller;
    if (caller === undefined) {
      ws.close(LIVE_CLOSE_CODES.accessChanged, "not authenticated");
      return;
    }
    try {
      SESSIONS.set(
        ws,
        hub.open(
          caller.operator,
          {
            send: (message) => {
              ws.send(
                JSON.stringify({ type: message.event, data: message.data }),
              );
            },
            buffered: () => ws.getBufferedAmount(),
            close: (code, reason) => {
              ws.close(code, reason);
            },
          },
          caller.stillCaller,
        ),
      );
    } catch {
      // Two upgrades raced past the guard: the limit holds at open.
      ws.close(LIVE_CLOSE_CODES.limit, "too many live connections");
    }
  };
  handler.close = (ws, code, reason) => {
    SESSIONS.get(ws)?.closedByClient();
    void baseClose?.(ws, code, reason);
  };

  const live: SecurityApiLive = {
    hub,
    attach: (adapter: BunHttpAdapter) => {
      if (attached.has(adapter)) return;
      attached.add(adapter);
      adapter.ws(
        path,
        guard,
        channel.checks(),
        handler,
        channel.options<LiveSocketData>((req) => {
          const custom = { caller: CALLERS.get(req.request) };
          ISSUED.set(custom, custom);
          return { custom };
        }),
      );
    },
    publishBatch: (service, batch) => hub.publishBatch(service, batch),
    publishBan: (ban) => hub.publishBan(ban),
    close: () => hub.close(),
  };
  return Object.freeze(live);
}
