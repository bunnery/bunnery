/**
 * Return values — `returns(handler)` sends what a route handler returns, when
 * the handler sent nothing itself.
 *
 * ```bash
 * bun 02-routing/return-values.ts
 * ```
 *
 * - By default a handler's return value is ignored, as in Express: a handler
 *   that only returns `{ hello: "world" }` never answers, and its request
 *   waits until the adapter's request timeout fails it with a `500`. The
 *   router then logs one warning for the route, naming what was returned and
 *   pointing at `returns()`.
 * - `returns(handler)` opts one handler in. What it returns, or what its
 *   promise resolves to, is sent: an object, an array, a number or a boolean
 *   as JSON, a string as text, a `Response` as it is, bytes, a `Blob` or a
 *   stream through `res.send()`. A returned `Error` goes to the error
 *   handlers, as if it had been thrown.
 * - The status is the one the handler set (`res.status(201); return user`),
 *   `200` otherwise.
 * - `undefined`, `null` and `res` itself send nothing, so `return
 *   res.json(…)` still sends once. A value returned after responding, or after
 *   `next()`, is not sent; the first warns once per route, the second is
 *   ordinary.
 * - `returns()` gives back the same function, so the route's typing reaches
 *   it: `req.params.id` below is typed from the path.
 */
import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import { BunHttpAdapter, createTestLogger, returns } from "@bunnery/common";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Return values");

const { logger, events } = createTestLogger();
// A short request timeout, so the unmarked route below fails quickly.
const app = new BunHttpAdapter(200, { logger });

const users = new Map([["1", { id: "1", name: "Ada" }]]);

/* ------------------------------------------------------------------ */
step("Without returns(): the value is ignored");

app.get("/ignored", () => ({ hello: "world" }));
const ignored = await app.fetch("/ignored");
show("GET /ignored", ignored.status);
checkEqual("the request times out with a 500", ignored.status, 500);
/** The warnings logged so far for `route` (`METHOD path`). */
const warningsFor = (route: string) =>
  events
    .filter(
      (event) =>
        event.level === "warn" && event.message.startsWith(`${route}:`),
    )
    .map((event) => event.message);
const hint = warningsFor("GET /ignored");
show("the hint", hint[0]);
checkEqual("…and the router logs one hint naming returns()", hint, [
  "GET /ignored: the handler returned an object and sent no response before the request timed out. @bunnery/common ignores a handler's return value: respond with res.json(), res.send() or res.end(), or mark the handler with returns().",
]);

/* ------------------------------------------------------------------ */
step("With returns(): the value is the response");

app.get(
  "/hello",
  returns(() => ({ hello: "world" })),
);
app.get(
  "/users/:id",
  returns(
    async (req) => users.get(req.params.id) ?? new NotFound(req.params.id),
  ),
);
app.get(
  "/text",
  returns(() => "plain text"),
);
app.post(
  "/users",
  returns((_req, res) => {
    res.status(201);
    return { id: "2", name: "Grace" };
  }),
);
app.get(
  "/proxy",
  returns(() => new Response("from a Response", { status: 202 })),
);

/** An error the error handler answers with a 404. */
class NotFound extends Error {
  /** The status the error handler sends. */
  readonly status = 404;
  constructor(id: string) {
    super(`no user ${id}`);
  }
}
app.use(((err, _req, res, _next) => {
  res
    .status(err instanceof NotFound ? err.status : 500)
    .json({ error: err instanceof Error ? err.message : String(err) });
}) satisfies RouterErrorMiddlewareHandler);

const hello = await app.fetch("/hello");
checkEqual("an object is sent as JSON", await hello.json(), {
  hello: "world",
});
checkEqual(
  "as application/json",
  hello.headers.get("content-type"),
  "application/json;charset=utf-8",
);

const ada = await app.fetch("/users/1");
checkEqual(
  "an async handler's value is sent once it resolves",
  await ada.json(),
  {
    id: "1",
    name: "Ada",
  },
);

const missing = await app.fetch("/users/9");
checkEqual("a returned Error goes to the error handler", missing.status, 404);
checkEqual("…which answers it", await missing.json(), { error: "no user 9" });

const text = await app.fetch("/text");
checkEqual("a string is sent as text", await text.text(), "plain text");

const created = await app.fetch("/users", { method: "POST" });
checkEqual("the status the handler set is kept", created.status, 201);

const proxied = await app.fetch("/proxy");
checkEqual("a Response is sent as it is", proxied.status, 202);
checkEqual("…body included", await proxied.text(), "from a Response");

const head = await app.fetch("/hello", { method: "HEAD" });
checkEqual(
  "HEAD gets the GET route's answer without the body",
  await head.text(),
  "",
);

/* ------------------------------------------------------------------ */
step("What returns() never sends twice");

app.get(
  "/once",
  returns((_req, res) => res.json({ sent: "by the handler" })),
);
app.get(
  "/late",
  returns((_req, res) => {
    res.json({ sent: "first" });
    return { ignored: true };
  }),
);

checkEqual(
  "`return res.json(…)` sends once",
  await (await app.fetch("/once")).json(),
  { sent: "by the handler" },
);
checkEqual(
  "a value returned after responding is not sent",
  await (await app.fetch("/late")).json(),
  { sent: "first" },
);
const warned = warningsFor("GET /late");
show("the warning", warned[0]);
checkEqual("…and warns once for the route", warned, [
  "GET /late: the returns() handler returned an object after it had already responded; the value was ignored.",
]);

summary();
