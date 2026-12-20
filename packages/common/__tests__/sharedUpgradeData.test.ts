/**
 * Each WebSocket connection gets its own `ws.data`, nested plain data
 * included. The router-wide `webSocketUpgradeData` is one object every
 * upgrade layers in, and a per-request `res.webSocketUpgradeData` may hold an
 * app's constant; a one-level spread put the same nested objects
 * (`custom: { session: {} }`) on every connection's data, so one
 * connection's write (`ws.data.custom.session.user = …`) was read by the
 * next. Every case here opens two connections, writes in the first and reads
 * in the second, over a `ws()` route and a bare `res.upgradeToWebsocket()`.
 */
import type { ServerWebSocket } from "bun";
import type { WebSocketClientData } from "../lib/BunWebSocket";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { copyUpgradeData } from "../lib/utils/wsUpgrade";

/** The data these tests put under `custom`. */
interface Custom {
  session: { user?: string };
  rooms: string[];
}

/** A socket as the adapter's `open` event hands it over. */
type Socket = ServerWebSocket<WebSocketClientData<Custom>>;

/**
 * Opens a connection to `path` on `adapter`, waits for the server's side,
 * and returns it with the client.
 */
async function connect(
  adapter: BunHttpAdapter<Custom>,
  opened: Socket[],
  path: string,
): Promise<{ client: WebSocket; socket: Socket }> {
  const before = opened.length;
  const client = new WebSocket(
    `ws://127.0.0.1:${adapter.listeningPort}${path}`,
  );
  await new Promise<void>((resolve, reject) => {
    client.addEventListener("open", () => resolve(), { once: true });
    client.addEventListener("error", () => reject(new Error("no upgrade")), {
      once: true,
    });
  });
  const deadline = Date.now() + 2000;
  while (opened.length === before && Date.now() < deadline) {
    await Bun.sleep(5);
  }
  const socket = opened[before];
  if (socket === undefined) {
    throw new Error(`no open event for ${path}`);
  }
  return { client, socket };
}

/**
 * Serves `adapter`, opens two connections to `path`, writes in the first
 * connection's data the way a handler does on login, and returns what the
 * second one's data then holds.
 */
async function secondAfterFirstWrites(
  adapter: BunHttpAdapter<Custom>,
  path: string,
): Promise<{ first: Socket; second: Socket }> {
  const opened: Socket[] = [];
  adapter.webSocketAdapter.on("open", (socket) => {
    opened.push(socket);
  });
  await adapter.listen(0);
  const clients: WebSocket[] = [];
  try {
    const first = await connect(adapter, opened, path);
    clients.push(first.client);
    first.socket.data.custom.session.user = "alice";
    first.socket.data.custom.rooms.push("alice-only");
    const second = await connect(adapter, opened, path);
    clients.push(second.client);
    return { first: first.socket, second: second.socket };
  } finally {
    for (const client of clients) client.close();
    await adapter.close();
  }
}

/** A fresh layer of nested plain data. */
function layer(): { custom: Custom } {
  return { custom: { session: {}, rooms: ["lobby"] } };
}

describe("the router-wide webSocketUpgradeData", () => {
  it("ws(): a connection's write to its nested data never reaches the next", async () => {
    const adapter = new BunHttpAdapter<Custom>(0);
    const defaults = layer();
    adapter.webSocketUpgradeData = defaults;
    adapter.ws("/chat", { message: () => undefined });
    const { first, second } = await secondAfterFirstWrites(adapter, "/chat");
    expect(first.data.custom).toEqual({
      session: { user: "alice" },
      rooms: ["lobby", "alice-only"],
    });
    expect(second.data.custom).toEqual({ session: {}, rooms: ["lobby"] });
    expect(adapter.webSocketUpgradeData).toEqual(layer());
    expect(defaults).toEqual(layer());
  });

  it("a bare res.upgradeToWebsocket(): the same", async () => {
    const adapter = new BunHttpAdapter<Custom>(0);
    adapter.webSocketUpgradeData = layer();
    adapter.get("/bare", (_req, res) => res.upgradeToWebsocket());
    const { second } = await secondAfterFirstWrites(adapter, "/bare");
    expect(second.data.custom).toEqual({ session: {}, rooms: ["lobby"] });
    expect(adapter.webSocketUpgradeData).toEqual(layer());
  });
});

describe("a per-request webSocketUpgradeData holding a constant", () => {
  for (const [kind, route] of [
    ["ws()", "/chat"],
    ["a bare res.upgradeToWebsocket()", "/bare"],
  ] as const) {
    it(`${kind}: each connection gets its own copy`, async () => {
      const adapter = new BunHttpAdapter<Custom>(0);
      const SHARED = layer();
      adapter.use((_req, res, next) => {
        res.webSocketUpgradeData = SHARED;
        next();
      });
      adapter.ws("/chat", { message: () => undefined });
      adapter.get("/bare", (_req, res) => res.upgradeToWebsocket());
      const { second } = await secondAfterFirstWrites(adapter, route);
      expect(second.data.custom).toEqual({ session: {}, rooms: ["lobby"] });
      expect(SHARED).toEqual(layer());
    });
  }
});

describe("what the copy keeps shared", () => {
  it("a class instance, a Map and a function stay the objects given", async () => {
    class Registry {
      readonly members = new Set<string>();
    }
    const registry = new Registry();
    const rooms = new Map<string, number>();
    const notify = (): void => undefined;
    const adapter = new BunHttpAdapter<Custom>(0);
    adapter.webSocketUpgradeData = {
      custom: { ...layer().custom, registry, byRoom: rooms, notify },
    };
    adapter.ws("/chat", { message: () => undefined });
    const { first, second } = await secondAfterFirstWrites(adapter, "/chat");
    for (const socket of [first, second]) {
      const custom = socket.data.custom as Custom & {
        registry: Registry;
        byRoom: Map<string, number>;
        notify: () => void;
      };
      expect(custom.registry).toBe(registry);
      expect(custom.byRoom).toBe(rooms);
      expect(custom.notify).toBe(notify);
    }
    expect(second.data.custom.session).toEqual({});
  });
});

describe("copyUpgradeData", () => {
  it("copies plain objects and arrays at every depth", () => {
    const given = { a: { b: { c: [1, { d: 2 }] } }, e: [[3]] };
    const copy = copyUpgradeData(given);
    expect(copy).toEqual(given);
    expect(copy).not.toBe(given);
    expect(copy?.a).not.toBe(given.a);
    expect(copy?.a.b.c).not.toBe(given.a.b.c);
    expect(copy?.a.b.c[1]).not.toBe(given.a.b.c[1]);
    expect(copy?.e[0]).not.toBe(given.e[0]);
  });

  it("keeps a null prototype, symbol keys, and a cycle as a cycle", () => {
    const key = Symbol("k");
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, {
      x: 1,
    });
    const given: Record<PropertyKey, unknown> = { bare, [key]: { y: 2 } };
    given.self = given;
    const copy = copyUpgradeData(given) as Record<PropertyKey, unknown>;
    expect(Object.getPrototypeOf(copy.bare)).toBeNull();
    expect(copy.bare).not.toBe(bare);
    expect(copy[key]).toEqual({ y: 2 });
    expect(copy[key]).not.toBe(given[key]);
    expect(copy.self).toBe(copy);
  });

  it("keeps anything that is not plain data as it is", () => {
    const date = new Date(0);
    const headers = new Headers({ a: "1" });
    const given = { date, headers, list: new Set([1]) };
    const copy = copyUpgradeData(given);
    expect(copy?.date).toBe(date);
    expect(copy?.headers).toBe(headers);
    expect(copy?.list).toBe(given.list);
  });

  it("passes undefined through", () => {
    expect(copyUpgradeData(undefined)).toBeUndefined();
  });
});
