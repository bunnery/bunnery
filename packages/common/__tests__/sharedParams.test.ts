/**
 * Each request gets its own `req.params`. The router caches a match and
 * reuses it for every request with the same signature, so binding the cached
 * object itself let one request's in-place write (`req.params.tenant = …`, a
 * pattern Express allows) reach later and concurrent requests to the same
 * path, from any client. Every case here writes in one request and reads in
 * another, over every kind of route path, a mount, a host pattern, a real
 * socket and a WebSocket upgrade; and the cached match itself is frozen, so a
 * future change that hands it out again fails here instead of leaking.
 */
import type { FetchInit } from "../lib/BunRouter";
import type { BunRequest } from "../lib/BunRequest";
import type { WebSocketClientData } from "../lib/BunWebSocket";
import type { ParamsDictionary } from "../lib/types/routeParams";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";

/** Sends `path` to an app: over a socket, or through `fetch()`. */
type Send = (path: string, init?: FetchInit) => Promise<Response>;

/** Runs `use` with `build()` behind a real server, then through `fetch()`. */
async function throughBoth(
  build: () => BunHttpAdapter,
  use: (send: Send) => Promise<void>,
): Promise<void> {
  const served = build();
  await served.listen(0);
  try {
    await use((path, init) => fetch(`${served.url}${path}`, init));
  } finally {
    await served.close();
  }
  const direct = build();
  await use((path, init) => direct.fetch(path, init));
}

/** A deep copy of params, arrays included. */
function snapshot(params: ParamsDictionary): Record<string, unknown> {
  return structuredClone({ ...params }) as Record<string, unknown>;
}

/**
 * Changes `params` in place every way a handler could: each value
 * overwritten, each array pushed to, a key added.
 */
function scribble(params: ParamsDictionary): void {
  const record = params as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (Array.isArray(value)) {
      (value as string[]).push("scribbled");
    } else {
      record[key] = "scribbled";
    }
  }
  record.injected = "scribbled";
}

/** A route path, a URL it matches, and the params that match gives. */
const SHAPES: [path: string, url: string, params: Record<string, unknown>][] = [
  ["/plain", "/plain", {}],
  ["/r/:id", "/r/7", { id: "7" }],
  ["/two/:a/:b", "/two/x/y", { a: "x", b: "y" }],
  ["/opt{/:x}", "/opt/1", { x: "1" }],
  ["/opt2{/:x}", "/opt2", {}],
  ["/w/*rest", "/w/a/b", { rest: ["a", "b"] }],
  ["/ow{/*rest}", "/ow/a", { rest: ["a"] }],
  ["/bare/*", "/bare/a/b", { "0": "a/b" }],
  ["/legacy/:x?", "/legacy/1", { x: "1" }],
  ["/re/:id(\\d+)", "/re/5", { id: "5" }],
  ["/enc/:name", "/enc/a%20b", { name: "a b" }],
];

describe("req.params is the request's own", () => {
  for (const [path, url, params] of SHAPES) {
    it(`${path}: a write in place never reaches the next request`, async () => {
      const router = new BunRouter();
      const bound: ParamsDictionary[] = [];
      router.get(path, (req, res) => {
        bound.push(req.params);
        const seen = snapshot(req.params);
        scribble(req.params);
        res.json(seen);
      });
      for (let i = 0; i < 3; i++) {
        expect(await (await router.fetch(url)).json()).toEqual(params);
      }
      expect(new Set(bound).size).toBe(3);
    });
  }

  it("holds through a mounted router, for the mount's params and the route's", async () => {
    const router = new BunRouter();
    const users = new BunRouter<"/users/:uid">();
    users.get("/posts/:pid", (req, res) => {
      const seen = snapshot(req.params);
      scribble(req.params);
      res.json(seen);
    });
    router.use("/users/:uid", users);
    const first = await (await router.fetch("/users/1/posts/2")).json();
    expect(first).toMatchObject({ pid: "2" });
    expect(await (await router.fetch("/users/1/posts/2")).json()).toEqual(
      first,
    );
  });

  it("holds for a host pattern's params", async () => {
    const router = new BunRouter({ host: ":tenant.example.test" });
    router.get("/who", (req, res) => {
      const seen = snapshot(req.params);
      scribble(req.params);
      res.json(seen);
    });
    for (let i = 0; i < 2; i++) {
      const answer = await router.fetch(
        new Request("http://acme.example.test/who"),
      );
      expect(await answer.json()).toEqual({ tenant: "acme" });
    }
  });

  it("holds for two requests in flight at once: neither sees the other's write", async () => {
    // A guard sets the tenant from a header, as on Express. Client A's
    // request writes and then waits; client B's, with no header, runs to the
    // end meanwhile and must read the tenant from its own path.
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const router = new BunRouter();
    router.get(
      "/reports/:tenant",
      async (req: BunRequest, _res, next) => {
        const tenant = req.get("x-tenant");
        if (tenant !== null) {
          req.params.tenant = tenant;
          await gate;
        }
        next();
      },
      (req, res) => res.json({ tenant: req.params.tenant }),
    );
    const a = router.fetch("/reports/public", {
      headers: { "x-tenant": "acme" },
    });
    await Bun.sleep(5);
    const b = await (await router.fetch("/reports/public")).json();
    open();
    expect(b).toEqual({ tenant: "public" });
    expect(await (await a).json()).toEqual({ tenant: "acme" });
    expect(await (await router.fetch("/reports/public")).json()).toEqual({
      tenant: "public",
    });
  });

  it("keeps Express's sharing within one route: a middleware's write reaches its handler", async () => {
    const router = new BunRouter();
    router.get(
      "/items/:id",
      (req, _res, next) => {
        req.params.id = `item-${String(req.params.id)}`;
        next();
      },
      (req, res) => res.json(req.params),
    );
    for (let i = 0; i < 2; i++) {
      expect(await (await router.fetch("/items/3")).json()).toEqual({
        id: "item-3",
      });
    }
  });

  it("holds on an adapter, over a socket and through fetch()", async () => {
    await throughBoth(
      () => {
        const app = new BunHttpAdapter();
        app.get(
          "/reports/:tenant",
          (req, _res, next) => {
            const tenant = req.get("x-tenant");
            if (tenant !== null) {
              req.params.tenant = tenant;
            }
            next();
          },
          (req, res) => res.json({ tenant: req.params.tenant }),
        );
        return app;
      },
      async (send) => {
        const a = await send("/reports/public", {
          headers: { "x-tenant": "acme" },
        });
        expect(await a.json()).toEqual({ tenant: "acme" });
        const b = await send("/reports/public");
        expect(await b.json()).toEqual({ tenant: "public" });
      },
    );
  });

  it("holds for a WebSocket upgrade hook", async () => {
    const adapter = new BunHttpAdapter();
    const seen: unknown[] = [];
    const opened: WebSocketClientData[] = [];
    adapter.ws(
      "/rooms/:room",
      {
        open: (ws: { data: WebSocketClientData }) => {
          opened.push(ws.data);
        },
        message: () => {},
      },
      {
        onUpgrade: (req) => {
          seen.push(snapshot(req.params));
          scribble(req.params);
          return {};
        },
      },
    );
    const server = await adapter.listen(0);
    try {
      for (let i = 0; i < 2; i++) {
        const before = opened.length;
        const client = new WebSocket(
          `ws://127.0.0.1:${server.port}/rooms/lobby`,
        );
        await new Promise<void>((resolve, reject) => {
          client.addEventListener("open", () => resolve(), { once: true });
          client.addEventListener("error", () => reject(new Error("refused")));
        });
        const deadline = Date.now() + 2000;
        while (opened.length === before && Date.now() < deadline) {
          await Bun.sleep(5);
        }
        client.close();
      }
    } finally {
      await adapter.close();
    }
    expect(seen).toEqual([{ room: "lobby" }, { room: "lobby" }]);
  });
});

describe("the cached match is never handed out writable", () => {
  for (const [path, url] of SHAPES) {
    it(`${path}: its params are frozen`, () => {
      const router = new BunRouter();
      router.get(path, (_req, res) => res.end());
      const layers = router.getMatchedLayers({
        requestHost: "localhost",
        requestMethod: "GET",
        requestUrl: url,
      });
      expect(layers.length).toBeGreaterThan(0);
      for (const layer of layers) {
        expect(Object.isFrozen(layer.matched.params)).toBe(true);
        expect(Object.isFrozen(layer.matched.subdomains)).toBe(true);
      }
    });
  }
});
