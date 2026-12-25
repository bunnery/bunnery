/**
 * The edges of `returns()`: binary and stream values, a marked error
 * handler, a value after `next()`, what cannot be sent, and the refusals of
 * `returns()` and `reply()`. `return-values.ts` shows the common cases.
 *
 * ```bash
 * bun 02-routing/return-edges.ts
 * ```
 *
 * - Bytes, a `Blob` and a `ReadableStream` are sent through `res.send()`.
 * - An error handler may be marked (`app.use(returns((err, req, res, next)
 *   => …))`), so it returns its answer.
 * - After `next()`, the value is dropped silently and the next layer answers.
 * - A function is not sent, and warns once per route; a circular object goes
 *   to the error handlers, as `res.json()` would throw.
 * - `returns(Schema, handler)` is shorthand for `{ 200: Schema }`, checked
 *   under `responseValidation: "error"`.
 * - `returns()` and `validate()` declaring the same status is a
 *   `ConfigError`; `reply(600)` a `RangeError`; a `Response` as a reply's
 *   body a `TypeError` when the route runs; `returns()` without a function a
 *   `TypeError`.
 */
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  RouterHandler,
} from "@bunnery/common";
import {
  BunHttpAdapter,
  createTestLogger,
  reply,
  returns,
  validate,
} from "@bunnery/common";
import { z } from "zod";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("The edges of returns()");

/** A RegExp matching `text` exactly, for checkRejects. */
function exactly(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
}

const { logger, events } = createTestLogger();
// A short request timeout, for the route that never answers.
const app = new BunHttpAdapter(300, { logger, responseValidation: "error" });

/** The warnings logged so far, by message. */
function warnings(): string[] {
  return events
    .filter((event) => event.level === "warn")
    .map((event) => event.message);
}

/* ------------------------------------------------------------------ */
step("Bytes, a Blob and a stream are sent through res.send()");

app.get(
  "/bytes",
  returns(() => new TextEncoder().encode("raw bytes")),
);
app.get(
  "/blob",
  returns(() => new Blob(["<p>a blob</p>"], { type: "text/html" })),
);
app.get(
  "/stream",
  returns(
    () =>
      new ReadableStream<string>({
        start(controller) {
          controller.enqueue("line 1\n");
          controller.enqueue("line 2\n");
          controller.close();
        },
      }),
  ),
);

const bytes = await app.fetch("/bytes");
checkEqual(
  "bytes: application/octet-stream",
  [await bytes.text(), bytes.headers.get("content-type")],
  ["raw bytes", "application/octet-stream"],
);
const blob = await app.fetch("/blob");
// The header is read first: on Bun before 1.5.0 a Response made from a Blob
// forgets its Content-Type once its body is read.
const blobType = blob.headers.get("content-type")?.split(";")[0];
checkEqual(
  "a Blob: its own type",
  [blobType, await blob.text()],
  ["text/html", "<p>a blob</p>"],
);
checkEqual(
  "a stream: streamed",
  await (await app.fetch("/stream")).text(),
  "line 1\nline 2\n",
);

/* ------------------------------------------------------------------ */
step("A value after next(): dropped, and the next layer answers");

app.get(
  "/handed-on",
  returns((_req, _res, next) => {
    next();
    return { from: "the first" };
  }),
  returns(() => ({ from: "the second" })),
);
checkEqual(
  "the next layer's answer",
  await (await app.fetch("/handed-on")).json(),
  { from: "the second" },
);

/* ------------------------------------------------------------------ */
step("What cannot be sent: a function, a circular object");

app.get(
  "/function",
  returns(() => () => "a function"),
);
const circular: { self?: unknown } = {};
circular.self = circular;
app.get(
  "/circular",
  returns(() => circular),
);

const fn = await app.fetch("/function");
checkEqual(
  "a function: nothing sent, so the request timed out",
  fn.status,
  500,
);
const warning = warnings().find((message) =>
  message.startsWith("GET /function"),
);
show("warned", warning);
checkEqual(
  "with this warning",
  warning,
  "GET /function: the returns() handler returned a function, which cannot be sent as a response body; nothing was sent.",
);
await app.fetch("/function");
checkEqual(
  "once per route",
  warnings().filter((message) => message.startsWith("GET /function")).length,
  1,
);

const loop = await app.fetch("/circular");
checkEqual("a circular object goes to the error handlers", loop.status, 500);

/* ------------------------------------------------------------------ */
step("returns(Schema, handler): shorthand for { 200: Schema }");

const User = z.object({ id: z.string(), name: z.string() });
app.get(
  "/me",
  returns(User, () => ({ id: "1", name: "Ada" })),
);
app.get(
  "/me/broken",
  // Past the types, to show the run-time check.
  returns(User, () => ({ id: "1" }) as unknown as z.infer<typeof User>),
);
checkEqual("a value that fits is sent", await (await app.fetch("/me")).json(), {
  id: "1",
  name: "Ada",
});
checkEqual(
  'one that does not is refused, under responseValidation: "error"',
  (await app.fetch("/me/broken")).status,
  500,
);

/* ------------------------------------------------------------------ */
step("A marked error handler returns its answer");

app.get("/fails", () => {
  throw new Error("the ledger is locked");
});
// Error handlers are registered last, after every route.
app.use(
  returns(
    (
      error: unknown,
      _req: BunRequest,
      res: BunResponse,
      _next: NextFunction,
    ) => {
      res.status(503);
      return { error: error instanceof Error ? error.message : String(error) };
    },
  ),
);
const failed = await app.fetch("/fails");
checkEqual(
  "its value is the error answer",
  [failed.status, await failed.json()],
  [503, { error: "the ledger is locked" }],
);

/* ------------------------------------------------------------------ */
step("The refusals of returns() and reply()");

await checkRejects(
  "returns() and validate() declaring 200 both: a ConfigError",
  () => {
    const other = new BunHttpAdapter(0, { logger });
    other.post(
      "/x",
      validate({}, { responses: { 200: User } }),
      returns({ 200: User }, () => ({
        id: "1",
        name: "Ada",
      })) as unknown as RouterHandler,
    );
  },
  {
    name: "ConfigError",
    message: exactly(
      "POST /x: returns() and validate() both declare responses for 200; a route takes one table, so declare each status in one of them.",
    ),
  },
);
await checkRejects("reply(600): a RangeError", () => reply(600 as 200), {
  name: "RangeError",
  message: exactly(
    "reply(): the status must be an integer from 100 to 599, got 600",
  ),
});
await checkRejects(
  "returns(42): a TypeError",
  // @ts-expect-error -- the refusal is the point
  () => returns(42),
  {
    name: "TypeError",
    message: exactly("returns(): expected a handler function"),
  },
);

app.get(
  "/reply-response",
  // @ts-expect-error -- the types refuse a Response as a reply's body
  returns(() => reply(200, new Response("carries its own status"))),
);
const refused = await app.fetch("/reply-response");
checkEqual(
  "a Response as a reply's body: the route fails",
  refused.status,
  500,
);
const failure = events.find((event) =>
  event.error?.message.includes("cannot send a Response as its body"),
);
check(
  "with a TypeError",
  failure?.error?.name === "TypeError",
  failure?.error?.message,
);

await app.close();
summary();
