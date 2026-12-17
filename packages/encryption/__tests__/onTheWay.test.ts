/**
 * What somebody between the two sides can do with a request and a reply they
 * cannot read: move the message, add or change headers, answer in the
 * server's place. Nothing of it changes what the server does, tells what a
 * reply says, or passes for the server's answer.
 */
import type { EncryptedRouteOptions } from "../lib/http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse } from "@bunnery/cache/http";
import { BunHttpAdapter, cors } from "@bunnery/common";
import { BunHttpAdapter as NestHttpAdapter } from "@bunnery/nest";
import { afterAll, describe, expect, it } from "bun:test";
import { createEncryptor, encryptedFetch, PlaintextReplyError } from "../lib";
import { fromBase64Url, toBase64Url } from "../lib/bytes";
import { MEDIA_TYPE, MESSAGE_HEADER } from "../lib/format";
import { encryptedRoute, memoryReplayStore } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";
import { isSealed, json } from "./httpHelpers";

const scratch = mkdtempSync(join(tmpdir(), "bunnery-encryption-way-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** An encrypted app, and clients of it with somebody in between. */
function makeApp(
  adapter = new BunHttpAdapter(),
  options?: EncryptedRouteOptions,
) {
  const { privateKey, publicKey } = pair();
  const decryptor = createDecryptor({ keys: privateKey });
  adapter.use(encryptedRoute(decryptor, options));
  return {
    adapter,
    publicKey,
    /** A client whose requests and replies go through these two. */
    through:
      (
        change: (request: Request) => Request | Promise<Request> = (r) => r,
        answer: (reply: Response) => Response | Promise<Response> = (r) => r,
      ) =>
      (path: string, init?: RequestInit) =>
        encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
          fetch: async (request) =>
            answer(await adapter.fetch(await change(request))),
        })(`http://shop.test${path}`, init),
  };
}

/** What `promise` rejects with. */
const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => error,
  );

/** `request` with `headers` added. */
function withHeaders(
  request: Request,
  headers: Record<string, string>,
): Request {
  const all = new Headers(request.headers);
  for (const [name, value] of Object.entries(headers)) all.set(name, value);
  return new Request(request, { headers: all });
}

describe("a message moved to the other place", () => {
  /** An app whose DELETE without a list deletes everything. */
  const items = () => {
    const app = makeApp();
    const deleted: unknown[] = [];
    app.adapter.delete("/items", (req, res) => {
      deleted.push((req.body as { ids?: number[] } | undefined)?.ids ?? "all");
      res.json("done");
    });
    return { ...app, deleted };
  };
  const one = { ...json({ ids: [1] }), method: "DELETE" };

  it("from the body to the header is refused: its body would be missed", async () => {
    const app = items();
    const toHeader =
      (type?: string) =>
      async (request: Request): Promise<Request> => {
        const message = new Uint8Array(await request.arrayBuffer());
        return new Request(request.url, {
          method: request.method,
          headers: {
            [MESSAGE_HEADER]: toBase64Url(message),
            ...(type === undefined ? {} : { "Content-Type": type }),
          },
        });
      };
    for (const type of [undefined, "application/json"]) {
      const response = await app.through(toHeader(type))("/items", one);
      expect([response.status, response.encrypted]).toEqual([400, false]);
      expect(await response.json()).toMatchObject({ code: "MALFORMED" });
    }
    // An empty body with a type was one too.
    const empty = await app.through(toHeader())("/items", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
    });
    expect(empty.status).toBe(400);
    expect(app.deleted).toEqual([]);
    // Control: where they were put, both arrive.
    expect((await app.through()("/items", one)).status).toBe(200);
    expect(app.deleted).toEqual([[1]]);
  });

  it("from the header to the body is refused", async () => {
    const app = items();
    const toBody = (request: Request): Request =>
      new Request(request.url, {
        method: request.method,
        headers: { "Content-Type": MEDIA_TYPE },
        body: fromBase64Url(request.headers.get(MESSAGE_HEADER)!)!,
      });
    const response = await app.through(toBody)("/items", { method: "DELETE" });
    expect([response.status, response.encrypted]).toEqual([400, false]);
    expect(await response.json()).toMatchObject({ code: "MALFORMED" });
    expect(app.deleted).toEqual([]);
    const control = await app.through()("/items", { method: "DELETE" });
    expect(control.status).toBe(200);
    expect(app.deleted).toEqual(["all"]);
  });

  it("cannot be given a type and an empty body that were not sealed", async () => {
    const app = makeApp();
    app.adapter.post("/in", (req, res) => {
      res.json([req.body ?? null, req.getHeader("Content-Type")]);
    });
    const type = { "Content-Type": "application/json" };
    for (const added of [type, { ...type, "Content-Length": "0" }]) {
      const response = await app.through((request) =>
        withHeaders(request, added),
      )("/in", { method: "POST" });
      expect(await response.json()).toEqual([null, null]);
    }
  });
});

describe("a query changed on the way", () => {
  /** An app that deletes what its query names. */
  const items = (options?: EncryptedRouteOptions) => {
    const app = makeApp(undefined, options);
    const deleted: unknown[] = [];
    app.adapter.delete("/items", (req, res) => {
      deleted.push(req.search);
      res.json("done");
    });
    return { ...app, deleted };
  };
  /** `request` with `target` in the place of its path and query. */
  const to =
    (target: string) =>
    (request: Request): Request =>
      new Request(`http://shop.test${target}`, request);
  const init = { method: "DELETE" };

  it("is refused, whatever was changed", async () => {
    const app = items();
    const asked = "/items?id=7&name=a%20b";
    for (const arrived of [
      "/items",
      "/items?",
      "/items?id=8&name=a%20b",
      "/items?id=7&name=a%20b&all=1",
      "/items?name=a%20b&id=7",
      // The same once it is parsed.
      "/items?id=7&name=a+b",
      "/items?id=%37&name=a%20b",
      "/items?id=7&name=a%20b&",
      "/items??id=7&name=a%20b",
    ]) {
      const response = await app.through(to(arrived))(asked, init);
      expect([arrived, response.status, response.encrypted]).toEqual([
        arrived,
        400,
        false,
      ]);
      const text = await response.text();
      expect(JSON.parse(text)).toMatchObject({
        code: "WRONG_ROUTE",
        detail: "The request was encrypted for another method, path or query",
      });
      expect(text).not.toContain("a%20b");
    }
    const added = await app.through(to("/items?all=1"))("/items", init);
    expect(added.status).toBe(400);
    expect(app.deleted).toEqual([]);
    // Control: as it was asked, it arrives.
    expect((await app.through(to(asked))(asked, init)).status).toBe(200);
    expect(app.deleted).toEqual(["?id=7&name=a%20b"]);
  });

  it("is refused with a fragment, which `req.url` would end with", async () => {
    const app = makeApp();
    const seen: string[] = [];
    app.adapter.get("/items", (req, res) => {
      seen.push(req.url);
      res.json("ok");
    });
    await app.adapter.listen(0);
    try {
      const { port } = new URL(await app.adapter.getListenAddress());
      /** Sends the message for `/items?id=7` to another target, as no client can. */
      const send = async (target: string): Promise<string> => {
        let message = "";
        await app.through((request) => {
          message = request.headers.get(MESSAGE_HEADER)!;
          return request;
        })("/items?id=7");
        seen.length = 0;
        const { promise, resolve } = Promise.withResolvers<string>();
        let reply = "";
        await Bun.connect({
          hostname: "localhost",
          port: Number(port),
          socket: {
            open: (socket) => {
              socket.write(
                `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n${MESSAGE_HEADER}: ${message}\r\n\r\n`,
              );
            },
            data: (_socket, data) => {
              reply += data.toString("latin1");
            },
            close: () => resolve(reply),
          },
        });
        return (await promise).slice(0, 12);
      };
      expect(await send("/items?id=7")).toBe("HTTP/1.1 200"); // control
      expect(seen).toEqual(["/items?id=7"]);
      expect(await send("/items?id=7#&all=1")).toBe("HTTP/1.1 400");
      expect(seen).toEqual([]);
    } finally {
      await app.adapter.close();
    }
  });

  it("is not refused for a bare question mark more or less", async () => {
    const app = items();
    for (const [asked, arrived] of [
      ["/items?", "/items"],
      ["/items", "/items?"],
    ])
      expect((await app.through(to(arrived))(asked, init)).status).toBe(200);
  });

  it("is refused behind a proxy that changes the path, too", async () => {
    const app = items({ path: (req) => `/v1${req.path}` });
    const through = (arrived: string) =>
      app.through(to(arrived))("/v1/items?id=7", init);
    expect((await through("/items?id=7")).status).toBe(200);
    expect((await through("/items?id=8")).status).toBe(400);
    expect((await through("/items")).status).toBe(400);
    expect(app.deleted).toEqual(["?id=7"]);
  });

  it("is the one `path` answers, for a proxy that changes the query", async () => {
    // It adds `tenant=…` in front of every query, as in the README.
    const app = items({
      path: (req) =>
        `${req.path}?${req.querystring.replace(/^tenant=\w+&?/, "")}`,
    });
    for (const [asked, arrived, status] of [
      ["/items?id=7", "/items?tenant=a&id=7", 200],
      ["/items", "/items?tenant=a", 200],
      ["/items?id=7", "/items?tenant=a&id=8", 400],
      ["/items", "/items?tenant=a&id=7", 400],
    ] as const)
      expect([
        arrived,
        (await app.through(to(arrived))(asked, init)).status,
      ]).toEqual([arrived, status]);
  });
});

describe("a header added on the way", () => {
  const reply = { balance: 1234 };

  it.each([
    ["an app with ETags", false],
    ["a route cache", true],
  ])(
    "tells nothing about the reply through a condition, in %s",
    async (_name, cached) => {
      const make = () => new BunHttpAdapter(0, { etag: true });
      const route = (adapter: BunHttpAdapter) => {
        const cache = createCache({ driver: memoryDriver() });
        adapter.get(
          "/me",
          ...(cached ? [cacheResponse(cache, { ttl: 60_000 })] : []),
          (_req, res) => {
            res.json(reply);
          },
        );
        return adapter;
      };
      const app = makeApp(make());
      route(app.adapter);
      const plain = route(make());
      const tag = (await plain.fetch("/me")).headers.get("ETag")!;
      expect(tag).toMatch(/^(?:W\/)?"/);
      for (const condition of [
        { "If-None-Match": tag },
        { "If-None-Match": `"no", ${tag}` },
        { "If-None-Match": "*" },
        { "If-None-Match": '"no"' },
      ]) {
        const response = await app.through((request) =>
          withHeaders(request, condition),
        )("/me");
        expect([response.status, response.encrypted]).toEqual([200, true]);
        expect(await response.json()).toEqual(reply);
      }
      // Control: the guess is right, and in plain text it shows.
      const guessed = await plain.fetch("/me", {
        headers: { "If-None-Match": tag },
      });
      expect(guessed.status).toBe(304);
    },
  );

  it("does not choose a part of a file, or ask when it changed", async () => {
    const file = join(scratch, "page.txt");
    await Bun.write(file, "0123456789");
    const serve = (adapter: BunHttpAdapter) =>
      adapter.get("/file", async (_req, res) => {
        await res.sendFile(file);
      });
    const app = makeApp();
    serve(app.adapter);
    const plain = new BunHttpAdapter();
    serve(plain);
    const later = new Date(Date.now() + 60_000).toUTCString();
    const long = new Date(0).toUTCString();
    for (const [headers, control] of [
      [{ Range: "bytes=2-4" }, 206],
      [{ Range: "bytes=2-4", "If-Range": later }, 206],
      [{ Range: "bytes=90-" }, 416],
      [{ "If-Modified-Since": later }, 304],
      [{ "If-Unmodified-Since": long }, 412],
      [{ "If-Match": '"no"' }, 412],
    ] as [Record<string, string>, number][]) {
      const asked = await plain.fetch("/file", { headers });
      expect([headers, asked.status]).toEqual([headers, control]);
      const response = await app.through((request) =>
        withHeaders(request, headers),
      )("/file");
      expect([headers, response.status]).toEqual([headers, 200]);
      expect(await response.text()).toBe("0123456789");
    }
  });

  it("does not reach the handler when it would steer the reply", async () => {
    const app = makeApp();
    const added = {
      "X-HTTP-Method-Override": "DELETE",
      "X-HTTP-Method": "DELETE",
      "X-Method-Override": "DELETE",
      Upgrade: "websocket",
      "Accept-Encoding": "gzip",
      "If-Match": "*",
      "X-Other": "kept",
    };
    app.adapter.post("/in", (req, res) => {
      const web = req.webRequest().headers;
      res.json(
        Object.keys(added).filter(
          (name) =>
            req.getHeader(name) !== null ||
            req.headers[name.toLowerCase()] !== undefined ||
            web.has(name) ||
            req.request.headers.has(name),
        ),
      );
    });
    const response = await app.through((request) =>
      withHeaders(request, added),
    )("/in", json([1]));
    expect(await response.json()).toEqual(["X-Other"]);
  });
});

describe("a reply without a body", () => {
  /** An app that answers with the status in its path, and with a page. */
  const bodiless = (options?: EncryptedRouteOptions) => {
    const app = makeApp(undefined, options);
    app.adapter.get("/status/:status", (req, res) => {
      void res.status(Number(req.params.status)).end();
    });
    app.adapter.get("/page", (_req, res) => {
      res.setHeader("Content-Digest", "sha-256=:the-hash-of-the-page:");
      res.type("text/csv").send("a,b");
    });
    return app;
  };
  const head = { method: "HEAD" };

  it("is encrypted too: its status is the server's", async () => {
    const app = bodiless();
    const replies: Response[] = [];
    const call = app.through(undefined, (reply) => {
      replies.push(reply);
      return reply;
    });
    for (const [path, init, status, type] of [
      ["/status/204", {}, 204, null],
      ["/status/205", {}, 205, null],
      ["/status/304", {}, 304, null],
      ["/page", head, 200, "text/csv; charset=utf-8"],
      ["/status/404", head, 404, null],
    ] as const) {
      const response = await call(path, init);
      expect([path, response.status, response.encrypted]).toEqual([
        path,
        status,
        true,
      ]);
      expect(response.headers.get("Content-Type")).toBe(type);
      expect(response.headers.get(MESSAGE_HEADER)).toBeNull();
      expect(await response.text()).toBe("");
      // What went over the wire says neither the type nor a hash.
      const { headers } = replies.at(-1)!;
      expect(headers.get(MESSAGE_HEADER)).toMatch(/^[\w-]{60,200}$/);
      expect(isSealed(headers)).toBe(true);
      expect(headers.get("Content-Digest")).toBeNull();
    }
  });

  it("is refused when somebody else wrote it", async () => {
    const app = bodiless();
    /** The server's reply, as it arrives under `status` with `changed` headers. */
    const under =
      (status: number, changed: (headers: Headers) => void = () => {}) =>
      (reply: Response): Response => {
        const headers = new Headers(reply.headers);
        changed(headers);
        return new Response(null, { status, headers });
      };
    const drop = (headers: Headers) => headers.delete(MESSAGE_HEADER);
    let stolen = "";
    await app.through(undefined, (reply) => {
      stolen = reply.headers.get(MESSAGE_HEADER)!;
      return reply;
    })("/status/204");
    const plain = PlaintextReplyError.name;
    const damaged = "DecryptionError";
    for (const [name, path, init, answer, expected] of [
      ["untouched", "/status/204", {}, under(204), "answered"],
      ["a 204 of its own", "/status/204", {}, under(204, drop), plain],
      [
        "a 204 for a page",
        "/page",
        {},
        () => under(204)(new Response()),
        plain,
      ],
      ["a 205", "/page", {}, under(205), plain],
      ["a 304", "/page", {}, under(304), plain],
      ["a HEAD's reply", "/page", head, under(200, drop), plain],
      ["another status", "/status/204", {}, under(205), damaged],
      ["a 200 for an error", "/status/404", head, under(200), damaged],
      ["a 200 for a 204", "/status/204", {}, under(200), damaged],
      [
        "another request's",
        "/status/204",
        {},
        under(204, (headers) => headers.set(MESSAGE_HEADER, stolen)),
        damaged,
      ],
      ...["", "***", "QlgBgA"].map(
        (value) =>
          [
            `the header ${value}`,
            "/status/204",
            {},
            under(204, (headers) => headers.set(MESSAGE_HEADER, value)),
            damaged,
          ] as const,
      ),
    ] as const) {
      const failure = await failureOf(
        app.through(undefined, answer)(path, init),
      );
      expect([name, (failure as Error).name ?? failure]).toEqual([
        name,
        expected,
      ]);
    }
  });

  it("is passed on, marked, when it is a plain error", async () => {
    const app = bodiless();
    const response = await app.through(
      undefined,
      () => new Response(null, { status: 502 }),
    )("/page", head);
    expect([response.status, response.encrypted]).toEqual([502, false]);
  });

  it.each(["before", "after"])(
    "shows its header to a page on another origin, with cors() %s",
    async (order) => {
      const adapter = new BunHttpAdapter();
      const options = { exposedHeaders: ["X-Total"] };
      if (order === "before") adapter.use(cors(options));
      const app = makeApp(adapter);
      if (order === "after") adapter.use(cors(options));
      adapter.get("/none", (_req, res) => {
        void res.status(204).end();
      });
      let exposed: string | null = "";
      const response = await app.through(
        (request) => withHeaders(request, { Origin: "https://page.test" }),
        (reply) => {
          expect(reply.headers.get("Access-Control-Allow-Origin")).toBe("*");
          exposed = reply.headers.get("Access-Control-Expose-Headers");
          return reply;
        },
      )("/none");
      expect(response.encrypted).toBe(true);
      expect(exposed).toBe(`X-Total, ${MESSAGE_HEADER}`);
    },
  );

  it("goes through a real server", async () => {
    const app = bodiless();
    await app.adapter.listen(0);
    try {
      const base = await app.adapter.getListenAddress();
      const call = encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
      );
      for (const [path, init, status] of [
        ["/status/204", {}, 204],
        ["/status/304", {}, 304],
        ["/page", head, 200],
      ] as const) {
        const response = await call(new URL(path, base), init);
        expect([path, response.status, response.encrypted]).toEqual([
          path,
          status,
          true,
        ]);
      }
    } finally {
      await app.adapter.close();
    }
  });
});

describe("an answer that the key is unknown", () => {
  /** A server in the middle of replacing its key, and a page that has the old one. */
  const replacing = (options: EncryptedRouteOptions, keys: "both" | "new") => {
    const old = pair("old");
    const current = pair("new");
    const adapter = new BunHttpAdapter();
    adapter.use(
      encryptedRoute(
        createDecryptor({
          keys:
            keys === "both"
              ? [current.privateKey, old.privateKey]
              : current.privateKey,
        }),
        options,
      ),
    );
    let paid = 0;
    adapter.post("/pay", (_req, res) => {
      paid++;
      res.json("paid");
    });
    adapter.get("/pay", (_req, res) => {
      res.send("page");
    });
    const served = [old.publicKey, current.publicKey];
    const call = (fetch: (request: Request) => Promise<Response>) =>
      encryptedFetch(
        createEncryptor({ publicKeys: async () => served.shift()! }),
        { fetch },
      );
    return { adapter, call, paid: () => paid };
  };

  it("when it is forged, does not make a request run twice with `replay`", async () => {
    for (const [options, status, encrypted, times] of [
      [{ replay: { store: memoryReplayStore() } }, 409, false, 1],
      // Control: without the check, the second one runs.
      [{}, 200, true, 2],
    ] as const) {
      const app = replacing(options, "both");
      let sent = 0;
      const response = await app.call(async (request) => {
        const reply = await app.adapter.fetch(request);
        return sent++ === 0
          ? Response.json({ code: "UNKNOWN_KEY" }, { status: 422 })
          : reply;
      })("http://shop.test/pay", json([1]));
      expect([response.status, response.encrypted]).toEqual([
        status,
        encrypted,
      ]);
      expect([sent, app.paid()]).toEqual([2, times]);
    }
  });

  it("is believed for a HEAD too, whose reply cannot say it", async () => {
    const app = replacing({ replay: { store: memoryReplayStore() } }, "new");
    const statuses: number[] = [];
    const response = await app.call(async (request) => {
      const reply = await app.adapter.fetch(request);
      statuses.push(reply.status);
      return reply;
    })("http://shop.test/pay", { method: "HEAD" });
    expect([response.status, response.encrypted]).toEqual([200, true]);
    expect(statuses).toEqual([422, 200]);
  });

  it("is not looked for in an encrypted 422, which may still be arriving", async () => {
    const app = makeApp();
    const gate = Promise.withResolvers<undefined>();
    app.adapter.get("/slow", async (_req, res) => {
      res.status(422).write("first");
      await gate.promise;
      void res.end();
    });
    const response = await Promise.race([
      app.through()("/slow"),
      Bun.sleep(3000).then(() => undefined),
    ]);
    gate.resolve(undefined);
    expect(response?.status).toBe(422);
    expect(await response?.text()).toBe("first");
  });
});

describe("what the server did not write", () => {
  it("is not shown as the reply's: the statusText", async () => {
    const app = makeApp();
    app.adapter.get("/in", (_req, res) => {
      res.json(1);
    });
    const forged = (reply: Response): Response =>
      new Response(reply.body, {
        status: reply.status,
        statusText: "Payment Failed",
        headers: reply.headers,
      });
    const response = await app.through(undefined, forged)("/in");
    expect([response.encrypted, response.status, response.statusText]).toEqual([
      true,
      200,
      "",
    ]);
  });
});

describe("a request whose body says it is compressed", () => {
  it("is refused before anything is sent: the server would not expand it", async () => {
    let sent = 0;
    const call = encryptedFetch(
      createEncryptor({ publicKeys: pair().publicKey }),
      {
        fetch: async () => {
          sent++;
          return new Response();
        },
      },
    );
    for (const encoding of ["gzip", "identity"])
      expect(
        await failureOf(
          call("http://shop.test/", {
            method: "POST",
            headers: { "Content-Encoding": encoding },
            body: Bun.gzipSync("[1]"),
          }),
        ),
      ).toEqual(
        new TypeError(
          "encryptedFetch() cannot send a Content-Encoding: leave the body uncompressed",
        ),
      );
    expect(sent).toBe(0);
  });
});

describe("a check of the reply's hash", () => {
  it("is refused before anything is sent: it would be of the encrypted bytes", async () => {
    let sent = 0;
    const call = encryptedFetch(
      createEncryptor({ publicKeys: pair().publicKey }),
      {
        fetch: async () => {
          sent++;
          return new Response();
        },
      },
    );
    const request = new Request("http://shop.test/");
    Object.defineProperty(request, "integrity", { value: "sha256-x" });
    // Bun's Request has no integrity of its own: Chrome's is in the browser test.
    const real = globalThis.Request;
    globalThis.Request = new Proxy(real, { construct: () => request });
    try {
      expect(await failureOf(call("http://shop.test/"))).toEqual(
        new TypeError(
          "encryptedFetch() cannot check integrity: the reply arrives encrypted",
        ),
      );
    } finally {
      globalThis.Request = real;
    }
    expect(sent).toBe(0);
  });
});

describe("an error that takes no property, or that two requests fail on", () => {
  const ADAPTERS = {
    "@bunnery/common": () => new BunHttpAdapter(),
    "@bunnery/nest": () => new NestHttpAdapter() as unknown as BunHttpAdapter,
  };

  it.each(Object.entries(ADAPTERS))(
    "is answered encrypted when it is frozen, in %s",
    async (_name, adapter) => {
      const app = makeApp(adapter());
      const frozen: Error = Object.freeze(new Error("down"));
      const closed: Error = Object.preventExtensions(new Error("down"));
      app.adapter.get("/frozen", () => {
        throw frozen;
      });
      app.adapter.get("/closed", () => {
        throw closed;
      });
      for (const path of ["/frozen", "/closed"]) {
        const response = await app.through()(path);
        expect([path, response.status, response.encrypted]).toEqual([
          path,
          500,
          true,
        ]);
      }
    },
  );

  it.each(Object.entries(ADAPTERS))(
    "gives each request an answer of its own that it can open, in %s",
    async (_name, adapter) => {
      for (const handled of [true, false]) {
        const app = makeApp(adapter());
        if (handled)
          app.adapter.setErrorHandler((error, req, res, _next) => {
            res.status(503).json([(error as Error).message, req.body]);
          });
        const failing = Promise.withResolvers<never>();
        let waiting = 0;
        app.adapter.post("/in", async () => {
          if (++waiting === 2)
            failing.reject(new Error("the database is down"));
          await failing.promise;
        });
        const replies = await Promise.all(
          [["a"], ["b"]].map((body) => app.through()("/in", json(body))),
        );
        for (const [index, response] of replies.entries()) {
          expect([response.status, response.encrypted]).toEqual([
            handled ? 503 : 500,
            true,
          ]);
          const text = await response.text();
          if (handled)
            expect(JSON.parse(text)).toEqual([
              "the database is down",
              [["a"], ["b"]][index],
            ]);
          else expect(text).toContain("Internal Server Error");
        }
      }
    },
  );
});
