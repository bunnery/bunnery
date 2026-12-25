/**
 * Idempotency keys and request ids: which calls send a key (the manifest's
 * mark, `"all-unsafe"`, a call's own `idempotencyKey`), the same key on
 * every attempt and a new request id on each, keyed `POST`s retried, a `409`
 * in flight retried and the key's refusals not, and, end to end against
 * @bunnery/cache's `idempotency()`, a lost answer recovered by a retry
 * without the operation running twice.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { createCache, memoryDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunRouter } from "@bunnery/common";
import { ClientError, createClient } from "../lib/index";

interface Routes {
  "POST /pay": {
    body: { n: number };
    responses: { 201: { n: number }; 409: unknown; 422: unknown };
  };
  "POST /note": { body: { n: number }; responses: { 201: { n: number } } };
  "PATCH /note": { body: { n: number }; responses: { 200: { n: number } } };
  "GET /note": { responses: { 200: { n: number } } };
}

/** The manifest a generated client has: `/pay` honours a key. */
const manifest = {
  "POST /pay": { idempotency: { header: "Idempotency-Key", required: true } },
} as const;

/** One scripted answer: a status, a problem `code` with a status, or a network failure. */
type Step = number | { status: number; code: string } | "network";

/** A fetch that plays `steps` in order (the last repeats), keeping every request's headers. */
function scripted(steps: Step[]) {
  const seen: Headers[] = [];
  const fetch = async (request: Request): Promise<Response> => {
    seen.push(new Headers(request.headers));
    const step = steps[Math.min(seen.length - 1, steps.length - 1)];
    if (step === "network") throw new TypeError("fetch failed");
    if (typeof step === "number")
      return Response.json({ n: seen.length }, { status: step });
    return Response.json(
      { type: "about:blank", title: "t", status: step.status, code: step.code },
      {
        status: step.status,
        headers: {
          "content-type": "application/problem+json",
          "retry-after": "0",
        },
      },
    );
  };
  return { fetch, seen };
}

let quiet: { mockRestore: () => void } | undefined;
beforeAll(() => {
  quiet = spyOn(console, "debug").mockImplementation(() => {});
});
afterAll(() => quiet?.mockRestore());

/** A fast schedule: no jitter. */
const FAST = { baseMs: 1, maxMs: 50, jitter: 0 };

describe("which calls send a key", () => {
  it("a route the manifest marks: one key on every attempt, a POST retried", async () => {
    const server = scripted([503, "network", 201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      retry: FAST,
      manifest,
    });
    const result = await api.post("/pay", { body: { n: 1 } });
    expect(result.status).toBe(201);
    expect(server.seen).toHaveLength(3);
    const keys = server.seen.map((headers) => headers.get("idempotency-key"));
    expect(keys[0]).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
    );
    expect(new Set(keys).size).toBe(1);
  });

  it("a new key per call", async () => {
    const server = scripted([201]);
    const api = createClient<Routes>({ fetch: server.fetch, manifest });
    await api.post("/pay", { body: { n: 1 } });
    await api.post("/pay", { body: { n: 1 } });
    expect(server.seen[0]!.get("idempotency-key")).not.toBe(
      server.seen[1]!.get("idempotency-key"),
    );
  });

  it("the control: an unmarked POST sends no key and is not retried", async () => {
    const server = scripted([503, 201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      retry: FAST,
      manifest,
    });
    const result = await api.post("/note", {
      body: { n: 1 },
      undeclaredStatus: "result",
    });
    expect(result.status).toBe(503);
    expect(server.seen).toHaveLength(1);
    expect(server.seen[0]!.has("idempotency-key")).toBe(false);
  });

  it('"all-unsafe": every POST and PATCH gets a key, a GET none', async () => {
    const server = scripted([201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      idempotency: "all-unsafe",
    });
    await api.post("/note", { body: { n: 1 } });
    await api.patch("/note", { body: { n: 1 }, undeclaredStatus: "result" });
    await api.get("/note", { undeclaredStatus: "result" });
    expect(
      server.seen.map((headers) => headers.has("idempotency-key")),
    ).toEqual([true, true, false]);
  });

  it("idempotency: false sends none, but a call's own key still goes", async () => {
    const server = scripted([201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      manifest,
      idempotency: false,
    });
    await api.post("/pay", { body: { n: 1 } });
    await api.post("/pay", { body: { n: 1 }, idempotencyKey: "order-7" });
    expect(
      server.seen.map((headers) => headers.get("idempotency-key")),
    ).toEqual([null, "order-7"]);
  });

  it("a call's own key, in the header the manifest names; a key in the call's headers wins", async () => {
    const server = scripted([201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      manifest: {
        "POST /pay": { idempotency: { header: "X-Key", required: false } },
      },
    });
    await api.post("/pay", { body: { n: 1 }, idempotencyKey: "order 8" });
    await api.post("/pay", { body: { n: 1 }, headers: { "x-key": "by-hand" } });
    expect(server.seen.map((headers) => headers.get("x-key"))).toEqual([
      "order 8",
      "by-hand",
    ]);
  });

  it("refuses a key the server would refuse, before sending anything", async () => {
    const server = scripted([201]);
    const api = createClient<Routes>({ fetch: server.fetch, manifest });
    for (const bad of ["", 'a"b', "a\\b", "é", "x".repeat(256)]) {
      let thrown: unknown;
      await api
        .post("/pay", { body: { n: 1 }, idempotencyKey: bad })
        .catch((error: unknown) => {
          thrown = error;
        });
      expect(thrown).toBeInstanceOf(ClientError);
      expect((thrown as Error).message).toBe(
        'POST /pay: idempotencyKey must be 1 to 255 visible ASCII characters, without " or \\',
      );
    }
    expect(server.seen).toHaveLength(0);
  });
});

describe("what a keyed call retries", () => {
  it("a 409 whose key is still running, after its Retry-After", async () => {
    const server = scripted([
      { status: 409, code: "idempotency-key-in-flight" },
      201,
    ]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      retry: FAST,
      manifest,
    });
    const result = await api.post("/pay", { body: { n: 1 } });
    expect(result.status).toBe(201);
    expect(server.seen).toHaveLength(2);
  });

  it("never an unreplayable 409, a 422 or a 400, even when `on` lists them", async () => {
    for (const step of [
      { status: 409, code: "idempotency-response-unreplayable" },
      { status: 422, code: "idempotency-key-reused" },
      { status: 400, code: "idempotency-key-invalid" },
    ]) {
      const server = scripted([step, 201]);
      const api = createClient<Routes>({
        fetch: server.fetch,
        retry: { ...FAST, on: [400, 409, 422, 503] },
        manifest,
      });
      const result = await api.post("/pay", {
        body: { n: 1 },
        undeclaredStatus: "result",
      });
      expect(result.status).toBe(step.status);
      expect(server.seen).toHaveLength(1);
    }
  });

  it("the control: an unkeyed call does not retry a 409 in flight", async () => {
    const server = scripted([
      { status: 409, code: "idempotency-key-in-flight" },
      201,
    ]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      retry: FAST,
      manifest,
      idempotency: false,
    });
    const result = await api.post("/pay", {
      body: { n: 1 },
      undeclaredStatus: "result",
    });
    expect(result.status).toBe(409);
    expect(server.seen).toHaveLength(1);
  });

  it("retry: false still turns retries off", async () => {
    const server = scripted([503, 201]);
    const api = createClient<Routes>({
      fetch: server.fetch,
      retry: false,
      manifest,
    });
    const result = await api.post("/pay", {
      body: { n: 1 },
      undeclaredStatus: "result",
    });
    expect(result.status).toBe(503);
    expect(server.seen).toHaveLength(1);
  });
});

describe("request ids", () => {
  it("a new x-request-id on every attempt, by default", async () => {
    const server = scripted([503, 503, 200]);
    const api = createClient<Routes>({ fetch: server.fetch, retry: FAST });
    await api.get("/note", { undeclaredStatus: "result" });
    const ids = server.seen.map((headers) => headers.get("x-request-id"));
    expect(ids.every((id) => typeof id === "string" && id.length === 36)).toBe(
      true,
    );
    expect(new Set(ids).size).toBe(3);
  });

  it("another header name, none with false, and a header set by hand is kept", async () => {
    const server = scripted([200]);
    const named = createClient<Routes>({
      fetch: server.fetch,
      requestId: "x-correlation-id",
    });
    await named.get("/note", { undeclaredStatus: "result" });
    const none = createClient<Routes>({
      fetch: server.fetch,
      requestId: false,
    });
    await none.get("/note", { undeclaredStatus: "result" });
    const byHand = createClient<Routes>({
      fetch: server.fetch,
      headers: { "x-request-id": "mine" },
    });
    await byHand.get("/note", { undeclaredStatus: "result" });
    expect(server.seen[0]!.has("x-correlation-id")).toBe(true);
    expect(server.seen[0]!.has("x-request-id")).toBe(false);
    expect(server.seen[1]!.has("x-request-id")).toBe(false);
    expect(server.seen[2]!.get("x-request-id")).toBe("mine");
  });
});

describe("against @bunnery/cache's idempotency()", () => {
  it("a lost answer is recovered by the retry, and the payment runs once", async () => {
    const router = new BunRouter();
    let payments = 0;
    const ids: string[] = [];
    router.post(
      "/pay",
      idempotency(createCache({ driver: memoryDriver(), sweepInterval: 0 }), {
        scope: "global",
        required: true,
      }),
      (req, res) => {
        payments++;
        ids.push(req.headersObj.get("x-request-id") ?? "");
        res.status(201).json({ n: (req.body as { n: number }).n });
      },
    );
    let attempts = 0;
    const api = createClient<Routes>({
      retry: FAST,
      manifest,
      fetch: async (request) => {
        attempts++;
        const response = await router.fetch(request);
        // The first answer is lost on the way back.
        if (attempts === 1) {
          await response.arrayBuffer();
          await Bun.sleep(10);
          throw new TypeError("fetch failed");
        }
        return response;
      },
    });
    const result = await api.post("/pay", { body: { n: 42 } });
    expect(result.status).toBe(201);
    expect(result.headers["idempotent-replayed"]).toBe("true");
    expect(result.data).toEqual({ n: 42 });
    expect(payments).toBe(1);
    expect(attempts).toBe(2);
    expect(ids).toHaveLength(1);
  });
});
