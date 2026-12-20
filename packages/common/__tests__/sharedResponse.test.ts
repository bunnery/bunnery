/**
 * A `Response` handed to `res.send()` (or returned from a `returns()`
 * handler) is sent as a copy of the request's own: the given object is never
 * changed. An app may keep one in a constant (a fixed 403, an empty 204) and
 * send it from every request; the headers a request sets (`res.cookie()`,
 * `res.set()`), and what edits the response afterwards (`compression()`'s
 * `Vary`, a before-write hook), go on that request's copy alone. Every case
 * sends from two requests and checks that the second carries only its own
 * headers, over a real socket and through `fetch()`, and that the constant
 * is as it was built.
 */
import type { FetchInit } from "../lib/BunRouter";
import type { RouterErrorMiddlewareHandler } from "../lib/types/general";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunResponse } from "../lib/BunResponse";
import { BunRouter } from "../lib/BunRouter";
import { compression } from "../lib/compression";
import { returns } from "../lib/returnValues";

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

/** Every header of `response`, as `[name, value]` pairs. */
function headersOf(response: Response): [string, string][] {
  return [...response.headers];
}

/**
 * A middleware giving each request its own cookie and id, from the
 * `x-user` header: what a session layer does.
 */
function perRequest(app: BunRouter | BunHttpAdapter): void {
  app.use((req, res, next) => {
    const user = req.getHeader("x-user");
    if (typeof user === "string") {
      res.cookie("session", `session-of-${user}`);
    }
    res.set(
      "X-Request-Id",
      `id-of-${typeof user === "string" ? user : "nobody"}`,
    );
    next();
  });
}

/** What the client of one request saw. */
async function seen(response: Response) {
  return {
    status: response.status,
    cookies: response.headers.getSetCookie(),
    id: response.headers.get("x-request-id"),
  };
}

describe("a Response sent by several requests", () => {
  it("router.fetch(): each request's headers go on its own copy", async () => {
    const DENIED = new Response(null, { status: 403 });
    const router = new BunRouter();
    perRequest(router);
    router.get("/admin", (_req, res) => res.send(DENIED));

    const alice = await seen(
      await router.fetch("/admin", { headers: { "x-user": "alice" } }),
    );
    const anonymous = await seen(await router.fetch("/admin"));
    expect(alice).toEqual({
      status: 403,
      cookies: ["session=session-of-alice; Path=/; SameSite=Lax"],
      id: "id-of-alice",
    });
    expect(anonymous).toEqual({ status: 403, cookies: [], id: "id-of-nobody" });
    expect(headersOf(DENIED)).toEqual([]);
  });

  it("holds on an adapter, over a socket and through fetch()", async () => {
    await throughBoth(
      () => {
        const DENIED = new Response(null, {
          status: 403,
          headers: { "x-fixed": "kept" },
        });
        const app = new BunHttpAdapter();
        perRequest(app);
        app.get("/admin", (_req, res) => res.send(DENIED));
        app.get("/constant", (_req, res) =>
          res.json({ headers: headersOf(DENIED) }),
        );
        return app;
      },
      async (send) => {
        const alice = await send("/admin", { headers: { "x-user": "alice" } });
        const anonymous = await send("/admin");
        expect(await seen(alice)).toEqual({
          status: 403,
          cookies: ["session=session-of-alice; Path=/; SameSite=Lax"],
          id: "id-of-alice",
        });
        expect(await seen(anonymous)).toEqual({
          status: 403,
          cookies: [],
          id: "id-of-nobody",
        });
        expect(anonymous.headers.get("x-fixed")).toBe("kept");
        expect(await (await send("/constant")).json()).toEqual({
          headers: [["x-fixed", "kept"]],
        });
      },
    );
  });

  it("holds for two requests in flight at once", async () => {
    const DENIED = new Response(null, { status: 403 });
    const router = new BunRouter();
    perRequest(router);
    router.get("/admin", async (req, res) => {
      await Bun.sleep(req.get("x-user") === "alice" ? 15 : 0);
      res.send(DENIED);
    });
    const [alice, bob] = await Promise.all(
      ["alice", "bob"].map(async (user) =>
        seen(await router.fetch("/admin", { headers: { "x-user": user } })),
      ),
    );
    expect(alice.cookies).toEqual([
      "session=session-of-alice; Path=/; SameSite=Lax",
    ]);
    expect(bob.cookies).toEqual([
      "session=session-of-bob; Path=/; SameSite=Lax",
    ]);
    expect([alice.id, bob.id]).toEqual(["id-of-alice", "id-of-bob"]);
  });

  it("holds for a Response a returns() handler returns", async () => {
    const DENIED = new Response(null, { status: 403 });
    const router = new BunRouter();
    perRequest(router);
    router.get(
      "/admin",
      returns(() => DENIED),
    );
    await router.fetch("/admin", { headers: { "x-user": "alice" } });
    const anonymous = await seen(await router.fetch("/admin"));
    expect(anonymous).toEqual({ status: 403, cookies: [], id: "id-of-nobody" });
    expect(headersOf(DENIED)).toEqual([]);
  });

  it("compression()'s Vary goes on the copy, never on the constant", async () => {
    await throughBoth(
      () => {
        const app = new BunHttpAdapter();
        const DENIED = new Response(null, {
          status: 403,
          headers: { "content-type": "text/plain" },
        });
        app.use(compression({ threshold: 0 }));
        app.get("/admin", (_req, res) => res.send(DENIED));
        app.get("/constant", (_req, res) =>
          res.json({ headers: headersOf(DENIED) }),
        );
        return app;
      },
      async (send) => {
        for (let i = 0; i < 2; i++) {
          const answer = await send("/admin");
          expect(answer.headers.get("vary")).toBe("Accept-Encoding");
        }
        expect(await (await send("/constant")).json()).toEqual({
          headers: [["content-type", "text/plain"]],
        });
      },
    );
  });

  it("a before-write hook's header goes on the copy, never on the constant", async () => {
    await throughBoth(
      () => {
        const app = new BunHttpAdapter();
        const DENIED = new Response(null, { status: 403 });
        app.addBeforeWriteHook(({ req, response }) => {
          const user = req?.getHeader("x-user");
          if (typeof user === "string") {
            response.headers.set("x-checked-for", user);
          }
        });
        app.get("/admin", (_req, res) => res.send(DENIED));
        app.get("/constant", (_req, res) =>
          res.json({ headers: headersOf(DENIED) }),
        );
        return app;
      },
      async (send) => {
        const alice = await send("/admin", { headers: { "x-user": "alice" } });
        expect(alice.headers.get("x-checked-for")).toBe("alice");
        const anonymous = await send("/admin");
        expect(anonymous.headers.get("x-checked-for")).toBeNull();
        expect(await (await send("/constant")).json()).toEqual({
          headers: [],
        });
      },
    );
  });

  it("a BunResponse passed to send() is left as it was produced", async () => {
    const router = new BunRouter();
    perRequest(router);
    let inner: Response | undefined;
    router.get("/admin", async (req, res) => {
      const other = new BunResponse(req);
      other.status(403).send("no");
      inner = await other.getNativeResponse();
      res.send(other);
    });
    const alice = await router.fetch("/admin", {
      headers: { "x-user": "alice" },
    });
    expect(alice.status).toBe(403);
    expect(await alice.text()).toBe("no");
    expect(alice.headers.getSetCookie()).toEqual([
      "session=session-of-alice; Path=/; SameSite=Lax",
    ]);
    expect(inner?.headers.getSetCookie()).toEqual([]);
    expect(inner?.headers.get("x-request-id")).toBeNull();
  });
});

describe("what a passed-through Response carries", () => {
  it("every Set-Cookie line the request set, when the Response has none", async () => {
    const router = new BunRouter();
    router.get("/", (_req, res) => {
      res.cookie("a", "1");
      res.cookie("b", "2");
      res.send(new Response("x"));
    });
    const answer = await router.fetch("/");
    expect(answer.headers.getSetCookie()).toEqual([
      "a=1; Path=/; SameSite=Lax",
      "b=2; Path=/; SameSite=Lax",
    ]);
  });

  it("its reason, through fetch()", async () => {
    const router = new BunRouter();
    router.get("/", (_req, res) =>
      res.send(new Response(null, { status: 403, statusText: "Not Today" })),
    );
    expect((await router.fetch("/")).statusText).toBe("Not Today");
  });

  it("its own header over the request's of the same name", async () => {
    const router = new BunRouter();
    router.get("/", (_req, res) => {
      res.cookie("a", "1");
      res.set("x-kind", "request");
      res.send(
        new Response("x", {
          headers: { "set-cookie": "z=9", "x-kind": "response" },
        }),
      );
    });
    const answer = await router.fetch("/");
    expect(answer.headers.getSetCookie()).toEqual(["z=9"]);
    expect(answer.headers.get("x-kind")).toBe("response");
  });

  it("its status and body; served, a sized body keeps its Content-Length", async () => {
    const file = Bun.file(import.meta.path);
    const size = file.size;
    const app = new BunHttpAdapter();
    app.get("/text", (_req, res) =>
      res.send(new Response("hello", { status: 201 })),
    );
    app.get("/file", (_req, res) => res.send(new Response(file)));
    app.get("/stream", (_req, res) =>
      res.send(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("streamed"));
              controller.close();
            },
          }),
        ),
      ),
    );
    await app.listen(0);
    try {
      const text = await fetch(`${app.url}/text`);
      expect([text.status, await text.text()]).toEqual([201, "hello"]);
      expect(text.headers.get("content-length")).toBe("5");
      const sent = await fetch(`${app.url}/file`);
      expect(sent.headers.get("content-length")).toBe(String(size));
      expect((await sent.arrayBuffer()).byteLength).toBe(size);
      expect(await (await fetch(`${app.url}/stream`)).text()).toBe("streamed");
    } finally {
      await app.close();
    }
    const direct = new BunHttpAdapter();
    direct.get("/text", (_req, res) =>
      res.send(new Response("hello", { status: 201 })),
    );
    const text = await direct.fetch("/text");
    expect([text.status, await text.text()]).toEqual([201, "hello"]);
  });

  it("a Response with a body is sent once: a second send is an error for the error handlers", async () => {
    const ONCE = new Response("only once");
    const router = new BunRouter();
    const errors: string[] = [];
    router.get("/", (_req, res) => res.send(ONCE));
    router.use(((err, _req, res, _next) => {
      errors.push((err as Error).message);
      res.status(500).send("handled");
    }) satisfies RouterErrorMiddlewareHandler);
    expect(await (await router.fetch("/")).text()).toBe("only once");
    const second = await router.fetch("/");
    expect([second.status, await second.text()]).toEqual([500, "handled"]);
    expect(errors).toEqual([
      "res.send() was given a Response whose body was already read or sent; a body can be sent once, so build a new Response for each request.",
    ]);
  });
});
