/**
 * `req.replaceBody(bytes, contentType)`: a middleware that opens a wrapped
 * request (encrypted, signed, or inside an envelope) hands the content on,
 * and it is parsed as if the client had sent it. `validate()` and the handler
 * see an ordinary request. Run through the adapter's `fetch()`, no socket.
 *
 * ```bash
 * bun 04-request/replace-body.ts
 * ```
 *
 * - `Content-Type` and `Content-Length` become the new body's;
 *   `Content-Encoding` and `Transfer-Encoding` are removed.
 * - The new body is held to its own type's limit: past it the call rejects
 *   with a `PayloadTooLargeError`, answered 413.
 * - A new body that does not parse rejects as a received one does, and the
 *   error leaves out the text, which may be what must not reach a log.
 * - With `parseBody` off the bytes are kept in `req.buffer`, unparsed.
 * - With `deferBody`, the received body is read first (`await req.ready()`).
 */
import { Buffer } from "node:buffer";
import { gzipSync } from "node:zlib";
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "@bunnery/common";
import { BunHttpAdapter, createTestLogger, validate } from "@bunnery/common";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("req.replaceBody(): opening an envelope before validate()");

/** The envelope a JSON-only client wraps another body in. */
interface Envelope {
  type: string;
  data: string;
}

/** Reads `{ type, data }` from a parsed body, or throws a 400. */
function readEnvelope(body: unknown): Envelope {
  const { type, data } = (body ?? {}) as Partial<
    Record<keyof Envelope, unknown>
  >;
  if (typeof type !== "string" || typeof data !== "string") {
    throw Object.assign(new Error("Not an envelope"), { status: 400 });
  }
  return { type, data };
}

/** Opens `{ type, data }`: the base64 `data` becomes the request's body. */
async function openEnvelope(
  req: BunRequest,
  _res: BunResponse,
  next: NextFunction,
) {
  const { type, data } = readEnvelope(req.body);
  await req.replaceBody(Buffer.from(data, "base64"), type);
  next();
}

/** An envelope around `body`, sent as `content-type`. */
function wrap(body: string, type: string): string {
  return JSON.stringify({ type, data: Buffer.from(body).toString("base64") });
}

const { logger, events } = createTestLogger();
const app = new BunHttpAdapter(0, {
  logger,
  request: {
    parseBody: {
      // The envelope may be large; what is inside is held to its own limit.
      maxContentLength: "64kb",
      // Listing kinds makes an allowlist, so the envelope's JSON is listed too.
      contentTypes: { json: {}, urlencoded: { maxContentLength: 100 } },
    },
  },
});
app.use("/wrapped", openEnvelope);

const Order = z.object({
  sku: z.string().min(1),
  qty: z.coerce.number().int().min(1),
});
app.post(
  "/wrapped/order",
  validate({ body: Order }),
  (req: BunRequest, res: BunResponse) => {
    res.json({
      body: req.body,
      type: req.get("content-type"),
      length: req.get("content-length"),
      encoding: req.get("content-encoding") ?? null,
    });
  },
);
app.post("/wrapped/note", (req: BunRequest, res: BunResponse) => {
  res.json({ body: req.body });
});
// The error answers: a rejected replaceBody() comes here with its status.
app.use(((error, _req, res, _next) => {
  const { status, message } = error as { status?: number; message?: string };
  res.status(status ?? 500).json({ message });
}) satisfies RouterErrorMiddlewareHandler);

/** POSTs `body` as JSON to `path` of `target`. */
async function post(
  target: BunHttpAdapter,
  path: string,
  body: string | Uint8Array,
  headers = {},
) {
  const res = await target.fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
  return {
    status: res.status,
    json: (await res.json()) as Record<string, unknown>,
  };
}

/* ------------------------------------------------------------------ */
step("An urlencoded order inside a JSON envelope, validated as sent");
{
  const answer = await post(
    app,
    "/wrapped/order",
    wrap("sku=tea&qty=3", "application/x-www-form-urlencoded"),
  );
  show("the handler saw", answer.json);
  checkEqual("validate() coerced the form's qty", answer.json.body, {
    sku: "tea",
    qty: 3,
  });
  checkEqual(
    "Content-Type is the new body's",
    answer.json.type,
    "application/x-www-form-urlencoded",
  );
  checkEqual(
    "Content-Length too",
    answer.json.length,
    String("sku=tea&qty=3".length),
  );

  const refused = await post(
    app,
    "/wrapped/order",
    wrap("sku=tea&qty=0", "application/x-www-form-urlencoded"),
  );
  checkEqual(
    "a bad order inside is refused by validate()",
    refused.status,
    400,
  );
}

/* ------------------------------------------------------------------ */
step("A gzipped envelope: Content-Encoding is removed with it");
{
  const answer = await post(
    app,
    "/wrapped/order",
    gzipSync(wrap("sku=jam&qty=2", "application/x-www-form-urlencoded")),
    {
      "content-encoding": "gzip",
    },
  );
  checkEqual("the order arrived", answer.json.body, { sku: "jam", qty: 2 });
  checkEqual("and no Content-Encoding is left", answer.json.encoding, null);
}

/* ------------------------------------------------------------------ */
step("The new body is held to its own type's limit: 413");
{
  const big = `sku=${"x".repeat(120)}&qty=1`;
  const answer = await post(
    app,
    "/wrapped/order",
    wrap(big, "application/x-www-form-urlencoded"),
  );
  show("past the urlencoded limit of 100 bytes", answer);
  checkEqual("a PayloadTooLargeError, answered 413", answer.status, 413);
}

/* ------------------------------------------------------------------ */
step("A new body that does not parse: refused, and the text kept out");
{
  const secret = "card-4111-not-a-real-number";
  const answer = await post(
    app,
    "/wrapped/note",
    wrap(`{"note": "${secret}`, "application/json"),
  );
  checkEqual("a 400", answer.status, 400);
  const text = JSON.stringify(answer.json) + JSON.stringify(events);
  check(
    "neither the answer nor the log quotes it",
    !text.includes(secret),
    answer.json,
  );
}

/* ------------------------------------------------------------------ */
step("parseBody off: the bytes kept in req.buffer, unparsed");
{
  const raw = new BunHttpAdapter(0, { logger, request: { parseBody: false } });
  raw.post("/upload", async (req: BunRequest, res: BunResponse) => {
    // Nothing was parsed, so the envelope is read here.
    const { type, data } = readEnvelope(await req.request.json());
    await req.replaceBody(Buffer.from(data, "base64"), type);
    res.json({
      body: req.body ?? null,
      buffer: req.buffer ? Buffer.from(req.buffer).toString() : null,
    });
  });
  const answer = await post(
    raw,
    "/upload",
    wrap("sku=tea&qty=3", "application/x-www-form-urlencoded"),
  );
  checkEqual("req.body is not parsed", answer.json.body, null);
  checkEqual(
    "req.buffer holds the new bytes",
    answer.json.buffer,
    "sku=tea&qty=3",
  );
}

/* ------------------------------------------------------------------ */
step("deferBody: read the received body first, with req.ready()");
{
  const deferred = new BunHttpAdapter(0, {
    logger,
    request: { deferBody: true },
  });
  deferred.use(
    "/wrapped",
    async (req: BunRequest, res: BunResponse, next: NextFunction) => {
      await req.ready();
      await openEnvelope(req, res, next);
    },
  );
  deferred.post("/wrapped/note", (req: BunRequest, res: BunResponse) => {
    res.json({ body: req.body });
  });
  const answer = await post(
    deferred,
    "/wrapped/note",
    wrap('{"note":"call back"}', "application/json"),
  );
  checkEqual("the envelope's JSON reached the route", answer.json.body, {
    note: "call back",
  });
}

summary();
