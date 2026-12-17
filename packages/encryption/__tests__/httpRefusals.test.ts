/**
 * What `encryptedRoute()` and `encryptedFetch()` refuse: plain and damaged
 * requests, messages meant for something else, replies that are not the
 * encrypted ones. Nothing on the way turns encryption off quietly.
 */
import type { SealingEncryptor } from "../lib/encryptor";
import type { ReplayStore } from "../lib/http";
import { BunHttpAdapter } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import {
  createEncryptor,
  DecryptionError,
  encryptedFetch,
  EncryptionUnsupportedError,
  PlaintextReplyError,
} from "../lib";
import { toBase64Url, utf8 } from "../lib/bytes";
import { joinContent, MEDIA_TYPE, MESSAGE_HEADER } from "../lib/format";
import { encryptedRoute, memoryReplayStore, publicKeys } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { outcome, pair, withoutMlKem } from "./helpers";
import { isSealed, json, makeApp } from "./httpHelpers";

/** Seals `head` and `body` as a request for `app`. */
async function sealed(
  app: { readonly publicKey: string },
  head: object,
  body = "[1]",
): Promise<Uint8Array<ArrayBuffer>> {
  const encryptor = createEncryptor({
    publicKeys: app.publicKey,
  }) as SealingEncryptor;
  return (await encryptor["~seal"](joinContent(head as never, utf8(body))))
    .message;
}

/** A POST of an encrypted message. */
function encryptedPost(message: Uint8Array): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": MEDIA_TYPE },
    body: message as Uint8Array<ArrayBuffer>,
  };
}

/** The status and the code of a reply, and whether it is encrypted. */
async function refusal(response: Response) {
  const encrypted = isSealed(response.headers);
  const { code } = encrypted
    ? { code: undefined }
    : ((await response.json()) as { code: string });
  return { status: response.status, code, encrypted };
}

/** An app that echoes, with a count of the requests its handler saw. */
function echo(options: Parameters<typeof makeApp>[0] = {}) {
  const app = makeApp(options);
  const seen = { count: 0 };
  app.adapter.all("/echo", (req, res) => {
    seen.count++;
    res.json(req.body ?? null);
  });
  return { ...app, seen };
}

describe("a request that is not encrypted", () => {
  it("is refused with 415, in JSON, and the handler does not run", async () => {
    const { adapter, seen } = echo();
    for (const init of [json({ a: 1 }), { method: "POST" }, {}]) {
      const response = await adapter.fetch("/echo", init);
      expect(response.headers.get("Content-Type")).toContain(
        "application/problem+json",
      );
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.status).toBe(415);
      expect(await response.json()).toEqual({
        type: "urn:bunnery-encryption:error:ENCRYPTION_REQUIRED",
        title: "Unsupported Media Type",
        status: 415,
        code: "ENCRYPTION_REQUIRED",
        detail: "This route takes encrypted requests only",
      });
    }
    expect(seen.count).toBe(0);
  });

  it("goes through with required: false, beside encrypted ones", async () => {
    const app = echo({ required: false });
    const plain = await app.adapter.fetch("/echo", json({ a: 1 }));
    expect(await plain.json()).toEqual({ a: 1 });
    expect(plain.headers.get("Vary")).toBe(MESSAGE_HEADER);
    const response = await app.call("/echo", json({ a: 2 }));
    expect(response.encrypted).toBe(true);
    expect(await response.json()).toEqual({ a: 2 });
  });

  it("is refused even then when it claims to be encrypted", async () => {
    const app = echo({ required: false });
    const message = await sealed(app, { m: "POST", p: "/echo" });
    const header = { [MESSAGE_HEADER]: toBase64Url(message) };
    for (const [init, status, code] of [
      [encryptedPost(utf8("not it")), 400, "MALFORMED"],
      [encryptedPost(new Uint8Array(0)), 400, "MALFORMED"],
      [{ headers: { [MESSAGE_HEADER]: "***" } }, 400, "MALFORMED"],
      [{ headers: { [MESSAGE_HEADER]: "" } }, 400, "MALFORMED"],
      // A plain body put beside a message for a request without one.
      [
        { ...json({ a: 1 }), headers: { ...json([1]).headers, ...header } },
        415,
        "ENCRYPTION_REQUIRED",
      ],
      // Two messages.
      [
        {
          ...encryptedPost(message),
          headers: { "Content-Type": MEDIA_TYPE, ...header },
        },
        400,
        "MALFORMED",
      ],
    ] as [RequestInit, number, string][]) {
      expect(await refusal(await app.adapter.fetch("/echo", init))).toEqual({
        status,
        code,
        encrypted: false,
      });
    }
    expect(app.seen.count).toBe(0);
  });
});

describe("an encrypted request that does not open", () => {
  it("is refused with any byte changed, and goes through untouched (control)", async () => {
    const app = echo();
    const message = await sealed(app, { m: "POST", p: "/echo" });
    const post = async (bytes: Uint8Array) =>
      app.adapter.fetch("/echo", encryptedPost(bytes));
    expect((await post(message)).status).toBe(200);
    for (let at = 0; at < message.length; at++) {
      const damaged = message.slice();
      damaged[at] ^= 1;
      const { status, code, encrypted } = await refusal(await post(damaged));
      expect([at, encrypted]).toEqual([at, false]);
      expect([400, 422]).toContain(status);
      expect(["MALFORMED", "DECRYPTION_FAILED", "UNKNOWN_KEY"]).toContain(
        code!,
      );
    }
    expect(app.seen.count).toBe(1);
  }, 30_000);

  it("is refused when made for another audience, key, or without ML-KEM where it is required", async () => {
    const { privateKey, publicKey } = pair();
    const adapter = new BunHttpAdapter();
    adapter.use(
      encryptedRoute(
        createDecryptor({
          keys: privateKey,
          audience: "production",
          requirePostQuantum: true,
        }),
      ),
    );
    adapter.post("/echo", (_req, res) => {
      res.send("ok");
    });
    const call = (options: Parameters<typeof createEncryptor>[0]) =>
      encryptedFetch(createEncryptor(options), {
        fetch: (request) => adapter.fetch(request),
      })("http://x/echo", json([1]));
    const audience = "production";
    const good = await call({ publicKeys: publicKey, audience });
    expect([good.status, good.encrypted]).toEqual([200, true]);
    for (const [response, status, code] of [
      [await call({ publicKeys: publicKey }), 400, "DECRYPTION_FAILED"],
      [
        await call({ publicKeys: pair("other").publicKey, audience }),
        422,
        "UNKNOWN_KEY",
      ],
      [
        await withoutMlKem(() => call({ publicKeys: publicKey, audience })),
        400,
        "POST_QUANTUM_REQUIRED",
      ],
    ] as const) {
      expect(response.encrypted).toBe(false);
      expect(await refusal(response)).toEqual({
        status,
        code,
        encrypted: false,
      });
    }
  });

  it("is the server's failure when the keys cannot be loaded", async () => {
    const adapter = new BunHttpAdapter();
    const errors: unknown[] = [];
    adapter.use(
      encryptedRoute(
        createDecryptor({
          keys: () => {
            throw new Error("the secret manager is down");
          },
        }),
      ),
    );
    adapter.setErrorHandler((error, _req, res, _next) => {
      errors.push(error);
      void res.status(500).end();
    });
    const { publicKey } = pair();
    const response = await adapter.fetch(
      "/echo",
      encryptedPost(await sealed({ publicKey }, { m: "POST", p: "/echo" })),
    );
    expect(response.status).toBe(500);
    expect(errors).toEqual([new Error("the secret manager is down")]);
  });

  it("is held to the app's size limit, sealed and opened", async () => {
    const adapter = new BunHttpAdapter(0, {
      request: {
        parseBody: {
          maxContentLength: 3000,
          contentTypes: { json: { maxContentLength: 100 } },
        },
      },
    });
    const app = makeApp({}, adapter);
    adapter.post("/echo", (_req, res) => {
      res.send("ok");
    });
    // Over the limit of its own type, once opened: an encrypted 413.
    const inner = await app.call("/echo", json(["x".repeat(200)]));
    expect([inner.status, inner.encrypted]).toEqual([413, true]);
    // Over the limit as it came: refused before this middleware.
    const outer = await app.call("/echo", json(["x".repeat(4000)]));
    expect([outer.status, outer.encrypted]).toEqual([413, false]);
    const fits = await app.call("/echo", json(["x"]));
    expect(fits.status).toBe(200);
  });
});

describe("a message used for something else", () => {
  it("is refused on another path or method", async () => {
    const app = echo();
    for (const head of [
      { m: "POST", p: "/other" },
      { m: "PUT", p: "/echo" },
      { m: "POST", p: "/echo/" },
      { m: "post", p: "/echo" },
      { m: "POST", p: "/echo", q: "a=1" },
      { m: "POST", p: "/echo?" },
    ]) {
      const response = await app.adapter.fetch(
        "/echo",
        encryptedPost(await sealed(app, head)),
      );
      expect(await refusal(response)).toEqual({
        status: 400,
        code: "WRONG_ROUTE",
        encrypted: false,
      });
    }
    expect(app.seen.count).toBe(0);
  });

  it("tells the client which code it was", async () => {
    const app = echo({ path: () => "/elsewhere" });
    const response = await app.call("/echo", json([1]));
    expect(response.status).toBe(400);
    expect(response.encrypted).toBe(false);
    expect(await response.json()).toMatchObject({ code: "WRONG_ROUTE" });
  });

  it("is compared with the path the client saw, behind a proxy that changes it", async () => {
    const adapter = new BunHttpAdapter();
    const app = makeApp({ path: (req) => `/public${req.path}` }, adapter);
    adapter.post("/echo", (_req, res) => {
      res.send("ok");
    });
    const message = await sealed(app, { m: "POST", p: "/public/echo" });
    const response = await adapter.fetch("/echo", encryptedPost(message));
    expect(response.status).toBe(200);
  });

  it("is refused when it is a single value, and a request is refused as one", async () => {
    const app = echo();
    const encryptor = createEncryptor({ publicKeys: app.publicKey });
    const value = await encryptor.encrypt({ a: 1 }, { purpose: "card" });
    const bytes = Uint8Array.fromBase64(value, { alphabet: "base64url" });
    for (const init of [
      encryptedPost(bytes),
      { headers: { [MESSAGE_HEADER]: value } },
    ]) {
      const response = await app.adapter.fetch("/echo", init);
      expect(await refusal(response)).toEqual({
        status: 400,
        code: "MALFORMED",
        encrypted: false,
      });
    }
    // Control: as a value it opens.
    expect(await outcome(app.decryptor, value, "card")).toBe("opened");
    // A request's message as a field's value, and one that tries to be both.
    const request = await sealed(app, { m: "POST", p: "/echo" }, "1");
    expect(await outcome(app.decryptor, toBase64Url(request), "card")).toBe(
      "MALFORMED",
    );
    const both = await sealed(
      app,
      { m: "POST", p: "/echo", purpose: "card", type: "json" },
      "1",
    );
    const response = await app.adapter.fetch("/echo", encryptedPost(both));
    expect(response.status).toBe(400);
    expect(app.seen.count).toBe(0);
  });

  it("is refused with a head of the wrong shape", async () => {
    const app = echo();
    for (const head of [
      [],
      {},
      { m: "POST" },
      { m: 1, p: "/echo" },
      { m: "POST", p: "/echo", q: 1 },
      { m: "POST", p: "/echo", q: null },
      { m: "POST", p: "/echo", t: 1 },
      { m: "POST", p: "/echo", t: "text/plain\r\nx: y" },
      { m: "POST", p: "/echo", t: "日本" },
      { m: "POST", p: "/echo", at: "now" },
      { m: "POST", p: "/echo", id: 1 },
    ]) {
      const response = await app.adapter.fetch(
        "/echo",
        encryptedPost(await sealed(app, head)),
      );
      expect([head, response.status]).toEqual([head, 400]);
    }
    expect(app.seen.count).toBe(0);
  });
});

describe("a body that opens and does not parse", () => {
  it("is an encrypted 400 whose error does not quote it", async () => {
    const app = echo();
    const errors: unknown[] = [];
    app.adapter.setErrorHandler((error, _req, res, _next) => {
      errors.push(error);
      void res.status((error as { status: number }).status).end();
    });
    const response = await app.call("/echo", {
      ...json(null),
      body: "marker-4242",
    });
    expect([response.status, response.encrypted]).toEqual([400, true]);
    expect(errors).toHaveLength(1);
    expect(Bun.inspect(errors[0])).not.toContain("marker");
    expect(JSON.stringify(Object.entries(errors[0] as object))).not.toContain(
      "marker",
    );
    expect(app.seen.count).toBe(0);
  });
});

describe("replays", () => {
  /** An app that checks for replays, and one message sent to it twice. */
  const twice = async (store: ReplayStore, head: object, windowMs?: number) => {
    const app = echo({ replay: { store, windowMs } });
    const message = await sealed(app, { m: "POST", p: "/echo", ...head });
    const statuses = [];
    for (let i = 0; i < 2; i++)
      statuses.push(
        (await app.adapter.fetch("/echo", encryptedPost(message))).status,
      );
    return { statuses, count: app.seen.count };
  };
  const id = "a-message-id-of-22-chr";

  it("are handled twice without the option (control), and once with it", async () => {
    const app = echo();
    const message = await sealed(app, { m: "POST", p: "/echo" });
    for (let i = 0; i < 2; i++)
      await app.adapter.fetch("/echo", encryptedPost(message));
    expect(app.seen.count).toBe(2);
    expect(await twice(memoryReplayStore(), { at: Date.now(), id })).toEqual({
      statuses: [200, 409],
      count: 1,
    });
  });

  it("are told apart from two requests with the same body", async () => {
    const app = echo({ replay: { store: memoryReplayStore() } });
    for (let i = 0; i < 2; i++)
      expect((await app.call("/echo", json([1]))).status).toBe(200);
    expect((await app.call("/echo")).status).toBe(200);
  });

  it("are refused by age, whatever the clock that is wrong", async () => {
    for (const [age, status] of [
      [0, 200],
      [900, 200],
      [-900, 200],
      [60_000, 400],
      [-60_000, 400],
    ])
      expect([
        age,
        (
          await twice(
            memoryReplayStore(),
            { at: Date.now() - age, id },
            age === 0 ? undefined : 30_000,
          )
        ).statuses[0],
      ]).toEqual([age, status]);
  });

  it("cannot be checked without a time and an id, so those are refused", async () => {
    for (const head of [
      {},
      { at: Date.now() },
      { id },
      { at: Date.now(), id: "short" },
      { at: Date.now(), id: "x".repeat(65) },
      { at: Date.now(), id: `${id}\n` },
    ])
      expect((await twice(memoryReplayStore(), head)).statuses).toEqual([
        400, 400,
      ]);
  });

  it("are kept for as long as the message is accepted, and longer", async () => {
    const kept: number[] = [];
    const store: ReplayStore = {
      claim: (_id, ttl) => {
        kept.push(ttl);
        return true;
      },
    };
    const windowMs = 10_000;
    await twice(store, { at: Date.now() - 9_000, id }, windowMs);
    await twice(store, { at: Date.now() + 9_000, id }, windowMs);
    // Acceptable for 1 s and for 19 s more; a window's margin on top.
    expect(kept[0]).toBeWithin(10_000, 11_001);
    expect(kept[2]).toBeWithin(28_000, 29_001);
  });

  it("let nothing through when the store fails", async () => {
    const down: ReplayStore = {
      claim: () => Promise.reject(new Error("the store is down")),
    };
    expect(await twice(down, { at: Date.now(), id })).toEqual({
      statuses: [500, 500],
      count: 0,
    });
  });

  it("are checked by a second encryptedRoute() on the way, once per store", async () => {
    const { privateKey, publicKey } = pair();
    const decryptor = createDecryptor({ keys: privateKey });
    const store = memoryReplayStore();
    const adapter = new BunHttpAdapter();
    adapter.use(encryptedRoute(decryptor));
    adapter.post(
      "/pay",
      encryptedRoute(decryptor, { replay: { store } }),
      encryptedRoute(decryptor, { replay: { store } }),
      (req, res) => {
        res.json(req.body);
      },
    );
    const head = {
      m: "POST",
      p: "/pay",
      t: "application/json",
      at: Date.now(),
      id,
    };
    const message = await sealed({ publicKey }, head, "[1]");
    const statuses = [];
    for (let i = 0; i < 2; i++)
      statuses.push(
        (await adapter.fetch("/pay", encryptedPost(message))).status,
      );
    expect(statuses).toEqual([200, 409]);
  });

  it("refuse a second encryptedRoute() with another decryptor", async () => {
    const app = makeApp();
    app.adapter.post(
      "/echo",
      encryptedRoute(createDecryptor({ keys: pair().privateKey })),
      (_req, res) => {
        res.send("ran");
      },
    );
    expect((await app.call("/echo", json([1]))).status).toBe(415);
  });
});

describe("a reply that is not the encrypted one", () => {
  const { publicKey } = pair();
  /** `encryptedFetch()` over a server that answers `response`. */
  const answered = (response: Response) =>
    encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
      fetch: async () => response,
    })("http://x/echo", json([1]));

  it("is refused when it is plain and not an error", async () => {
    for (const status of [200, 201, 206, 302]) {
      const failure = await answered(new Response("<html>", { status })).catch(
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(PlaintextReplyError);
      expect(failure).toMatchObject({ name: "PlaintextReplyError", status });
    }
  });

  it("is passed on, marked, when it is a plain error", async () => {
    for (const status of [400, 404, 429, 502]) {
      const response = await answered(new Response("plain", { status }));
      expect(response.encrypted).toBe(false);
      expect(response.status).toBe(status);
      expect(await response.text()).toBe("plain");
    }
  });

  it("is refused when it says it is encrypted and is not", async () => {
    for (const body of [null, "", "nothing of the kind"]) {
      const failure = await answered(
        new Response(body, { headers: { "Content-Type": MEDIA_TYPE } }),
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(DecryptionError);
    }
  });

  it("is refused under another status than the one that was sealed", async () => {
    const app = echo();
    app.adapter.get("/denied", (_req, res) => {
      res.status(403).send("no");
    });
    for (const [path, status] of [
      ["/denied", 200],
      ["/echo", 500],
    ] as const) {
      const call = (changed: number | undefined) =>
        encryptedFetch(createEncryptor({ publicKeys: app.publicKey }), {
          fetch: async (request) => {
            const response = await app.adapter.fetch(request);
            return new Response(response.body, {
              status: changed ?? response.status,
              headers: response.headers,
            });
          },
        })(`http://x${path}`);
      expect((await call(undefined)).encrypted).toBe(true); // control
      const failure = await call(status).catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: "DECRYPTION_FAILED" });
    }
  });

  it("is refused when it answers another request", async () => {
    const app = echo();
    const replies: Response[] = [];
    const call = encryptedFetch(
      createEncryptor({ publicKeys: app.publicKey }),
      {
        fetch: async (request) => {
          replies.push(await app.adapter.fetch(request));
          // Always the first one's.
          return replies[0].clone() as Response;
        },
      },
    );
    expect(await (await call("http://x/echo", json([1]))).json()).toEqual([1]);
    const failure = await call("http://x/echo", json([2])).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "DECRYPTION_FAILED" });
  });
});

describe("a key the server no longer has", () => {
  it("is fetched again once from the key route, and the request sent again", async () => {
    const old = pair("old");
    const current = pair("new");
    const decryptor = createDecryptor({ keys: current.privateKey });
    const adapter = new BunHttpAdapter();
    let stale = true;
    adapter.get("/keys", publicKeys(decryptor));
    adapter.post("/echo", encryptedRoute(decryptor), (req, res) => {
      res.json(req.body);
    });
    const sent: string[] = [];
    let loads = 0;
    const call = encryptedFetch(
      createEncryptor({
        publicKeys: async () => {
          loads++;
          if (stale) {
            stale = false;
            return old.publicKey;
          }
          const response = await adapter.fetch("/keys");
          expect(response.headers.get("Cache-Control")).toBe("no-cache");
          const { publicKeys: keys } = (await response.json()) as {
            publicKeys: string[];
          };
          expect(keys).toEqual([current.publicKey]);
          return keys;
        },
      }),
      {
        fetch: (request) => {
          sent.push(request.method);
          return adapter.fetch(request);
        },
      },
    );
    const [a, b] = await Promise.all([
      call("http://x/echo", json(["a"])),
      call("http://x/echo", json(["b"])),
    ]);
    expect([await a.json(), await b.json()]).toEqual([["a"], ["b"]]);
    expect(sent).toHaveLength(4);
    // One load for both, and none for the next request.
    expect(loads).toBe(2);
    await call("http://x/echo", json(["c"]));
    expect(loads).toBe(2);
    expect(sent).toHaveLength(5);
  });

  it("is not tried twice when it is built in, or still the same", async () => {
    const app = echo();
    const { publicKey } = pair("old");
    for (const source of [publicKey, async () => publicKey]) {
      let sent = 0;
      const response = await encryptedFetch(
        createEncryptor({ publicKeys: source }),
        {
          fetch: (request) => {
            sent++;
            return app.adapter.fetch(request);
          },
        },
      )("http://x/echo", json([1]));
      expect([response.status, response.encrypted, sent]).toEqual([
        422,
        false,
        1,
      ]);
      expect(await response.json()).toMatchObject({ code: "UNKNOWN_KEY" });
    }
  });

  it("leads to no request at all when the keys cannot be loaded", async () => {
    let sent = 0;
    const call = encryptedFetch(
      createEncryptor({
        publicKeys: () => Promise.reject(new Error("no key route")),
      }),
      {
        fetch: async () => {
          sent++;
          return new Response();
        },
      },
    );
    const failure = await call("http://x/echo", json([1])).catch(
      (error: unknown) => error,
    );
    expect(failure).toEqual(new Error("no key route"));
    expect(sent).toBe(0);
  });
});

describe("publicKeys()", () => {
  it("answers the first key of the ring alone, and asks a keys function again", async () => {
    const [a, b] = [pair("a"), pair("b")];
    let keys = [a.privateKey];
    const decryptor = createDecryptor({ keys: () => keys });
    const adapter = new BunHttpAdapter();
    adapter.get("/keys", publicKeys(decryptor));
    const read = async () => {
      const text = await (await adapter.fetch("/keys")).text();
      expect(text).not.toContain("bxk1");
      return JSON.parse(text) as unknown;
    };
    expect(await read()).toEqual({ publicKeys: [a.publicKey] });
    keys = [b.privateKey, a.privateKey];
    // Within ten seconds of the last load, the ring stands.
    expect(await read()).toEqual({ publicKeys: [a.publicKey] });
    const real = performance.now.bind(performance);
    performance.now = () => real() + 11_000;
    try {
      expect(await read()).toEqual({ publicKeys: [b.publicKey] });
    } finally {
      performance.now = real;
    }
  });

  it("is an error when there has never been a key, and the last one while loading fails", async () => {
    const { privateKey, publicKey } = pair();
    let down = true;
    const decryptor = createDecryptor({
      keys: () => {
        if (down) throw new Error("down");
        return privateKey;
      },
    });
    const adapter = new BunHttpAdapter();
    adapter.get("/keys", publicKeys(decryptor));
    const real = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => real() + ahead;
    try {
      expect((await adapter.fetch("/keys")).status).toBe(500);
      down = false;
      ahead += 11_000;
      expect((await adapter.fetch("/keys")).status).toBe(200);
      down = true;
      ahead += 11_000;
      expect(await (await adapter.fetch("/keys")).json()).toEqual({
        publicKeys: [publicKey],
      });
    } finally {
      performance.now = real;
    }
  });
});

describe("options of the wrong kind", () => {
  it("are refused when the route is made", () => {
    const decryptor = createDecryptor({ keys: pair().privateKey });
    const other = {
      decrypt: async () => 1,
      stats: () => [],
      "~channel": async () => "MALFORMED",
    };
    expect(() => encryptedRoute(other)).toThrow(
      "encryptedRoute() takes what createDecryptor() returns",
    );
    expect(() => publicKeys(other)).toThrow(
      "publicKeys() takes what createDecryptor() returns",
    );
    for (const [options, message] of [
      [{ required: "false" }, "required must be true or false"],
      [{ path: "/x" }, "path must be a function"],
      [{ replay: true }, "replay.store must be memoryReplayStore()"],
      [{ replay: {} }, "replay.store must be memoryReplayStore()"],
      [
        { replay: { store: memoryReplayStore(), windowMs: 0 } },
        "replay.windowMs must be",
      ],
      [
        { replay: { store: memoryReplayStore(), windowMs: "60" } },
        "replay.windowMs must be",
      ],
    ] as const)
      expect(() => encryptedRoute(decryptor, options as never)).toThrow(
        message,
      );
    expect(() =>
      encryptedFetch({ encrypt: async () => "" as never } as never),
    ).toThrow("encryptedFetch() takes what createEncryptor() returns");
  });
});

describe("requirePostQuantum on createEncryptor()", () => {
  const { publicKey } = pair();

  it("refuses to encrypt where there is no ML-KEM, and nothing is sent", async () => {
    const encryptor = createEncryptor({
      publicKeys: publicKey,
      requirePostQuantum: true,
    });
    let sent = 0;
    const call = encryptedFetch(encryptor, {
      fetch: async () => {
        sent++;
        return new Response();
      },
    });
    await withoutMlKem(async () => {
      for (const attempt of [
        () => encryptor.encrypt("x", { purpose: "card" }),
        () => call("http://x/echo", json([1])),
      ]) {
        const failure = await attempt().catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(EncryptionUnsupportedError);
        expect(failure).toMatchObject({ reason: "post-quantum" });
      }
    });
    expect(sent).toBe(0);
    // Control: with ML-KEM it encrypts; without the option, it falls back.
    await encryptor.encrypt("x", { purpose: "card" });
    await withoutMlKem(() =>
      createEncryptor({ publicKeys: publicKey }).encrypt("x", {
        purpose: "card",
      }),
    );
  });

  it("must be a boolean", () => {
    for (const value of ["true", "false", "", 1, null])
      expect(() =>
        createEncryptor({
          publicKeys: publicKey,
          requirePostQuantum: value as never,
        }),
      ).toThrow("requirePostQuantum must be true or false");
  });
});
