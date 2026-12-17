/**
 * Anyone who sees an encrypted request can send it again, somewhere else as
 * well, and the reply to the copy opens as the reply to the request does. So
 * they can let the request run, hold its reply back, and give the client
 * what a copy was answered. What `encryptedRoute()` refuses must then not
 * pass for the server's answer to a request that has run.
 */
import type { EncryptedRouteOptions } from "../lib/http";
import { createCache, memoryDriver } from "@bunnery/cache";
import { BunHttpAdapter } from "@bunnery/common";
import { describe, expect, it } from "bun:test";
import { createEncryptor, encryptedFetch } from "../lib";
import { toBase64Url } from "../lib/bytes";
import { MEDIA_TYPE, MESSAGE_HEADER } from "../lib/format";
import { encryptedRoute, memoryReplayStore, replayStore } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair } from "./helpers";
import { isSealed, json } from "./httpHelpers";

const TYPE = { "Content-Type": MEDIA_TYPE };

/**
 * A shop that takes payments, and a client of it. Somebody in between lets
 * each payment through, drops its reply and answers with the one to `copy`.
 */
function shop(
  layers: (
    decryptor: ReturnType<typeof createDecryptor>,
    adapter: BunHttpAdapter,
  ) => void,
  copy: (message: Uint8Array<ArrayBuffer>) => Request | Promise<Request>,
) {
  const { privateKey, publicKey } = pair();
  const adapter = new BunHttpAdapter();
  layers(createDecryptor({ keys: privateKey }), adapter);
  let paid = 0;
  adapter.post("/api/pay", (_req, res) => {
    paid++;
    res.json("paid");
  });
  const genuine: boolean[] = [];
  const replies: Response[] = [];
  const pay = async () =>
    encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
      fetch: async (request) => {
        const message = new Uint8Array(await request.clone().arrayBuffer());
        genuine.push(isSealed((await adapter.fetch(request)).headers));
        replies.push(await adapter.fetch(await copy(message)));
        return replies.at(-1)!.clone() as Response;
      },
    })("http://shop.test/api/pay", json(["marker-4242"]));
  return { genuine, paid: () => paid, pay, replies };
}

/** The same message once more. */
const again = (message: Uint8Array<ArrayBuffer>, path = "/api/pay"): Request =>
  new Request(`http://shop.test${path}`, {
    method: "POST",
    headers: TYPE,
    body: message,
  });

const replay = (windowMs?: number): EncryptedRouteOptions => ({
  replay: { store: memoryReplayStore(), windowMs },
});

describe("a copy of a request that has run, refused", () => {
  const COPIES: [
    name: string,
    status: number,
    code: string,
    options: EncryptedRouteOptions,
    copy: Parameters<typeof shop>[1],
  ][] = [
    [
      "on another path",
      400,
      "WRONG_ROUTE",
      {},
      (message) => again(message, "/api/other"),
    ],
    [
      "under another method",
      400,
      "WRONG_ROUTE",
      {},
      (message) => new Request(again(message), { method: "PUT" }),
    ],
    [
      "with another query",
      400,
      "WRONG_ROUTE",
      {},
      (message) => again(message, "/api/pay?a=1"),
    ],
    [
      "moved to the header",
      400,
      "MALFORMED",
      {},
      (message) =>
        new Request("http://shop.test/api/pay", {
          method: "POST",
          headers: { [MESSAGE_HEADER]: toBase64Url(message) },
        }),
    ],
    [
      "later",
      400,
      "EXPIRED",
      replay(40),
      async (message) => {
        await Bun.sleep(60);
        return again(message);
      },
    ],
    ["a second time", 409, "REPLAYED", replay(), (message) => again(message)],
  ];

  for (const [name, status, code, options, copy] of COPIES) {
    it(`is not the server's answer to it: ${name}`, async () => {
      const app = shop((decryptor, adapter) => {
        adapter.use("/api", encryptedRoute(decryptor, options));
      }, copy);
      const response = await app.pay();
      expect([response.status, response.encrypted]).toEqual([status, false]);
      const text = await response.text();
      expect(JSON.parse(text)).toMatchObject({ code });
      expect(text).not.toContain("marker");
      expect([app.genuine, app.paid()]).toEqual([[true], 1]);
    });
  }

  it("is not either when the replay store fails, before it is accepted", async () => {
    let claims = 0;
    const store = {
      claim: () => {
        if (claims++ > 0) throw new Error("the store is down");
        return true;
      },
    };
    const app = shop(
      (decryptor, adapter) => {
        adapter.use("/api", encryptedRoute(decryptor, { replay: { store } }));
      },
      (message) => again(message),
    );
    const response = await app.pay();
    expect([response.status, response.encrypted]).toEqual([500, false]);
    expect([app.genuine, app.paid()]).toEqual([[true], 1]);
  });

  it("is not either by a second encryptedRoute(), which finds it opened", async () => {
    for (const [status, code, copy, inner] of [
      [409, "REPLAYED", (message) => again(message), replay()],
      [
        400,
        "WRONG_ROUTE",
        (message) => again(message),
        // This one is called as if at another address, from the second time on.
        (() => {
          let calls = 0;
          return { path: (req) => (calls++ === 0 ? req.path : "/elsewhere") };
        })(),
      ],
    ] as [
      number,
      string,
      Parameters<typeof shop>[1],
      EncryptedRouteOptions,
    ][]) {
      const app = shop((decryptor, adapter) => {
        adapter.use("/api", encryptedRoute(decryptor));
        adapter.post("/api/pay", encryptedRoute(decryptor, inner));
      }, copy);
      const response = await app.pay();
      expect([response.status, response.encrypted]).toEqual([status, false]);
      expect(await response.json()).toMatchObject({ code });
      expect(app.replies[0].headers.get("Content-Type")).toContain(
        "application/problem+json",
      );
      expect([app.genuine, app.paid()]).toEqual([[true], 1]);
    }
  });

  it("is not either for a HEAD, whose answer has no body", async () => {
    const { privateKey, publicKey } = pair();
    const decryptor = createDecryptor({ keys: privateKey });
    const adapter = new BunHttpAdapter();
    adapter.use(encryptedRoute(decryptor));
    adapter.use(encryptedRoute(decryptor, replay()));
    adapter.get("/page", (_req, res) => {
      res.send("page");
    });
    const statuses: number[] = [];
    const response = await encryptedFetch(
      createEncryptor({ publicKeys: publicKey }),
      {
        fetch: async (request) => {
          statuses.push(
            (await adapter.fetch(request.clone() as Request)).status,
          );
          return adapter.fetch(request);
        },
      },
    )("http://shop.test/page", { method: "HEAD" });
    expect(statuses).toEqual([200]);
    expect([response.status, response.encrypted]).toEqual([409, false]);
  });
});

describe("what an app answers a copy", () => {
  /** A check of who is calling, that the copy was sent without. */
  const signIn = (adapter: BunHttpAdapter): void => {
    let calls = 0;
    adapter.use("/api", (_req, res, next) => {
      if (calls++ === 0) next();
      else res.status(401).json("sign in");
    });
  };

  it("opens as the answer to the request: an error does not say it did not run", async () => {
    const app = shop(
      (decryptor, adapter) => {
        adapter.use("/api", encryptedRoute(decryptor));
        signIn(adapter);
        adapter.post("/api/pay", encryptedRoute(decryptor, replay()));
      },
      (message) => again(message),
    );
    const response = await app.pay();
    expect([response.status, response.encrypted]).toEqual([401, true]);
    expect(app.paid()).toBe(1);
  });

  it("is never reached with `replay` on the first encryptedRoute()", async () => {
    const app = shop(
      (decryptor, adapter) => {
        adapter.use("/api", encryptedRoute(decryptor, replay()));
        signIn(adapter);
        adapter.post("/api/pay", encryptedRoute(decryptor));
      },
      (message) => again(message),
    );
    const response = await app.pay();
    expect([response.status, response.encrypted]).toEqual([409, false]);
    expect(app.paid()).toBe(1);
  });
});

describe("two encryptedRoute()s with a replayStore() each, over one cache", () => {
  it("let a request through once", async () => {
    const cache = createCache({ driver: memoryDriver(), sweepInterval: 0 });
    const options = () => ({ replay: { store: replayStore(cache) } });
    const { privateKey, publicKey } = pair();
    const decryptor = createDecryptor({ keys: privateKey });
    const adapter = new BunHttpAdapter();
    adapter.use(encryptedRoute(decryptor, options()));
    adapter.post("/pay", encryptedRoute(decryptor, options()), (req, res) => {
      res.json(req.body);
    });
    const statuses: number[] = [];
    const response = await encryptedFetch(
      createEncryptor({ publicKeys: publicKey }),
      {
        fetch: async (request) => {
          const reply = await adapter.fetch(request.clone() as Request);
          statuses.push((await adapter.fetch(request)).status);
          return reply;
        },
      },
    )("http://shop.test/pay", json([1]));
    expect([response.status, await response.json()]).toEqual([200, [1]]);
    expect(statuses).toEqual([409]);
    await cache.close();
  });
});
