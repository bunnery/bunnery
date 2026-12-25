/**
 * `./graphql` with idempotency keys: a mutation given an `idempotencyKey`
 * sends it on every attempt and is retried as a keyed `POST` is (a `409` in
 * flight included, a `422` never), a mutation without one is never retried,
 * a bad key is refused before anything is sent, and, end to end against
 * @bunnery/cache's `idempotency()`, a mutation whose answer is lost is
 * recovered by the retry without running twice.
 */
import type { TypedString } from "../lib/graphql";
import type { Answer, SeenRequest } from "./fixtures/graphql-endpoint";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { createCache, memoryDriver } from "@bunnery/cache";
import { idempotency } from "@bunnery/cache/http";
import { BunRouter } from "@bunnery/common";
import { createGraphQLClient } from "../lib/graphql";
import { ClientError, createClient } from "../lib/index";
import { graphqlEndpoint } from "./fixtures/graphql-endpoint";

const Pay = `mutation Pay($n: Int!) { pay(n: $n) { n } }` as TypedString<
  { pay: { n: number } },
  { n: number }
>;
const Total = `query Total { total }` as TypedString<
  { total: number },
  Record<never, never>
>;

/** A fast schedule: no jitter. */
const FAST = { baseMs: 1, maxMs: 50, jitter: 0 };

/** A problem answer, as @bunnery/cache's `idempotency()` writes one. */
const problem = (status: number, code: string): Answer =>
  new Response(
    JSON.stringify({ type: "about:blank", title: "t", status, code }),
    {
      status,
      headers: {
        "content-type": "application/problem+json",
        "retry-after": "0",
      },
    },
  );

/** An endpoint whose `Pay` plays `steps` by attempt (the last repeats). */
function payEndpoint(steps: (Answer | number)[]) {
  return graphqlEndpoint({
    operations: {
      Pay: (request: SeenRequest, attempt: number) => {
        const step = steps[Math.min(attempt - 1, steps.length - 1)];
        if (typeof step !== "number") return step;
        return step === 200
          ? { body: { data: { pay: request.variables } } }
          : { status: step, body: { errors: [{ message: "busy" }] } };
      },
      Total: () => ({ body: { data: { total: 1 } } }),
    },
  });
}

const keysOf = (seen: SeenRequest[]) =>
  seen.map((request) => request.headers.get("idempotency-key"));

// Retry notes go to the logger's `debug`; keep them out of the output.
let quiet: { mockRestore: () => void } | undefined;
beforeAll(() => {
  quiet = spyOn(console, "debug").mockImplementation(() => {});
});
afterAll(() => quiet?.mockRestore());

describe("a keyed mutation", () => {
  it("sends its key on every attempt and is retried", async () => {
    const server = payEndpoint([503, 503, 200]);
    const gh = createGraphQLClient({
      client: createClient({ fetch: server.fetch, retry: FAST }),
      url: "/graphql",
    });
    const result = await gh.mutate(
      Pay,
      { n: 5 },
      { idempotencyKey: "order-7" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual({ pay: { n: 5 } });
    expect(keysOf(server.seen)).toEqual(["order-7", "order-7", "order-7"]);
  });

  it("the control: without a key, a mutation sends none and is not retried", async () => {
    const server = payEndpoint([503, 200]);
    const gh = createGraphQLClient({
      client: createClient({ fetch: server.fetch, retry: FAST }),
      url: "/graphql",
    });
    const result = await gh.mutate(Pay, { n: 5 });
    expect(result.status).toBe(503);
    expect(keysOf(server.seen)).toEqual([null]);
  });

  it("retries a 409 whose key is still running, never a 422", async () => {
    const running = payEndpoint([
      problem(409, "idempotency-key-in-flight"),
      200,
    ]);
    const gh = createGraphQLClient({
      client: createClient({ fetch: running.fetch, retry: FAST }),
      url: "/graphql",
    });
    const ran = await gh.mutate(Pay, { n: 1 }, { idempotencyKey: "k-1" });
    expect(ran.status).toBe(200);
    expect(running.seen).toHaveLength(2);

    const reused = payEndpoint([problem(422, "idempotency-key-reused"), 200]);
    const again = createGraphQLClient({
      client: createClient({
        fetch: reused.fetch,
        retry: { ...FAST, on: [422, 503] },
      }),
      url: "/graphql",
    });
    const refused = await again.mutate(
      Pay,
      { n: 1 },
      { idempotencyKey: "k-1" },
    );
    expect(refused.status).toBe(422);
    expect(reused.seen).toHaveLength(1);
  });

  it("keeps retry: false at the client, the route or the call", async () => {
    for (const where of ["client", "route", "call"] as const) {
      const server = payEndpoint([503, 200]);
      const gh = createGraphQLClient({
        client: createClient({
          fetch: server.fetch,
          retry: where === "client" ? false : FAST,
          routes:
            where === "route"
              ? { "POST /graphql": { retry: false } }
              : undefined,
        }),
        url: "/graphql",
      });
      const result = await gh.mutate(
        Pay,
        { n: 1 },
        {
          idempotencyKey: "k-2",
          ...(where === "call" ? { retry: false as const } : {}),
        },
      );
      expect(result.status, where).toBe(503);
      expect(server.seen, where).toHaveLength(1);
    }
  });

  it('"all-unsafe" sends a key on a mutation, but only the call\'s own key retries it', async () => {
    const server = payEndpoint([503, 200]);
    const gh = createGraphQLClient({
      client: createClient({
        fetch: server.fetch,
        retry: FAST,
        idempotency: "all-unsafe",
      }),
      url: "/graphql",
    });
    const result = await gh.mutate(Pay, { n: 1 });
    expect(result.status).toBe(503);
    expect(server.seen).toHaveLength(1);
    expect(keysOf(server.seen)[0]).toMatch(/^[\da-f-]{36}$/);
  });

  it("in the header the manifest names for the endpoint", async () => {
    const server = payEndpoint([503, 200]);
    const gh = createGraphQLClient({
      client: createClient({
        fetch: server.fetch,
        retry: FAST,
        manifest: {
          "POST /graphql": {
            idempotency: { header: "X-Operation-Key", required: false },
          },
        },
      }),
      url: "/graphql",
    });
    await gh.mutate(Pay, { n: 1 }, { idempotencyKey: "k-3" });
    expect(
      server.seen.map((request) => request.headers.get("x-operation-key")),
    ).toEqual(["k-3", "k-3"]);
  });

  it("a query given a key sends it too", async () => {
    const server = payEndpoint([200]);
    const gh = createGraphQLClient({
      client: createClient({ fetch: server.fetch }),
      url: "/graphql",
    });
    await gh.query(Total, undefined, { idempotencyKey: "q-1" });
    expect(keysOf(server.seen)).toEqual(["q-1"]);
  });

  it("refuses a key the server would refuse, before sending anything", async () => {
    const server = payEndpoint([200]);
    const gh = createGraphQLClient({
      client: createClient({ fetch: server.fetch }),
      url: "/graphql",
    });
    await expect(
      gh.mutate(Pay, { n: 1 }, { idempotencyKey: 'has "quotes"' }),
    ).rejects.toThrow(
      new ClientError(
        `POST /graphql: idempotencyKey must be 1 to 255 visible ASCII characters, without " or \\`,
      ),
    );
    expect(server.seen).toHaveLength(0);
  });
});

describe("against @bunnery/cache's idempotency()", () => {
  it("a mutation whose answer is lost is recovered by the retry, and runs once", async () => {
    const router = new BunRouter();
    let payments = 0;
    router.post(
      "/graphql",
      idempotency(createCache({ driver: memoryDriver(), sweepInterval: 0 }), {
        scope: "global",
        required: true,
      }),
      (req, res) => {
        payments++;
        const { variables } = req.body as { variables: { n: number } };
        res
          .status(200)
          .type("application/graphql-response+json")
          .send(JSON.stringify({ data: { pay: { n: variables.n } } }));
      },
    );
    let attempts = 0;
    const gh = createGraphQLClient({
      client: createClient({
        retry: FAST,
        fetch: async (request) => {
          attempts++;
          const response = await router.fetch(request);
          // The first answer is lost on the way back.
          if (attempts === 1) {
            await response.arrayBuffer();
            throw new TypeError("fetch failed");
          }
          return response;
        },
      }),
      url: "/graphql",
    });
    const result = await gh.mutate(
      Pay,
      { n: 42 },
      { idempotencyKey: "pay-42" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual({ pay: { n: 42 } });
    expect(result.response.headers.get("idempotent-replayed")).toBe("true");
    expect(payments).toBe(1);
    expect(attempts).toBe(2);
  });
});
