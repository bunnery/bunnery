/**
 * Which calls `encryptRoutes()` encrypts, what it refuses at start-up or
 * before sending, and what the middleware around it can and cannot do. In
 * every refusal nothing has left: `sent` holds each request as it was sent.
 */
import type { ClientConfig, ClientMiddleware } from "@bunnery/client";
import type { EncryptedResponse, Encryptor } from "../lib";
import type { Routes } from "./clientHelpers";
import { Buffer } from "node:buffer";
import { createClient, TimeoutError } from "@bunnery/client";
import { sse } from "@bunnery/client/sse";
import { describe, expect, it } from "bun:test";
import { createEncryptor, DecryptionError, PlaintextReplyError } from "../lib";
import { encryptRoutes } from "../lib/client";
import { MEDIA_TYPE, MESSAGE_HEADER } from "../lib/format";
import { encryptorFor, makeShop, REPLY, SECRET } from "./clientHelpers";
import { pair } from "./helpers";

/** The routes the tests encrypt, unless they say otherwise. */
const ROUTES = [
  "POST /payments/:id",
  "PUT /cards/:id",
  "GET /me",
  "GET /events",
  "GET /lines",
] as const satisfies (keyof Routes)[];

/** A shop, a client of it in process, and what the client sent. */
function shopWith(
  options: {
    /** What encrypts. Default: the shop's own key, for {@link ROUTES}. */
    secure?: (encryptor: Encryptor) => ClientMiddleware;
    /** Middleware before it. */
    before?: ClientMiddleware[];
    /** Middleware after it. */
    after?: ClientMiddleware[];
    /** Changes a request on its way. */
    change?: (request: Request) => Request;
    /** Changes a reply on its way. */
    answer?: (reply: Response) => Response | Promise<Response>;
    /** Where the key comes from. */
    encryptor?: (publicKey: string) => Encryptor;
    /** The rest of the client's configuration. */
    config?: Pick<ClientConfig<Routes>, "retry" | "timeout">;
  } = {},
) {
  const shop = makeShop();
  const {
    secure = (encryptor) => encryptRoutes(encryptor, { routes: ROUTES }),
    before = [],
    after = [],
    change = (request) => request,
    answer = (reply) => reply,
    encryptor = encryptorFor,
  } = options;
  const sent: { line: string; headers: Headers; body: string }[] = [];
  const api = createClient<Routes>({
    baseUrl: "http://shop.test/v1",
    retry: false,
    ...options.config,
    middleware: [...before, secure(encryptor(shop.publicKey)), ...after],
    fetch: async (request) => {
      sent.push({
        line: `${request.method} ${new URL(request.url).pathname}`,
        headers: new Headers(request.headers),
        body: Buffer.from(await request.clone().arrayBuffer()).toString(
          "latin1",
        ),
      });
      return answer(await shop.adapter.fetch(change(request)));
    },
  });
  /** The client without its types, as JavaScript sees it. */
  const loose = api as unknown as {
    request: (key: string, options?: object) => Promise<{ status: number }>;
  };
  return { ...shop, api, loose, sent };
}

/** What `promise` rejects with. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => error,
  );

const pay = { params: { id: "7" }, body: { card: SECRET } };

describe("the routes", () => {
  it("are the listed ones, under a base URL with a path, with their params", async () => {
    const { api, sent } = shopWith();
    const paid = await api.post("/payments/:id", pay);
    expect(paid).toMatchObject({
      status: 200,
      data: { id: "7", card: SECRET },
    });
    expect((paid.response as EncryptedResponse).encrypted).toBe(true);
    expect(sent.map(({ line }) => line)).toEqual(["POST /v1/payments/7"]);
    expect(sent[0].headers.get("content-type")).toBe(MEDIA_TYPE);
    expect(sent[0].body).not.toContain(SECRET);
  });

  it("are the manifest's and the listed ones together", async () => {
    const manifest = {
      "POST /payments/:id": { encrypted: true },
      "PUT /cards/:id": {},
      "GET /me": { encrypted: false },
      "POST /open": {},
    };
    const { api, sent } = shopWith({
      secure: (encryptor) =>
        encryptRoutes(encryptor, { manifest, routes: ["PUT /cards/:id"] }),
    });
    await api.post("/payments/:id", pay);
    await api.put("/cards/:id", pay);
    await api.get("/me");
    expect(sent.map(({ headers }) => headers.get("content-type"))).toEqual([
      MEDIA_TYPE,
      MEDIA_TYPE,
      null,
    ]);
    // Control: in plain text, with nothing to say it is encrypted.
    expect(sent[2].headers.has(MESSAGE_HEADER)).toBe(false);
  });

  it("answer HEAD as their GET does, and any spelling of the method", async () => {
    const { loose, sent } = shopWith();
    expect((await loose.request("HEAD /me")).status).toBe(200);
    expect((await loose.request("get /me")).status).toBe(200);
    for (const { headers } of sent)
      expect(headers.has(MESSAGE_HEADER)).toBe(true);
    expect(sent.map(({ line }) => line)).toEqual(["HEAD /v1/me", "GET /v1/me"]);
  });

  it("called by their address, and not by their key, are refused before anything is sent", async () => {
    const { loose, sent } = shopWith();
    for (const key of [
      "POST /payments/42",
      "POST /Payments/42/",
      "POST /payments/42?note=1",
      "POST /payments/:ident",
      "PUT /cards/a%20b",
      "GET /ME",
      "HEAD /Me",
    ]) {
      const error = await failureOf(
        loose.request(key, { ...pay, params: { ident: 1 } }),
      );
      expect(error).toBeInstanceOf(TypeError);
      expect(String(error)).toContain("was not sent");
      expect(String(error)).not.toContain(SECRET);
    }
    expect(sent).toEqual([]);
    // Control: a route that is no encrypted one's address goes through.
    for (const key of [
      "POST /open",
      "POST /payments",
      "POST /payments/42/refund",
      "GET /payments/42",
      "POST /admin/payments/42",
    ])
      await loose.request(key, { body: { text: "x" } }).catch(() => {});
    expect(sent).toHaveLength(5);
  });

  it("can have a plain neighbour, when the manifest knows it", async () => {
    const routes = ["GET /:page"] as const;
    const alone = shopWith({
      secure: (encryptor) => encryptRoutes(encryptor, { routes }),
    });
    expect(await failureOf(alone.loose.request("GET /me"))).toBeInstanceOf(
      TypeError,
    );
    const known = shopWith({
      secure: (encryptor) =>
        encryptRoutes(encryptor, {
          routes,
          manifest: { "GET /:page": {}, "GET /me": {} },
        }),
    });
    await known.loose.request("GET /me");
    expect(known.sent[0].headers.has(MESSAGE_HEADER)).toBe(false);
  });

  it("are told from others in every form a path has", async () => {
    const matches = async (route: string, path: string): Promise<boolean> => {
      const { loose, sent } = shopWith({
        secure: (encryptor) => encryptRoutes(encryptor, { routes: [route] }),
      });
      const error = await failureOf(
        loose.request(`GET ${path}`, { params: { id: 1 } }),
      );
      // Refused for its address, or the route itself, which is encrypted.
      return (
        String(error).includes("was not sent") ||
        (sent[0]?.headers.has(MESSAGE_HEADER) ?? false)
      );
    };
    for (const [route, yes, no] of [
      ["GET /a/:id?", ["/a", "/a/1"], ["/a/1/2", "/ab"]],
      ["GET /a{/:b}/c", ["/a/c", "/a/1/c"], ["/a/1/2/c"]],
      ["GET /files/*path", ["/files/a/b.txt"], ["/files"]],
      ["GET /a/:id(\\d+(?:x|y))", ["/a/1x"], ["/a"]],
      ['GET /a/:"the id".json', ["/a/1.json"], ["/a/1xjson"]],
      ["GET /a.b/\\:id", ["/a.b/:id"], ["/aXb/:id", "/a.b/1"]],
      ["GET /a/:from-:to", ["/a/1-2"], ["/a/1"]],
      ["GET /", ["/"], ["/a"]],
    ] as const) {
      for (const path of yes)
        expect([route, path, await matches(route, path)]).toEqual([
          route,
          path,
          true,
        ]);
      for (const path of no)
        expect([route, path, await matches(route, path)]).toEqual([
          route,
          path,
          false,
        ]);
    }
  });
});

describe("a mistake at start-up", () => {
  const encryptor = encryptorFor(pair().publicKey);

  it("a route that is not in the manifest is refused: it would go in plain text", () => {
    const manifest = { "POST /payments": {}, "GET /me": { encrypted: true } };
    expect(() =>
      // @ts-expect-error the manifest's type refuses it too
      encryptRoutes(encryptor, { manifest, routes: ["POST /paymets"] }),
    ).toThrow(
      new TypeError(
        'routes has "POST /paymets", which is not a route of the manifest',
      ),
    );
    encryptRoutes(encryptor, { manifest, routes: ["POST /payments"] }); // control
  });

  it("a route the route map does not have does not compile", () => {
    encryptRoutes<keyof Routes>(encryptor, { routes: ["GET /me"] });
    // @ts-expect-error a misspelt route
    encryptRoutes<keyof Routes>(encryptor, { routes: ["GET /mee"] });
  });

  it("a key without a method, or with one in lower case, is refused", () => {
    for (const route of [
      "/payments",
      "post /payments",
      "POST",
      "POST payments",
    ])
      expect(() => encryptRoutes(encryptor, { routes: [route] })).toThrow(
        'routes must hold keys like "POST /payments"',
      );
  });

  it("nothing to encrypt is refused: a manifest from before the routes were encrypted", () => {
    const manifest = { "POST /payments": { operationId: "pay" } };
    for (const options of [{}, { manifest }, { manifest: {}, routes: [] }])
      expect(() => encryptRoutes(encryptor, options)).toThrow(
        "encryptRoutes() has no route to encrypt",
      );
  });

  it("anything but an encryptor is refused", () => {
    for (const wrong of [undefined, null, {}, "bxp1.x"])
      expect(() =>
        encryptRoutes(wrong as unknown as Encryptor, { routes: ["GET /"] }),
      ).toThrow("encryptRoutes() takes what createEncryptor() returns");
  });
});

describe("the middleware around it", () => {
  it("before it sees the plain request and the plain reply, and its own request again", async () => {
    const seen: unknown[] = [];
    const { api } = shopWith({
      before: [
        async (ctx, next) => {
          const own = ctx.request;
          seen.push(await own.clone().json());
          const response = await next();
          seen.push(await response.clone().json(), ctx.request === own);
          return response;
        },
      ],
    });
    await api.post("/payments/:id", pay);
    expect(seen).toEqual([
      { card: SECRET },
      { id: "7", card: SECRET, reply: REPLY },
      true,
    ]);
  });

  it("before it may change the request, which is then what is encrypted", async () => {
    const { api, sent } = shopWith({
      before: [
        (ctx, next) => {
          ctx.request = new Request(`${ctx.request.url}?note=1`, {
            method: "POST",
            headers: ctx.request.headers,
            body: JSON.stringify({ card: `${SECRET}-changed` }),
          });
          return next();
        },
      ],
    });
    expect(await api.post("/payments/:id", pay)).toMatchObject({
      data: { card: `${SECRET}-changed` },
    });
    expect(sent[0].body).not.toContain(SECRET);
  });

  it("after it may set headers, and cannot replace the request: nothing is sent", async () => {
    const header: ClientMiddleware = (ctx, next) => {
      ctx.request.headers.set("x-trace", "1");
      return next();
    };
    const replace: ClientMiddleware = (ctx, next) => {
      ctx.request = new Request(ctx.request, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ctx.options.body),
      });
      return next();
    };
    const traced = shopWith({ after: [header] });
    expect((await traced.api.post("/payments/:id", pay)).status).toBe(200);
    expect(traced.sent[0].headers.get("x-trace")).toBe("1");

    // As the client's, and as the call's, which is always after the client's.
    for (const { api, sent } of [shopWith({ after: [replace] }), shopWith()]) {
      const error = await failureOf(
        api.post("/payments/:id", { ...pay, middleware: [replace] }),
      );
      expect(error).toBeInstanceOf(TypeError);
      expect(String(error)).toContain("put it before encryptRoutes()");
      expect(sent).toEqual([]);
    }
    // Control: the same middleware on a route that is not encrypted.
    const open = shopWith({ after: [replace] });
    await open.api.post("/open", { body: { text: SECRET } });
    expect(open.sent[0].body).toContain(SECRET);
  });

  it("may send a request again, each time as another message", async () => {
    const twice: ClientMiddleware = async (ctx, next) => {
      const { method, url, headers } = ctx.request;
      const body = await ctx.request.text();
      for (let attempt = 0; ; attempt++) {
        ctx.request = new Request(url, { method, headers, body });
        const response = await next();
        if (attempt === 1) return response;
      }
    };
    const { api, cards, sent } = shopWith({ before: [twice] });
    expect(await api.post("/payments/:id", pay)).toMatchObject({
      data: { card: SECRET },
    });
    expect(cards).toEqual([SECRET, SECRET]);
    expect(sent[0].body).not.toBe(sent[1].body);
  });

  it("that has read the body is an error: Bun would send an empty one", async () => {
    const read =
      (clone: boolean): ClientMiddleware =>
      async (ctx, next) => {
        await (clone ? ctx.request.clone() : ctx.request).text();
        return next();
      };
    const used = shopWith({ before: [read(false)] });
    const error = await failureOf(used.api.post("/payments/:id", pay));
    expect(String(error)).toContain("must read a clone of ctx.request");
    expect(used.sent).toEqual([]);
    const cloned = shopWith({ before: [read(true)] }); // control
    expect((await cloned.api.post("/payments/:id", pay)).status).toBe(200);
  });

  it("that answers in the server's place, after it, is not believed", async () => {
    const mock: ClientMiddleware = () =>
      Promise.resolve(Response.json({ reply: "mine" }));
    const after = shopWith({ after: [mock] });
    expect(await failureOf(after.api.get("/me"))).toBeInstanceOf(
      PlaintextReplyError,
    );
    const before = shopWith({ before: [mock] }); // control: where a mock goes
    expect(await before.api.get("/me")).toMatchObject({
      data: { reply: "mine" },
    });
  });
});

describe("somebody on the way", () => {
  it("cannot change the method, the path, the query or the message", async () => {
    const changes: Record<string, (request: Request) => Request> = {
      path: (r) => new Request(r.url.replace("/7", "/8"), r),
      query: (r) => new Request(`${r.url}?note=added`, r),
      message: (r) => {
        const headers = new Headers(r.headers);
        return new Request(r.url, {
          method: "POST",
          headers,
          body: "BX\x01\x01",
        });
      },
    };
    for (const [name, change] of Object.entries(changes)) {
      const { api, cards } = shopWith({ change });
      const { status, response } = await api.post("/payments/:id", pay);
      expect({
        name,
        status,
        encrypted: (response as EncryptedResponse).encrypted,
        cards,
      }).toEqual({ name, status: 400, encrypted: false, cards: [] });
    }
    const { api, cards } = shopWith(); // control
    expect((await api.post("/payments/:id", pay)).status).toBe(200);
    expect(cards).toEqual([SECRET]);
  });

  it("cannot pass a plain success, another status or a changed reply for the server's", async () => {
    const answers: Record<
      string,
      [
        (reply: Response) => Promise<Response> | Response,
        typeof PlaintextReplyError | typeof DecryptionError,
      ]
    > = {
      plain: [() => Response.json({ reply: "forged" }), PlaintextReplyError],
      empty: [() => new Response(null, { status: 204 }), PlaintextReplyError],
      status: [
        (reply) =>
          new Response(reply.body, { status: 201, headers: reply.headers }),
        DecryptionError,
      ],
      changed: [
        async (reply) => {
          const bytes = new Uint8Array(await reply.arrayBuffer());
          bytes[bytes.length - 1] ^= 1;
          return new Response(bytes, { headers: reply.headers });
        },
        DecryptionError,
      ],
    };
    for (const [name, [answer, kind]] of Object.entries(answers)) {
      // A retry would not help, and the request may have run: there is none.
      const { api, sent } = shopWith({
        answer,
        config: { retry: { baseMs: 1 } },
      });
      const error = await failureOf(api.get("/me"));
      expect({ name, error }).toEqual({ name, error: expect.any(kind) });
      expect({ name, sent: sent.length }).toEqual({ name, sent: 1 });
      expect(Bun.inspect(error, { depth: 10 })).not.toContain(REPLY);
    }
    const { api } = shopWith({ answer: (reply) => reply }); // control
    expect(await api.get("/me")).toMatchObject({ data: { reply: REPLY } });
  });

  it("is seen in a plain error, and an event stream in plain text is refused", async () => {
    const proxy = shopWith({
      answer: () => Response.json({ code: "BAD_GATEWAY" }, { status: 502 }),
    });
    const { response } = await proxy.api.get("/me");
    expect([
      response.status,
      (response as EncryptedResponse).encrypted,
    ]).toEqual([502, false]);
    const forged = shopWith({
      answer: () =>
        new Response('event: tick\ndata: {"reply":"forged"}\n\n', {
          headers: { "Content-Type": "text/event-stream" },
        }),
    });
    const events: unknown[] = [];
    const error = await failureOf(
      (async () => {
        for await (const event of sse(forged.api, "GET /events"))
          events.push(event);
      })(),
    );
    expect(error).toBeInstanceOf(PlaintextReplyError);
    expect(events).toEqual([]);
  });

  it("cannot cut a streamed reply short unseen", async () => {
    const cut = async (reply: Response): Promise<Response> => {
      const bytes = new Uint8Array(await reply.arrayBuffer());
      return new Response(bytes.slice(0, -10), { headers: reply.headers });
    };
    const read = async (answer: (reply: Response) => Promise<Response>) => {
      const result = await shopWith({ answer }).api.get("/lines");
      let lines = 0;
      for await (const _ of (result as { data: unknown })
        .data as AsyncIterable<unknown>)
        lines++;
      return lines;
    };
    const error = await failureOf(read(cut));
    expect(String(error)).not.toBe("answered");
    expect(String(error)).not.toContain(REPLY);
    expect(await read(async (reply) => reply)).toBe(3); // control
  });
});

describe("time and keys", () => {
  it("a key that never loads ends with the client's timeout, and with the caller's abort", async () => {
    const never = () =>
      createEncryptor({ publicKeys: () => new Promise<string>(() => {}) });
    const { api, sent } = shopWith({
      encryptor: never,
      config: { timeout: 30 },
    });
    expect(await failureOf(api.get("/me"))).toBeInstanceOf(TimeoutError);
    const aborting = new AbortController();
    const call = failureOf(
      api.get("/me", { signal: aborting.signal, timeout: false }),
    );
    aborting.abort(new Error("the visitor left"));
    expect(await call).toEqual(new Error("the visitor left"));
    expect(sent).toEqual([]);
  }, 2_000);

  it("a key that failed to load is an error that sent nothing, and the next call loads it", async () => {
    let loads = 0;
    const { api, sent } = shopWith({
      encryptor: (publicKey) =>
        createEncryptor({
          publicKeys: () => {
            if (++loads === 1) throw new Error("no keys yet");
            return publicKey;
          },
        }),
    });
    expect(await failureOf(api.get("/me"))).toEqual(new Error("no keys yet"));
    expect(sent).toEqual([]);
    expect((await api.get("/me")).status).toBe(200);
  });

  it("a key the server no longer has is loaded again, and the request sent once more", async () => {
    const old = pair("old").publicKey;
    let loads = 0;
    const { api, sent, cards } = shopWith({
      encryptor: (publicKey) =>
        createEncryptor({
          publicKeys: () => (++loads === 1 ? old : publicKey),
        }),
      after: [(_ctx, next) => next()],
    });
    expect(await api.post("/payments/:id", pay)).toMatchObject({
      data: { card: SECRET },
    });
    expect([loads, sent.length, cards]).toEqual([2, 2, [SECRET]]);
  });

  it("an abort while a reply streams ends it", async () => {
    const aborting = new AbortController();
    const shop = makeShop();
    shop.router.get("/forever", (_req, res) => {
      res.type("application/x-ndjson");
      res.write('{"n":1}\n');
    });
    shop.adapter.use("/v2", shop.router);
    await shop.adapter.listen(0);
    try {
      const api = createClient<{
        "GET /forever": { responses: { 200: { n: number } } };
      }>({
        baseUrl: `http://127.0.0.1:${shop.adapter.server!.port}/v2`,
        middleware: [
          encryptRoutes(encryptorFor(shop.publicKey), {
            routes: ["GET /forever"],
          }),
        ],
      });
      const result = await api.get("/forever", { signal: aborting.signal });
      const lines = (result as { data: unknown })
        .data as AsyncIterable<unknown>;
      const seen: unknown[] = [];
      const error = await failureOf(
        (async () => {
          for await (const line of lines) {
            seen.push(line);
            aborting.abort();
          }
        })(),
      );
      expect(seen).toEqual([{ n: 1 }]);
      expect((error as Error).name).toBe("AbortError");
    } finally {
      await shop.adapter.close();
    }
  }, 5_000);
});
