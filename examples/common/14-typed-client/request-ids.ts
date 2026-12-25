/**
 * The client's request ids: every attempt carries a new `x-request-id`, so the
 * server's logs tell a call's attempts apart. Here the server's `requestId()`
 * (with `trust: true`, the client being a direct peer) logs each attempt.
 *
 * ```bash
 * bun 14-typed-client/request-ids.ts
 * ```
 *
 * - A retried call sends a **different id on each attempt**: a request id
 *   names one attempt, not the operation (that is an idempotency key).
 * - A header the call sets already is left as it is.
 * - `requestId: "x-correlation-id"` names another header.
 * - `requestId: false` sends none: for an API on another origin, whose CORS
 *   policy would otherwise have to allow the header.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, createTestLogger, requestId } from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The client's request ids, seen by the server's requestId()");

/** The route map, written by hand. */
interface Routes {
  "GET /flaky": {
    responses: { 200: { attempt: number }; 503: { attempt: number } };
  };
  "GET /echo": {
    responses: { 200: { id: string; correlation: string | null } };
  };
}

const { logger, events } = createTestLogger();
const app = new BunHttpAdapter(0, { logger });
// Two servers would name the header the same way; this one reads x-request-id.
app.use(requestId({ trust: true }));

let calls = 0;
app.get("/flaky", (req: BunRequest, res: BunResponse) => {
  calls += 1;
  req.log.info("flaky attempt", { attempt: calls });
  // The first two attempts fail, the third answers.
  res.status(calls < 3 ? 503 : 200).json({ attempt: calls });
});
app.get("/echo", (req: BunRequest, res: BunResponse) => {
  res.json({ id: req.id, correlation: req.get("x-correlation-id") ?? null });
});

const server = await app.listen(0, "127.0.0.1");
const baseUrl = `http://127.0.0.1:${server.port}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

try {
  /* ---------------------------------------------------------------- */
  step("A retried call: a new id on each attempt");
  {
    const sent: (string | null)[] = [];
    const client = createClient<Routes>({
      baseUrl,
      retry: { attempts: 2, baseMs: 10, jitter: 0 },
      fetch: (input, init) => {
        sent.push(new Request(input, init).headers.get("x-request-id"));
        return fetch(input, init);
      },
    });
    const answer = await client.get("/flaky");
    checkEqual("the third attempt answered", [answer.status, calls], [200, 3]);

    const ids = events
      .filter((event) => event.message === "flaky attempt")
      .map((event) => String(event.bindings.requestId));
    show("the ids the server logged", ids);
    checkEqual("three attempts logged", ids.length, 3);
    check(
      "each a UUID",
      ids.every((id) => UUID.test(id)),
      ids,
    );
    checkEqual("the ones the client sent, attempt by attempt", ids, sent);
    checkEqual("all three different", new Set(ids).size, 3);
  }

  /* ---------------------------------------------------------------- */
  step("A header the call sets is left as it is");
  {
    const client = createClient<Routes>({ baseUrl });
    const answer = await client.get("/echo", {
      headers: { "x-request-id": "order-7-attempt" },
    });
    checkEqual(
      "the server used the caller's",
      answer.ok ? answer.data.id : undefined,
      "order-7-attempt",
    );
  }

  /* ---------------------------------------------------------------- */
  step('requestId: "x-correlation-id" names another header');
  {
    const client = createClient<Routes>({
      baseUrl,
      requestId: "x-correlation-id",
    });
    const answer = await client.get("/echo");
    const data = answer.ok ? answer.data : undefined;
    check(
      "the id goes in x-correlation-id",
      UUID.test(data?.correlation ?? ""),
      data,
    );
    check(
      "and not in x-request-id: the server made its own",
      data?.id !== data?.correlation,
      data,
    );
  }

  /* ---------------------------------------------------------------- */
  step("requestId: false sends none");
  {
    const seen: (string | null)[] = [];
    const client = createClient<Routes>({
      baseUrl,
      requestId: false,
      fetch: (input, init) => {
        seen.push(new Request(input, init).headers.get("x-request-id"));
        return fetch(input, init);
      },
    });
    await client.get("/echo");
    checkEqual("no x-request-id was sent", seen, [null]);
  }
} finally {
  await app.close();
}

summary();
