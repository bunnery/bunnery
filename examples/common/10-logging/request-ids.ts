/**
 * Request ids: `requestId()` puts one on every request as `req.id`, echoes it
 * in `x-request-id` (the adapter's own 404 and error answers included), and
 * binds it into `req.log`. Run through the adapter's `fetch()`, with no
 * socket; `remoteAddress` names the peer.
 *
 * ```bash
 * bun 10-logging/request-ids.ts
 * ```
 *
 * - `trust: "proxy"` (the default) believes an incoming id only from a peer
 *   `trustProxy` trusts; `true` from anyone; `false` never.
 * - A believed id is 1 to 128 characters of `A-Z a-z 0-9 . _ : -`. Anything
 *   else is replaced by a fresh id, so a client cannot write into the logs.
 * - `header`, `generate` and `log: false` change the header, the ids made, and
 *   whether `req.log` binds the id. A bad option is a `ConfigError`.
 * - Without the middleware `req.id` and `req.log` still work, the id made on
 *   first read and never taken from a header.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, createTestLogger, requestId } from "@bunnery/common";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Request ids: requestId()");

const PROXY = "10.0.0.1";
const STRANGER = "203.0.113.9";
const UUID_V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An app with `requestId(options)` first, a route that logs, and one that throws. */
function makeApp(
  options?: Parameters<typeof requestId>[0],
  withMiddleware = true,
) {
  const { logger, events } = createTestLogger();
  const app = new BunHttpAdapter(0, { trustProxy: PROXY, logger });
  if (withMiddleware) app.use(requestId(options));
  app.get("/orders/:id", (req: BunRequest, res: BunResponse) => {
    req.log.info("order viewed", { order: req.params.id });
    res.json({ id: req.id });
  });
  app.get("/broken", () => {
    throw new Error("the database is down");
  });
  return { app, events };
}

/** GETs `path` from `peer` with `headers`; answers the id in the body and the one echoed. */
async function ask(
  app: BunHttpAdapter,
  path: string,
  peer: string,
  headers: Record<string, string> = {},
  header = "x-request-id",
) {
  const res = await app.fetch(path, { remoteAddress: peer, headers });
  const body = res.headers.get("content-type")?.includes("json")
    ? ((await res.json()) as { id?: string })
    : {};
  return { status: res.status, id: body.id, echoed: res.headers.get(header) };
}

/* ------------------------------------------------------------------ */
step('trust: "proxy" (the default): believed from the trusted proxy only');
{
  const { app, events } = makeApp();
  const fresh = await ask(app, "/orders/7", STRANGER);
  check(
    "an id is made: a time-ordered UUIDv7",
    UUID_V7.test(fresh.id ?? ""),
    fresh.id,
  );
  checkEqual("and echoed in x-request-id", fresh.echoed, fresh.id);
  const logged = events.find((event) => event.message === "order viewed");
  show("the logged record's bindings", logged?.bindings);
  checkEqual(
    "req.log carries it as requestId",
    logged?.bindings.requestId,
    fresh.id,
  );

  const viaProxy = await ask(app, "/orders/7", PROXY, {
    "x-request-id": "gw-123",
  });
  checkEqual(
    "the proxy's id is believed",
    [viaProxy.id, viaProxy.echoed],
    ["gw-123", "gw-123"],
  );
  const forged = await ask(app, "/orders/7", STRANGER, {
    "x-request-id": "gw-123",
  });
  check(
    "a stranger's is not: a fresh one instead",
    forged.id !== "gw-123" && UUID_V7.test(forged.id ?? ""),
    forged.id,
  );

  const notFound = await ask(app, "/nowhere", PROXY, {
    "x-request-id": "gw-404",
  });
  checkEqual(
    "the adapter's own 404 echoes it",
    [notFound.status, notFound.echoed],
    [404, "gw-404"],
  );
  const failed = await ask(app, "/broken", PROXY, { "x-request-id": "gw-500" });
  checkEqual(
    "and its error answer",
    [failed.status, failed.echoed],
    [500, "gw-500"],
  );
}

/* ------------------------------------------------------------------ */
step("trust: true and false");
{
  const anyone = makeApp({ trust: true }).app;
  checkEqual(
    "true: believed from anyone",
    (await ask(anyone, "/orders/1", STRANGER, { "x-request-id": "c-1" })).id,
    "c-1",
  );
  const nobody = makeApp({ trust: false }).app;
  check(
    "false: never, not even from the proxy",
    (await ask(nobody, "/orders/1", PROXY, { "x-request-id": "c-1" })).id !==
      "c-1",
  );
}

/* ------------------------------------------------------------------ */
step("A malformed id is replaced, so it cannot write into the logs");
{
  const { app } = makeApp({ trust: true });
  for (const [label, bad] of [
    ["a space and a line-break escape", "a b\\nINFO forged"],
    ["129 characters", "x".repeat(129)],
    ["a slash", "a/b"],
  ] as const) {
    const answer = await ask(app, "/orders/1", STRANGER, {
      "x-request-id": bad,
    });
    check(
      `${label}: a fresh id instead`,
      answer.id !== bad && UUID_V7.test(answer.id ?? ""),
      answer.id,
    );
  }
  checkEqual(
    "128 characters of the allowed set are kept",
    (
      await ask(app, "/orders/1", STRANGER, {
        "x-request-id": `${"a".repeat(124)}.:_-`,
      })
    ).id,
    `${"a".repeat(124)}.:_-`,
  );
}

/* ------------------------------------------------------------------ */
step("header, generate and log: false");
{
  let next = 0;
  const { app, events } = makeApp({
    header: "x-correlation-id",
    generate: () => `ord-${++next}`,
    log: false,
  });
  const answer = await ask(app, "/orders/3", STRANGER, {}, "x-correlation-id");
  checkEqual(
    "generate made it, echoed in the header named",
    [answer.id, answer.echoed],
    ["ord-1", "ord-1"],
  );
  const logged = events.find((event) => event.message === "order viewed");
  checkEqual(
    "log: false: req.log binds nothing",
    logged?.bindings.requestId,
    undefined,
  );
}

/* ------------------------------------------------------------------ */
step("A bad option is a ConfigError when the middleware is built");

await checkRejects("header: an empty string", () => requestId({ header: "" }), {
  name: "ConfigError",
});
await checkRejects(
  'trust: "maybe"',
  // @ts-expect-error -- the refusal is the point
  () => requestId({ trust: "maybe" }),
  { name: "ConfigError" },
);

/* ------------------------------------------------------------------ */
step("Without the middleware: req.id and req.log still work");
{
  const { app, events } = makeApp(undefined, false);
  const answer = await ask(app, "/orders/9", PROXY, { "x-request-id": "gw-9" });
  check(
    "an id made on first read, never taken from the header",
    answer.id !== "gw-9" && UUID_V7.test(answer.id ?? ""),
    answer.id,
  );
  checkEqual("nothing is echoed", answer.echoed, null);
  const logged = events.find((event) => event.message === "order viewed");
  checkEqual("req.log binds that id", logged?.bindings.requestId, answer.id);
}

summary();
