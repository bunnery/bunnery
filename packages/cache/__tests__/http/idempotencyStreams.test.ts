/**
 * `idempotency()`'s streams, size limits and waiting: `streams: { buffer }`
 * keeping a stream as it is sent, `text/event-stream` and oversized bodies
 * answered `idempotency-response-unreplayable`, `inFlight: { wait }`
 * replaying to duplicates once the first request finishes, and the
 * interplay with `compression()`. Each has its control: the default
 * (refuse, conflict) answering otherwise.
 */
import { describe, expect, test } from "bun:test";
import type { BunRequest, BunResponse } from "@bunnery/common";
import {
  BunRouter,
  compression,
  ConfigError,
  createDeferred,
} from "@bunnery/common";
import type { Cache } from "../../lib/index";
import { createCache, memoryDriver } from "../../lib/index";
import type { IdempotencyOptions } from "../../lib/http/index";
import { idempotency } from "../../lib/http/index";
import { makeHttpCache } from "./helpers";

/** A router with the middleware on `POST /pay`, answered by `answer`. */
function route(
  options: Partial<IdempotencyOptions>,
  answer: (req: BunRequest, res: BunResponse) => unknown,
  cache: Cache = makeHttpCache(),
) {
  const router = new BunRouter();
  let runs = 0;
  router.post(
    "/pay",
    idempotency(cache, { scope: "global", ...options }),
    async (req, res) => {
      runs++;
      await answer(req, res);
    },
  );
  const send = (init: RequestInit = {}) =>
    router.fetch("/pay", {
      method: "POST",
      body: "{}",
      ...init,
      headers: { "idempotency-key": "k", ...init.headers },
    });
  return { router, runs: () => runs, send, cache };
}

/** The `code` of a problem answer. */
async function codeOf(response: Response): Promise<string | undefined> {
  return ((await response.json()) as { code?: string }).code;
}

/** Writes `parts` as a stream, a tick apart. */
async function streamParts(res: BunResponse, parts: string[]): Promise<void> {
  res.status(200).type("text/plain");
  for (const part of parts.slice(0, -1)) {
    void res.write(part);
    await Bun.sleep(1);
  }
  await res.end(parts.at(-1));
}

describe("streams", () => {
  test("{ buffer }: a stream is kept as it is sent, and replayed whole", async () => {
    const t = route({ streams: { buffer: 1024 } }, (_req, res) =>
      streamParts(res, ["one ", "two ", "three"]),
    );
    const first = await t.send();
    expect(await first.text()).toBe("one two three");
    const replay = await t.send();
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(replay.headers.get("content-type")).toContain("text/plain");
    expect(await replay.text()).toBe("one two three");
    expect(t.runs()).toBe(1);
  });

  test("the control: refuse (the default) keeps nothing, so the retry is 409 unreplayable", async () => {
    const t = route({}, (_req, res) => streamParts(res, ["one ", "two"]));
    expect(await (await t.send()).text()).toBe("one two");
    await Bun.sleep(20);
    const retry = await t.send();
    expect(retry.status).toBe(409);
    expect(await codeOf(retry)).toBe("idempotency-response-unreplayable");
    expect(t.runs()).toBe(1);
  });

  test("a stream past the buffer is sent whole, then unreplayable", async () => {
    const t = route({ streams: { buffer: 8 } }, (_req, res) =>
      streamParts(res, ["0123456789", "abcdef"]),
    );
    expect(await (await t.send()).text()).toBe("0123456789abcdef");
    await Bun.sleep(20);
    expect(await codeOf(await t.send())).toBe(
      "idempotency-response-unreplayable",
    );
    expect(t.runs()).toBe(1);
  });

  test("text/event-stream is never kept, even with a buffer", async () => {
    const t = route({ streams: { buffer: 1024 } }, async (_req, res) => {
      res.setHeader("Content-Type", "text/event-stream");
      void res.write("data: 1\n\n");
      await res.end();
    });
    expect(await (await t.send()).text()).toBe("data: 1\n\n");
    await Bun.sleep(20);
    expect(await codeOf(await t.send())).toBe(
      "idempotency-response-unreplayable",
    );
    expect(t.runs()).toBe(1);
  });
});

describe("size limits", () => {
  test("maxBodyBytes: a larger body is sent, then unreplayable", async () => {
    const t = route({ maxBodyBytes: 5 }, (_req, res) => {
      res.status(201).send("0123456789");
    });
    expect(await (await t.send()).text()).toBe("0123456789");
    await Bun.sleep(20);
    expect(await codeOf(await t.send())).toBe(
      "idempotency-response-unreplayable",
    );
    expect(t.runs()).toBe(1);
  });

  test("the control: within maxBodyBytes it replays", async () => {
    const t = route({ maxBodyBytes: 10 }, (_req, res) => {
      res.status(201).send("0123456789");
    });
    await t.send();
    await Bun.sleep(20);
    expect(await (await t.send()).text()).toBe("0123456789");
    expect(t.runs()).toBe(1);
  });

  test("a body the cache will not hold (maxEntryBytes) is unreplayable, never run again", async () => {
    const cache = createCache({
      driver: memoryDriver(),
      sweepInterval: 0,
      maxEntryBytes: 512,
    });
    const t = route(
      {},
      (_req, res) => {
        res.status(201).send("x".repeat(4096));
      },
      cache,
    );
    expect((await t.send()).status).toBe(201);
    await Bun.sleep(20);
    const retry = await t.send();
    expect(retry.status).toBe(409);
    expect(await codeOf(retry)).toBe("idempotency-response-unreplayable");
    expect(t.runs()).toBe(1);
  });
});

describe("inFlight: { wait }", () => {
  test("duplicates are held, then get the first response", async () => {
    const gate = createDeferred<void>();
    const t = route({ inFlight: { wait: 5_000 } }, async (_req, res) => {
      await gate.promise;
      res.status(201).send("paid");
    });
    const first = t.send();
    await Bun.sleep(10);
    const duplicates = Array.from({ length: 5 }, () => t.send());
    await Bun.sleep(30);
    gate.resolve();
    expect(await (await first).text()).toBe("paid");
    for (const duplicate of await Promise.all(duplicates)) {
      expect(duplicate.status).toBe(201);
      expect(duplicate.headers.get("idempotent-replayed")).toBe("true");
      expect(await duplicate.text()).toBe("paid");
    }
    expect(t.runs()).toBe(1);
  });

  test("the control: conflict (the default) answers 409 at once", async () => {
    const gate = createDeferred<void>();
    const t = route({}, async (_req, res) => {
      await gate.promise;
      res.status(201).send("paid");
    });
    const first = t.send();
    await Bun.sleep(10);
    const duplicate = await t.send();
    expect(duplicate.status).toBe(409);
    gate.resolve();
    await first;
  });

  test("a wait that runs out is 409", async () => {
    const gate = createDeferred<void>();
    const t = route({ inFlight: { wait: 100 } }, async (_req, res) => {
      await gate.promise;
      res.status(201).send("paid");
    });
    const first = t.send();
    await Bun.sleep(10);
    const started = Date.now();
    const duplicate = await t.send();
    expect(duplicate.status).toBe(409);
    expect(Date.now() - started).toBeGreaterThanOrEqual(90);
    gate.resolve();
    await first;
  });

  test("when the first's response is not kept, waiting duplicates are told 409 at once", async () => {
    const gate = createDeferred<void>();
    const t = route({ inFlight: { wait: 5_000 } }, async (_req, res) => {
      await gate.promise;
      res.status(503).send("down");
    });
    const first = t.send();
    await Bun.sleep(10);
    const duplicate = t.send();
    await Bun.sleep(20);
    const released = Date.now();
    gate.resolve();
    await first;
    const answer = await duplicate;
    expect(answer.status).toBe(409);
    expect(Date.now() - released).toBeLessThan(1_000);
  });

  test("a duplicate in another process (another middleware, one backend) is woken by reading", async () => {
    const driver = memoryDriver();
    const gate = createDeferred<void>();
    const one = route(
      {},
      async (_req, res) => {
        await gate.promise;
        res.status(201).send("paid");
      },
      createCache({ driver, sweepInterval: 0 }),
    );
    const two = route(
      { inFlight: { wait: 5_000 } },
      (_req, res) => {
        res.status(201).send("second");
      },
      createCache({ driver, sweepInterval: 0 }),
    );
    const first = one.send();
    await Bun.sleep(10);
    const duplicate = two.send();
    await Bun.sleep(30);
    gate.resolve();
    await first;
    expect(await (await duplicate).text()).toBe("paid");
    expect(one.runs() + two.runs()).toBe(1);
  });
});

describe("with compression()", () => {
  const BIG = "payment receipt ".repeat(200);

  test("the kept body is the uncompressed one; a replay is compressed per client", async () => {
    const cache = makeHttpCache();
    const router = new BunRouter();
    router.use(compression());
    let runs = 0;
    router.post(
      "/pay",
      idempotency(cache, { scope: "global" }),
      (_req, res) => {
        runs++;
        res.status(201).type("text/plain").send(BIG);
      },
    );
    const send = (encoding?: string) =>
      router.fetch("/pay", {
        method: "POST",
        body: "{}",
        headers: {
          "idempotency-key": "k",
          ...(encoding === undefined ? {} : { "accept-encoding": encoding }),
        },
      });
    const first = await send("gzip");
    expect(first.headers.get("content-encoding")).toBe("gzip");
    await first.arrayBuffer();
    await Bun.sleep(20);
    const plain = await send();
    expect(plain.headers.get("content-encoding")).toBeNull();
    expect(await plain.text()).toBe(BIG);
    const gzipped = await send("gzip");
    expect(gzipped.headers.get("content-encoding")).toBe("gzip");
    expect(
      new TextDecoder().decode(
        Bun.gunzipSync(new Uint8Array(await gzipped.arrayBuffer())),
      ),
    ).toBe(BIG);
    expect(runs).toBe(1);
  });
});

describe("options", () => {
  const cache = makeHttpCache();
  test.each([
    [
      { inFlight: { wait: 0 } },
      'idempotency(): inFlight must be "conflict" or { wait: ms } with a positive wait',
    ],
    [
      { inFlight: "wait" },
      'idempotency(): inFlight must be "conflict" or { wait: ms } with a positive wait',
    ],
    [
      { streams: { buffer: -1 } },
      'idempotency(): streams must be "refuse" or { buffer: bytes } with a positive buffer',
    ],
    [
      { streams: "skip" },
      'idempotency(): streams must be "refuse" or { buffer: bytes } with a positive buffer',
    ],
    [
      { maxBodyBytes: -1 },
      "idempotency(): maxBodyBytes must be a number of bytes, got -1",
    ],
  ])("%j", (extra, message) => {
    expect(() =>
      idempotency(cache, {
        scope: "global",
        ...(extra as unknown as Partial<IdempotencyOptions>),
      }),
    ).toThrow(new ConfigError(message));
  });
});
