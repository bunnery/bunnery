/**
 * `idempotency()` (`./http`): one run per key, its response replayed; the
 * 400/401/409/422 answers; scopes; the store policy; refused and warned
 * drivers; the options' checks. Each guard has a negative control: the same
 * request without the middleware (or with the guard off) runs again.
 */
import { describe, expect, spyOn, test } from "bun:test";
import process from "node:process";
import type {
  BunRequest,
  BunResponse,
  RouterErrorMiddlewareHandler,
} from "@bunnery/common";
import {
  BunHttpAdapter,
  BunRouter,
  ConfigError,
  createDeferred,
  noopLogger,
  validate,
} from "@bunnery/common";
import { z } from "zod";
import type { Cache, CacheDriver } from "../../lib/index";
import { createCache, memoryDriver } from "../../lib/index";
import type { IdempotencyOptions } from "../../lib/http/index";
import { idempotency } from "../../lib/http/index";
import { parseIdempotencyKey } from "../../lib/http/idempotency";
import { faulty } from "../../lib/testing/index";
import { makeHttpCache } from "./helpers";

/** A user id from `x-user`, as an authentication middleware would leave it. */
const byUser = (req: BunRequest): string | undefined =>
  req.headersObj.get("x-user") ?? undefined;

interface Setup {
  /** The cache the middleware keeps records in. */
  cache: Cache;
  /** The router: `POST /pay` and `PATCH /pay` behind the middleware. */
  router: BunRouter;
  /** How many times the handler ran. */
  runs: () => number;
  /** Sends `POST /pay` (or `init.method`) with `key` and `user`. */
  send: (
    key: string | undefined,
    init?: RequestInit & {
      /** The `x-user` header. */
      user?: string;
      /** The path. Defaults to `/pay`. */
      path?: string;
    },
  ) => Promise<Response>;
  /** Resolves once no claim is held for the last key (its record written or dropped). */
  settled: () => Promise<void>;
}

/** A router with the middleware on `/pay`; `answer` decides each run's response. */
function setup(
  options: Partial<IdempotencyOptions> = {},
  answer: (req: BunRequest, res: BunResponse, run: number) => unknown = (
    req,
    res,
    run,
  ) => {
    res.cookie("session", "s1");
    res.status(201).json({ run, body: req.body });
  },
  cache: Cache = makeHttpCache(),
  mount = true,
): Setup {
  const router = new BunRouter();
  let runs = 0;
  const handlers = [
    ...(mount ? [idempotency(cache, { scope: byUser, ...options })] : []),
    async (req: BunRequest, res: BunResponse) => {
      runs++;
      await answer(req, res, runs);
    },
  ];
  router.post("/pay", ...handlers);
  router.patch("/pay", ...handlers);
  router.get("/pay", ...handlers);
  router.post("/other", ...handlers);
  router.use(((error, _req, res, _next) => {
    res.status(500).send(String(error));
  }) satisfies RouterErrorMiddlewareHandler);
  let pending: Promise<Response> | undefined;
  return {
    cache,
    router,
    runs: () => runs,
    send: (key, init = {}) => {
      const headers = new Headers(init.headers);
      if (key !== undefined) {
        headers.set("idempotency-key", key);
      }
      headers.set("x-user", init.user ?? "alice");
      if (init.body !== undefined && !headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
      pending = router.fetch(init.path ?? "/pay", {
        method: "POST",
        ...init,
        headers,
      });
      return pending;
    },
    settled: async () => {
      // A record is written (or dropped) and the claim released after the
      // answer: a retry made at once may still see the claim.
      await pending;
      await Bun.sleep(20);
    },
  };
}

const PAYMENT = JSON.stringify({ amount: 100 });

describe("first run, retry, replay", () => {
  test("a retry replays the first response without running the handler", async () => {
    const t = setup();
    const first = await t.send("k-1", { body: PAYMENT });
    expect(first.status).toBe(201);
    expect(first.headers.get("set-cookie")).toContain("session=s1");
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    const firstBody = await first.text();
    await t.settled();
    const retry = await t.send("k-1", { body: PAYMENT });
    expect(retry.status).toBe(201);
    expect(await retry.text()).toBe(firstBody);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    expect(retry.headers.get("content-type")).toContain("application/json");
    // Never replayed: another client's session must not be set again.
    expect(retry.headers.get("set-cookie")).toBeNull();
    expect(t.runs()).toBe(1);
  });

  test("the control: without the middleware the retry runs again", async () => {
    const t = setup({}, undefined, makeHttpCache(), false);
    await t.send("k-1", { body: PAYMENT });
    await t.send("k-1", { body: PAYMENT });
    expect(t.runs()).toBe(2);
  });

  test("a request without a key, or of an unlisted method, passes through", async () => {
    const t = setup();
    await t.send(undefined, { body: PAYMENT });
    await t.send(undefined, { body: PAYMENT });
    await t.send("k-get", { method: "GET" });
    await t.settled();
    await t.send("k-get", { method: "GET" });
    expect(t.runs()).toBe(4);
    expect(await t.cache.get("g:k-get")).toBeUndefined();
  });

  test("replayedHeader: false sends none, and a custom name is used", async () => {
    const quiet = setup({ replayedHeader: false });
    await quiet.send("k", { body: PAYMENT });
    await quiet.settled();
    const replay = await quiet.send("k", { body: PAYMENT });
    expect(replay.headers.get("idempotent-replayed")).toBeNull();
    expect(quiet.runs()).toBe(1);
    const named = setup({ replayedHeader: "x-replayed" });
    await named.send("k", { body: PAYMENT });
    await named.settled();
    expect(
      (await named.send("k", { body: PAYMENT })).headers.get("x-replayed"),
    ).toBe("true");
  });

  test("replayHeaders.omit leaves more headers out; x-request-id and date never replay", async () => {
    const t = setup({ replayHeaders: { omit: ["X-Trace"] } }, (_req, res) => {
      res.setHeader("x-trace", "t1");
      res.setHeader("x-kept", "k1");
      res.setHeader("x-request-id", "first-id");
      res.status(200).send("ok");
    });
    await t.send("k", { body: PAYMENT });
    await t.settled();
    const replay = await t.send("k", { body: PAYMENT });
    expect(replay.headers.get("x-kept")).toBe("k1");
    expect(replay.headers.get("x-trace")).toBeNull();
    expect(replay.headers.get("x-request-id")).toBeNull();
  });

  test("a replay carries the stored ETag; a POST is never answered 304", async () => {
    const t = setup({}, (_req, res) => {
      res.setHeader("etag", '"v1"');
      res.status(200).send("body");
    });
    await t.send("k", { body: PAYMENT });
    await t.settled();
    const replay = await t.send("k", {
      body: PAYMENT,
      headers: { "if-none-match": '"v1"' },
    });
    expect(replay.status).toBe(200);
    expect(replay.headers.get("etag")).toBe('"v1"');
    expect(t.runs()).toBe(1);
  });
});

describe("a key reused for a different request is 422", () => {
  test.each([
    ["another body", { body: JSON.stringify({ amount: 999 }) }],
    ["another path", { body: PAYMENT, path: "/other" }],
    ["another query", { body: PAYMENT, path: "/pay?coupon=1" }],
    ["another method", { body: PAYMENT, method: "PATCH" }],
  ] as const)("%s", async (_name, init) => {
    const t = setup();
    await t.send("k", { body: PAYMENT });
    await t.settled();
    const reused = await t.send("k", init);
    expect(reused.status).toBe(422);
    expect(reused.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(await reused.json()).toMatchObject({
      status: 422,
      code: "idempotency-key-reused",
      type: "https://bunnery.kingsleyweb.net/cache/idempotency/#idempotency-key-reused",
    });
    expect(t.runs()).toBe(1);
  });

  test("the control: fingerprint: false replays whatever the request", async () => {
    const t = setup({ fingerprint: false });
    await t.send("k", { body: PAYMENT });
    await t.settled();
    const other = await t.send("k", { body: JSON.stringify({ amount: 999 }) });
    expect(other.status).toBe(201);
    expect(other.headers.get("idempotent-replayed")).toBe("true");
    expect(t.runs()).toBe(1);
  });

  test("a custom fingerprint decides what counts", async () => {
    const t = setup({
      fingerprint: (req) => req.headersObj.get("x-order") ?? "",
    });
    await t.send("k", { body: PAYMENT, headers: { "x-order": "1" } });
    await t.settled();
    expect(
      (await t.send("k", { body: "{}", headers: { "x-order": "1" } })).status,
    ).toBe(201);
    expect(
      (await t.send("k", { body: PAYMENT, headers: { "x-order": "2" } }))
        .status,
    ).toBe(422);
    expect(t.runs()).toBe(1);
  });
});

describe("while the first request runs", () => {
  test("twenty concurrent duplicates: one run, the rest 409 with Retry-After", async () => {
    const gate = createDeferred<void>();
    const t = setup({}, async (_req, res) => {
      await gate.promise;
      res.status(201).send("done");
    });
    const first = t.send("k", { body: PAYMENT });
    await Bun.sleep(10);
    const rest = await Promise.all(
      Array.from({ length: 19 }, () => t.send("k", { body: PAYMENT })),
    );
    for (const response of rest) {
      expect(response.status).toBe(409);
      expect(response.headers.get("retry-after")).toBe("1");
      expect(((await response.json()) as { code: string }).code).toBe(
        "idempotency-key-in-flight",
      );
    }
    gate.resolve();
    expect((await first).status).toBe(201);
    expect(t.runs()).toBe(1);
  });

  test("twenty duplicates sent at the same instant: one run", async () => {
    const gate = createDeferred<void>();
    const t = setup({}, async (_req, res) => {
      await gate.promise;
      res.status(201).send("done");
    });
    const all = Array.from({ length: 20 }, () =>
      t.send("k", { body: PAYMENT }),
    );
    await Bun.sleep(50);
    gate.resolve();
    const statuses = (await Promise.all(all)).map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    expect(t.runs()).toBe(1);
  });

  test("a claim won after the holder finished replays: the record is read again under the claim", async () => {
    // The first request's claim waits on a gate, so a second request runs to
    // the end in between: the first then finds the lock free.
    const inner = memoryDriver();
    const gate = createDeferred<void>();
    let calls = 0;
    const driver: CacheDriver = Object.assign(faulty(inner), {
      acquireLock: async (
        ns: string,
        key: string,
        owner: string,
        ttlMs: number,
      ): Promise<boolean> => {
        calls++;
        if (calls === 1) {
          await gate.promise;
        }
        return await inner.acquireLock!(ns, key, owner, ttlMs);
      },
    });
    const t = setup({}, undefined, createCache({ driver, sweepInterval: 0 }));
    const late = t.router.fetch("/pay", {
      method: "POST",
      headers: {
        "idempotency-key": "k",
        "x-user": "alice",
        "content-type": "application/json",
      },
      body: PAYMENT,
    });
    await Bun.sleep(10);
    expect((await t.send("k", { body: PAYMENT })).status).toBe(201);
    await t.settled();
    gate.resolve();
    const answer = await late;
    expect(answer.headers.get("idempotent-replayed")).toBe("true");
    expect(t.runs()).toBe(1);
  });

  test("a different request with the running key is 422, not 409", async () => {
    const gate = createDeferred<void>();
    const t = setup({}, async (_req, res) => {
      await gate.promise;
      res.status(201).send("done");
    });
    const first = t.send("k", { body: PAYMENT });
    await Bun.sleep(10);
    expect(
      (await t.send("k", { body: JSON.stringify({ amount: 1 }) })).status,
    ).toBe(422);
    gate.resolve();
    await first;
  });

  test("the claim is renewed while the handler runs past lockTtl", async () => {
    const t = setup({ lockTtl: 300 }, async (_req, res) => {
      await Bun.sleep(1_000);
      res.status(201).send("done");
    });
    const first = t.send("k", { body: PAYMENT });
    await Bun.sleep(600);
    expect((await t.send("k", { body: PAYMENT })).status).toBe(409);
    await first;
    expect(t.runs()).toBe(1);
  });

  test("the control: a lock whose holder cannot renew it lets the duplicate run", async () => {
    // A driver whose re-acquire by the owner is refused, as the file driver's
    // was, and whose later writes are dropped: neither the claim nor the
    // pending record outlives lockTtl although the handler still runs.
    const inner = memoryDriver();
    const renewals = new Set<string>();
    let writes = 0;
    const driver: CacheDriver = Object.assign(faulty(inner), {
      acquireLock: async (
        ns: string,
        key: string,
        owner: string,
        ttlMs: number,
      ): Promise<boolean> => {
        const id = `${key}\n${owner}`;
        if (renewals.has(id)) {
          return false;
        }
        renewals.add(id);
        return await inner.acquireLock!(ns, key, owner, ttlMs);
      },
      set: async (
        ns: string,
        entry: Parameters<CacheDriver["set"]>[1],
      ): Promise<"stored" | "fenced"> => {
        writes++;
        return writes === 1 ? await inner.set(ns, entry) : "stored";
      },
    });
    const cache = createCache({ driver, sweepInterval: 0 });
    const t = setup(
      { lockTtl: 300, fingerprint: false },
      async (_req, res) => {
        await Bun.sleep(1_000);
        res.status(201).send("done");
      },
      cache,
    );
    const first = t.send("k", { body: PAYMENT });
    await Bun.sleep(600);
    const duplicate = await t.send("k", { body: PAYMENT });
    await first;
    expect(duplicate.status).toBe(201);
    expect(t.runs()).toBe(2);
  });
});

describe("what is kept", () => {
  test("a thrown handler (500) is not kept: the retry runs", async () => {
    const t = setup({}, (_req, res, run) => {
      if (run === 1) {
        throw new Error("boom");
      }
      res.status(201).send("ok");
    });
    expect((await t.send("k", { body: PAYMENT })).status).toBe(500);
    await t.settled();
    expect((await t.send("k", { body: PAYMENT })).status).toBe(201);
    expect(t.runs()).toBe(2);
  });

  test("on an adapter, its own error answer releases the key too", async () => {
    const adapter = new BunHttpAdapter(0);
    const cache = makeHttpCache();
    let runs = 0;
    adapter.post(
      "/pay",
      idempotency(cache, { scope: "global" as const }),
      (_req, res) => {
        runs++;
        if (runs === 1) {
          throw new Error("boom");
        }
        res.status(201).send("ok");
      },
    );
    const send = () =>
      adapter.fetch("/pay", {
        method: "POST",
        headers: { "idempotency-key": "k" },
        body: "{}",
      });
    expect((await send()).status).toBe(500);
    await Bun.sleep(20);
    expect((await send()).status).toBe(201);
    expect(runs).toBe(2);
  });

  describe("a 4xx the adapter's error handling answers", () => {
    /** An adapter with `POST /pay` behind the middleware and `validate()`; `errorHandler` answers what it refuses. */
    function validating(errorHandler?: (res: BunResponse) => void): {
      send: (body: string) => Promise<Response>;
      runs: () => number;
    } {
      const adapter = new BunHttpAdapter(0, { logger: noopLogger });
      let runs = 0;
      adapter.post(
        "/pay",
        idempotency(makeHttpCache(), { scope: () => "ada" }),
        validate({ body: z.object({ amount: z.number().positive() }) }),
        (_req, res) => {
          runs++;
          res.status(201).json({ ok: true });
        },
      );
      if (errorHandler !== undefined) {
        adapter.setErrorHandler((_error, _req, res) => errorHandler(res));
      }
      const send = async (body: string): Promise<Response> => {
        const response = await adapter.fetch("/pay", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": "k",
          },
          body,
        });
        await Bun.sleep(20);
        return response;
      };
      return { send, runs: () => runs };
    }

    test("a validate() 400 on the final error page is kept and replayed", async () => {
      const t = validating();
      const bad = JSON.stringify({ amount: -5 });
      const first = await t.send(bad);
      const page = await first.text();
      expect(first.status).toBe(400);
      const retry = await t.send(bad);
      expect(retry.status).toBe(400);
      expect(retry.headers.get("idempotent-replayed")).toBe("true");
      expect(await retry.text()).toBe(page);
      expect(t.runs()).toBe(0);
    });

    test("a setErrorHandler() handler's 400 is kept and replayed", async () => {
      const t = validating((res) => {
        res.status(400).json({ problem: "amount" });
      });
      const bad = JSON.stringify({ amount: -5 });
      expect((await t.send(bad)).status).toBe(400);
      const retry = await t.send(bad);
      expect(retry.status).toBe(400);
      expect(retry.headers.get("idempotent-replayed")).toBe("true");
      expect(await retry.json()).toEqual({ problem: "amount" });
    });

    test("the same key with another body is still 422 (control)", async () => {
      const t = validating();
      expect((await t.send(JSON.stringify({ amount: -5 }))).status).toBe(400);
      expect((await t.send(JSON.stringify({ amount: 7 }))).status).toBe(422);
    });
  });

  test.each([408, 409, 425, 429, 500, 503])(
    "%i is not kept by default",
    async (status) => {
      const t = setup({}, (_req, res) => {
        res.status(status).send("no");
      });
      await t.send("k", { body: PAYMENT });
      await t.settled();
      await t.send("k", { body: PAYMENT });
      expect(t.runs()).toBe(2);
    },
  );

  test.each([200, 201, 204, 302, 400, 404, 422])(
    "%i is kept by default",
    async (status) => {
      const t = setup({}, (_req, res) => {
        res.status(status).send(status === 204 ? undefined : "yes");
      });
      await t.send("k", { body: PAYMENT });
      await t.settled();
      const replay = await t.send("k", { body: PAYMENT });
      expect(replay.status).toBe(status);
      expect(t.runs()).toBe(1);
    },
  );

  test("store decides by status", async () => {
    const t = setup({ store: (status) => status < 300 }, (_req, res) => {
      res.status(400).send("bad");
    });
    await t.send("k", { body: PAYMENT });
    await t.settled();
    await t.send("k", { body: PAYMENT });
    expect(t.runs()).toBe(2);
  });

  test("a streamed response completes, then its key answers 409 unreplayable and never runs again", async () => {
    const t = setup({}, (_req, res) => {
      res.status(200);
      void res.write("part one ");
      void res.end("part two");
    });
    const first = await t.send("k", { body: PAYMENT });
    expect(await first.text()).toBe("part one part two");
    await t.settled();
    const retry = await t.send("k", { body: PAYMENT });
    expect(retry.status).toBe(409);
    expect(((await retry.json()) as { code: string }).code).toBe(
      "idempotency-response-unreplayable",
    );
    expect(t.runs()).toBe(1);
  });
});

describe("scope", () => {
  test("two callers with the same key each get their own run and answer", async () => {
    const t = setup({}, (req, res, run) => {
      res.status(201).json({ run, user: req.headersObj.get("x-user") });
    });
    await t.send("k", { body: PAYMENT, user: "alice" });
    await t.settled();
    const bob = await t.send("k", { body: PAYMENT, user: "bob" });
    expect(await bob.json()).toEqual({ run: 2, user: "bob" });
    expect(t.runs()).toBe(2);
  });

  test('the control: scope "global" hands bob alice\'s answer, and warns', async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const t = setup({ scope: "global" }, (req, res, run) => {
        res.status(201).json({ run, user: req.headersObj.get("x-user") });
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('scope "global"');
      await t.send("k", { body: PAYMENT, user: "alice" });
      await t.settled();
      const bob = await t.send("k", { body: PAYMENT, user: "bob" });
      expect(await bob.json()).toEqual({ run: 1, user: "alice" });
    } finally {
      warn.mockRestore();
    }
  });

  test("a request scope answers undefined for is 401, and runs nothing", async () => {
    const t = setup({ scope: () => undefined });
    const response = await t.send("k", { body: PAYMENT });
    expect(response.status).toBe(401);
    expect(t.runs()).toBe(0);
  });

  test("an async scope works", async () => {
    const t = setup({ scope: async (req) => byUser(req) });
    await t.send("k", { body: PAYMENT });
    await t.settled();
    await t.send("k", { body: PAYMENT });
    expect(t.runs()).toBe(1);
  });

  test("a scope and key pair cannot reach another pair through the boundary", async () => {
    const t = setup({ scope: (req) => req.headersObj.get("x-user") ?? "" });
    // ("ab", "c") and ("a", "bc") join to the same string without the length.
    await t.send("c", { body: PAYMENT, user: "ab" });
    await t.settled();
    await t.send("bc", { body: PAYMENT, user: "a" });
    expect(t.runs()).toBe(2);
  });
});

describe("keys", () => {
  test("a quoted key and its bare form are the same key", async () => {
    const t = setup();
    await t.send('"order-7"', { body: PAYMENT });
    await t.settled();
    const bare = await t.send("order-7", { body: PAYMENT });
    expect(bare.headers.get("idempotent-replayed")).toBe("true");
    expect(t.runs()).toBe(1);
  });

  test.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["too long", "k".repeat(256)],
    ["a control character", "a\u0001b"],
    ["an empty quoted string", '""'],
    ["an unterminated quote", '"abc'],
    ["a bad escape", '"a\\nb"'],
  ])("%s is 400 idempotency-key-invalid", async (_name, key) => {
    const t = setup();
    const response = await t.router.fetch("/pay", {
      method: "POST",
      headers: [
        ["idempotency-key", key],
        ["x-user", "alice"],
      ],
      body: PAYMENT,
    });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe(
      "idempotency-key-invalid",
    );
    expect(t.runs()).toBe(0);
  });

  test("parseIdempotencyKey", () => {
    expect(parseIdempotencyKey("abc", 255)).toBe("abc");
    expect(parseIdempotencyKey("  abc\t", 255)).toBe("abc");
    expect(parseIdempotencyKey('"a\\"b\\\\c"', 255)).toBe('a"b\\c');
    expect(parseIdempotencyKey("a b", 255)).toBe("a b");
    expect(parseIdempotencyKey("k".repeat(10), 10)).toBe("k".repeat(10));
    expect(parseIdempotencyKey("k".repeat(11), 10)).toBeUndefined();
    expect(parseIdempotencyKey('"kkk"', 2)).toBeUndefined();
    expect(parseIdempotencyKey("a\u007Fb", 255)).toBeUndefined();
    expect(parseIdempotencyKey("é", 255)).toBeUndefined();
  });

  test("required: a missing key is 400 idempotency-key-missing", async () => {
    const t = setup({ required: true });
    const response = await t.send(undefined, { body: PAYMENT });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "idempotency-key-missing",
      type: "https://bunnery.kingsleyweb.net/cache/idempotency/#idempotency-key-missing",
    });
    expect(t.runs()).toBe(0);
  });

  test("maxKeyLength and header are honoured", async () => {
    const t = setup({ maxKeyLength: 4, header: "X-Key" });
    const long = await t.router.fetch("/pay", {
      method: "POST",
      headers: { "x-key": "12345", "x-user": "alice" },
      body: PAYMENT,
    });
    expect(long.status).toBe(400);
    // The default header is not read once another is named.
    await t.send("1234", { body: PAYMENT });
    await t.send("1234", { body: PAYMENT });
    expect(t.runs()).toBe(2);
  });
});

describe("drivers", () => {
  test("a driver that cannot lock is refused", () => {
    const inner = memoryDriver();
    const lockless = faulty(inner);
    Object.defineProperty(lockless, "capabilities", {
      value: { ...inner.capabilities, lock: false },
    });
    const cache = createCache({ driver: lockless, sweepInterval: 0 });
    expect(() => idempotency(cache, { scope: byUser })).toThrow(ConfigError);
    expect(() => idempotency(cache, { scope: byUser })).toThrow("cannot lock");
  });

  test("a one-process driver warns outside tests, once per middleware", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const before = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      idempotency(makeHttpCache(), { scope: byUser });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain("one process only");
      process.env.NODE_ENV = "test";
      idempotency(makeHttpCache(), { scope: byUser });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      process.env.NODE_ENV = before;
      warn.mockRestore();
    }
  });

  test("a cache that cannot claim the key runs nothing: the error handlers answer", async () => {
    const driver = faulty(memoryDriver(), { failOn: ["acquireLock"] });
    const cache = createCache({ driver, sweepInterval: 0 });
    const t = setup({}, undefined, cache);
    const response = await t.send("k", { body: PAYMENT });
    expect(response.status).toBe(500);
    expect(t.runs()).toBe(0);
  });

  test("records are encrypted at rest with the cache", async () => {
    const cache = makeHttpCache({
      encrypt: { keys: [{ id: "k1", key: new Uint8Array(32).fill(3) }] },
    });
    const t = setup(
      {},
      (_req, res) => {
        res.status(201).send("card ending 4242");
      },
      cache,
    );
    await t.send("k", { body: PAYMENT });
    await t.settled();
    const replay = await t.send("k", { body: PAYMENT });
    expect(await replay.text()).toBe("card ending 4242");
  });
});

describe("options are checked when the middleware is built", () => {
  const cache = makeHttpCache();
  test.each([
    [
      "no options",
      undefined,
      'idempotency(): options are required, with a scope: (req) => the caller\'s id, or "global"',
    ],
    [
      "no scope",
      {},
      'idempotency(): scope is required: a function answering whose keys these are (a user or account id), or "global" to share one key space between every caller',
    ],
    [
      "a bad header",
      { header: "bad header" },
      'idempotency(): header must be a header name, got "bad header"',
    ],
    [
      "no methods",
      { methods: [] },
      "idempotency(): methods must be a non-empty list of HTTP methods",
    ],
    [
      "a bad required",
      { required: "yes" },
      "idempotency(): required must be true or false",
    ],
    [
      "a bad maxKeyLength",
      { maxKeyLength: 0 },
      "idempotency(): maxKeyLength must be a positive whole number, got 0",
    ],
    [
      "a bad ttl",
      { ttl: -1 },
      "idempotency(): ttl must be a positive number of milliseconds, got -1",
    ],
    [
      "a bad lockTtl",
      { lockTtl: Number.NaN },
      "idempotency(): lockTtl must be a positive number of milliseconds, got NaN",
    ],
    [
      "a bad fingerprint",
      { fingerprint: true },
      "idempotency(): fingerprint must be a function or false",
    ],
    [
      "a bad store",
      { store: [200] },
      "idempotency(): store must be a function of the status",
    ],
    [
      "a bad omit",
      { replayHeaders: { omit: "x" } },
      "idempotency(): replayHeaders.omit must be a list of header names",
    ],
    [
      "a bad replayedHeader",
      { replayedHeader: "a b" },
      'idempotency(): replayedHeader must be a header name or false, got "a b"',
    ],
  ])("%s", (_name, extra, message) => {
    const options =
      extra === undefined
        ? undefined
        : "scope" in extra || _name === "no scope"
          ? extra
          : { scope: byUser, ...extra };
    expect(() =>
      idempotency(cache, options as unknown as IdempotencyOptions),
    ).toThrow(new ConfigError(message));
  });
});

/** The `paymentId` field of a JSON body a parser read, as a `key` option answers it. */
const paymentIdOf = (req: BunRequest): string | undefined => {
  const body = req.body;
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    ArrayBuffer.isView(body)
  ) {
    return undefined;
  }
  const id = body.paymentId;
  return typeof id === "string" ? id : undefined;
};

/** A payment with its id in the body, where `key: paymentIdOf` reads it. */
const payment = (paymentId: string | undefined) =>
  JSON.stringify(
    paymentId === undefined ? { amount: 100 } : { paymentId, amount: 100 },
  );

describe("the key option", () => {
  test("reads the key from the body: a retry is replayed, the header ignored", async () => {
    const t = setup({ key: paymentIdOf });
    const first = await t.send(undefined, { body: payment("pay-1") });
    expect(first.status).toBe(201);
    await t.settled();
    // A different header and the same body key: the same operation.
    const again = await t.send("some-header-key", { body: payment("pay-1") });
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(t.runs()).toBe(1);
    // The control: another body key runs again, whatever the header says.
    await t.settled();
    await t.send("some-header-key", { body: payment("pay-2") });
    expect(t.runs()).toBe(2);
  });

  test("the control: without the option the header is the key, and the body is not read", async () => {
    const t = setup();
    await t.send("h-1", { body: payment("pay-1") });
    await t.settled();
    await t.send("h-2", { body: payment("pay-1") });
    expect(t.runs()).toBe(2);
  });

  test("no key passes through, and required answers 400 without naming a header", async () => {
    const t = setup({ key: paymentIdOf });
    await t.send(undefined, { body: payment(undefined) });
    await t.send(undefined, { body: payment(undefined) });
    expect(t.runs()).toBe(2);
    const strict = setup({ key: paymentIdOf, required: true });
    const response = await strict.send("ignored", {
      body: payment(undefined),
    });
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain('"code":"idempotency-key-missing"');
    expect(text).not.toContain("header");
    expect(strict.runs()).toBe(0);
  });

  test.each([
    ["empty", ""],
    ["too long", "k".repeat(256)],
    ["a control character", "a\u0001b"],
    ["non-ASCII", "é"],
  ])("a key that is %s is 400 idempotency-key-invalid", async (_name, key) => {
    const t = setup({ key: () => key });
    const response = await t.send(undefined, { body: PAYMENT });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "idempotency-key-invalid",
    });
    expect(t.runs()).toBe(0);
  });

  test("a key function answering something other than a string reaches the error handler", async () => {
    // A number where its type says string: as untyped JavaScript would answer.
    const answers: (string | undefined)[] = [];
    Reflect.apply(Array.prototype.push, answers, [7]);
    const t = setup({ key: () => answers[0] });
    const response = await t.send(undefined, { body: PAYMENT });
    expect(response.status).toBe(500);
    expect(await response.text()).toContain(
      "idempotency(): key must answer a string or undefined, got number",
    );
    expect(t.runs()).toBe(0);
  });

  test("a key function that throws hands its error on, a non-Error as an Error's cause", async () => {
    const thrown = setup({
      key: () => {
        throw new Error("no key here");
      },
    });
    const response = await thrown.send(undefined, { body: PAYMENT });
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("no key here");
    const router = new BunRouter();
    let handed: Error | undefined;
    router.post(
      "/pay",
      idempotency(makeHttpCache(), {
        scope: "global",
        key: () => {
          // eslint-disable-next-line no-throw-literal, @typescript-eslint/only-throw-error -- the case under test: something other than an Error thrown
          throw "a string";
        },
      }),
      (_req: BunRequest, res: BunResponse) => {
        res.json({ ran: true });
      },
    );
    router.use(((error, _req, res, _next) => {
      handed = error instanceof Error ? error : undefined;
      res.status(500).send(String(error));
    }) satisfies RouterErrorMiddlewareHandler);
    const answered = await router.fetch("/pay", {
      method: "POST",
      body: PAYMENT,
    });
    expect(answered.status).toBe(500);
    expect(handed).toBeInstanceOf(Error);
    expect(handed?.cause).toBe("a string");
  });

  test("key and header together, and a key that is not a function, are refused when built", () => {
    const cache = makeHttpCache();
    expect(() =>
      idempotency(cache, {
        scope: "global",
        key: paymentIdOf,
        header: "x-key",
      }),
    ).toThrow(
      "idempotency(): give header or key, not both: key replaces the header lookup",
    );
    const notAFunction: IdempotencyOptions = { scope: "global" };
    Reflect.set(notAFunction, "key", "paymentId");
    expect(() => idempotency(cache, notAFunction)).toThrow(
      "idempotency(): key must be a function answering the request's idempotency key, or undefined for none",
    );
  });
});
